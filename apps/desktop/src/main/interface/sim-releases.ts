import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { simulatedChanges, type Opened, type OpenUrl } from '@frs/application';
import changesFile from '../../../../../camera/x-e5/changes.json';
import { sha256 } from './format';

/*
 * The simulator never goes online. FRS_SIM_RELEASE names an archive ("furez-1.1.8-xe5-1.12.zip") that is then
 * offered as the newest public version, through the same list, download and checks as a real one. What is new in it is
 * told in the words of the newest version there really is.
 */
export function archiveFetch(archive: string | undefined): OpenUrl {
  return async (url) => {
    if (archive === undefined) return reply(new TextEncoder().encode('[]'));
    const name = path.basename(archive);
    const version = /^furez-([\d.]+)-xe5/.exec(name)?.[1] ?? '';
    if (url.startsWith('https://raw.githubusercontent.com/'))
      return reply(new TextEncoder().encode(simulatedChanges(changesFile, version)));
    const bytes = new Uint8Array(await readFile(archive));
    if (!url.startsWith('https://api.github.com/')) return reply(bytes);
    const tag = `xe5-furez-${version}`;
    const list = [
      {
        tag_name: tag,
        draft: false,
        assets: [
          {
            name,
            size: bytes.length,
            digest: `sha256:${sha256(bytes)}`,
            browser_download_url: `https://github.com/teiermobi/furez/releases/download/${tag}/${name}`,
          },
        ],
      },
    ];
    return reply(new TextEncoder().encode(JSON.stringify(list)));
  };
}

function reply(bytes: Uint8Array): Opened {
  const pieces = [{ done: false, value: bytes }];
  const read = () => Promise.resolve(pieces.shift() ?? { done: true });
  return { ok: true, status: 200, body: { getReader: () => ({ read }) } };
}
