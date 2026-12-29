import { execFile } from 'node:child_process';
import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { SHOT_FORMATS, type ShotFormat } from '@frs/application';
import type { AppChoice } from '../shared/api';

/*
 * The programs a shot can be opened in, as macOS knows them: those that open every chosen format, cut down to
 * photo programs (or video programs for films) plus the one macOS opens the files with. Shared by the camera and
 * every card, so a program offered for one may open the files of any of them.
 */

const PROBE_EXTENSION: Readonly<Record<ShotFormat, string>> = {
  raw: 'RAF',
  jpeg: 'JPG',
  heif: 'HIF',
  tiff: 'TIF',
  movie: 'MOV',
};
/** Programs worth offering for photos; the one macOS opens the files with is always offered too. */
const PHOTO_APPS =
  /lightroom|capture one|affinity photo|photoshop|pixelmator|photomator|dxo|on1|darktable|rawtherapee|luminar|vorschau|preview|^fotos$|^photos$|raw studio|raw power|acorn|iridient|silkypix/i;
/** Offered only when films are among the files. */
const VIDEO_APPS = /quicktime|final cut|imovie|lightroom|^fotos$|^photos$/i;
const run = promisify(execFile);

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

/** Lists the programs for each probe file, the default one, and every program's shown name. */
const APPS_SCRIPT = `function run(argv) {
  ObjC.import('AppKit');
  const ws = $.NSWorkspace.sharedWorkspace;
  const fm = $.NSFileManager.defaultManager;
  const names = {};
  const name = (p) => { names[p] = fm.displayNameAtPath(p).js; };
  const formats = argv.map((p) => {
    const url = $.NSURL.fileURLWithPath(p);
    const list = ws.URLsForApplicationsToOpenURL(url);
    const apps = [];
    for (let i = 0; i < list.count; i++) { const a = list.objectAtIndex(i).path.js; apps.push(a); name(a); }
    const d = ws.URLForApplicationToOpenURL(url);
    const def = d && d.path ? d.path.js : null;
    if (def) name(def);
    return { apps, def };
  });
  return JSON.stringify({ formats, names });
}`;

/** Each program's icon as macOS draws it, 64 px, PNG in base64. (Electron's getFileIcon gives app bundles a blank.) */
const ICONS_SCRIPT = `function run(argv) {
  ObjC.import('AppKit');
  const ws = $.NSWorkspace.sharedWorkspace;
  const size = 64;
  const out = {};
  for (const p of argv) {
    const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
      null, size, size, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
    $.NSGraphicsContext.saveGraphicsState;
    $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
    ws.iconForFile(p).drawInRectFromRectOperationFraction(
      $.NSMakeRect(0, 0, size, size), $.NSZeroRect, $.NSCompositingOperationSourceOver, 1);
    $.NSGraphicsContext.restoreGraphicsState;
    out[p] = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).base64EncodedStringWithOptions(0).js;
  }
  return JSON.stringify(out);
}`;

interface AppsReply {
  formats: { apps: string[]; def: string | null }[];
  names: Record<string, string>;
}

export class AppChooser {
  private readonly offered = new Set<string>();
  private readonly icons = new Map<string, string>();

  /**
   * @param probeDir where the empty sample files that ask macOS about each format are kept
   */
  constructor(
    private readonly probeDir: string,
    private readonly log: (message: string) => void,
  ) {}

  /** Whether `appPath` came out of list(): only those may be opened. */
  offers(appPath: string): boolean {
    return this.offered.has(appPath);
  }

  /** Programs that open all the chosen formats: photo programs and the default one, Lightroom first. */
  async list(formats: readonly ShotFormat[]): Promise<AppChoice[]> {
    const ordered = SHOT_FORMATS.filter((format) => formats.includes(format));
    await mkdir(this.probeDir, { recursive: true });
    const files = await Promise.all(
      ordered.map(async (format) => {
        const file = path.join(this.probeDir, `muster.${PROBE_EXTENSION[format]}`);
        if (!(await exists(file))) await writeFile(file, '');
        return file;
      }),
    );
    const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', APPS_SCRIPT, ...files], {
      timeout: 15_000,
    });
    const reply = JSON.parse(stdout) as AppsReply;
    const [first, ...rest] = reply.formats;
    if (!first) return [];
    const shared = first.apps.filter((candidate) => rest.every((format) => format.apps.includes(candidate)));
    const fallback = first.def && shared.includes(first.def) ? first.def : undefined;
    const name = (appPath: string): string =>
      (reply.names[appPath] ?? path.basename(appPath)).replace(/\.app$/i, '');
    const wanted = ordered.includes('movie') ? VIDEO_APPS : PHOTO_APPS;
    const chosen = [...new Set(shared)].filter(
      (appPath) => appPath === fallback || wanted.test(name(appPath)),
    );
    const rank = (appPath: string): number =>
      /lightroom/i.test(name(appPath)) ? 0 : appPath === fallback ? 1 : 2;
    chosen.sort((a, b) => rank(a) - rank(b) || name(a).localeCompare(name(b), 'de'));
    for (const appPath of chosen) this.offered.add(appPath);
    await this.loadIcons(chosen);
    return chosen.map((appPath) => {
      const icon = this.icons.get(appPath);
      return {
        path: appPath,
        name: name(appPath),
        isDefault: appPath === fallback,
        ...(icon ? { icon: `data:image/png;base64,${icon}` } : {}),
      };
    });
  }

  private async loadIcons(paths: readonly string[]): Promise<void> {
    const missing = paths.filter((appPath) => !this.icons.has(appPath));
    if (missing.length === 0) return;
    try {
      const { stdout } = await run(
        '/usr/bin/osascript',
        ['-l', 'JavaScript', '-e', ICONS_SCRIPT, ...missing],
        {
          timeout: 15_000,
          maxBuffer: 8 * 1024 * 1024,
        },
      );
      for (const [appPath, png] of Object.entries(JSON.parse(stdout) as Record<string, string>))
        if (png) this.icons.set(appPath, png);
    } catch (error) {
      this.log(`Aufnahmen: Programm-Symbole: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
