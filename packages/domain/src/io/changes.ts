import { z } from 'zod';
import { compareVersions, isVersion } from '../codec/interface-file';

/**
 * What is new in each version of the camera interface: `camera/x-e5/changes.json` in the public repository, in short
 * sentences for both languages. An app reads the file as it was when a version was made public.
 */
export const CHANGES_FORMAT = 'furez-changes';
export const CHANGES_VERSION = 1;

/** Far more than one page can hold. */
const MOST_CHANGES = 12;

const words = (longest: number) => {
  const text = z.string().trim().min(1).max(longest);
  return z.object({ de: text, en: text });
};
const changeSchema = z.object({ title: words(40), text: words(200) });
export type InterfaceChange = z.infer<typeof changeSchema>;

const versionSchema = z.object({
  version: z.string().refine(isVersion),
  changes: z.array(changeSchema).min(1).max(MOST_CHANGES),
});
export type VersionChanges = z.infer<typeof versionSchema>;

const fileSchema = z.object({
  format: z.literal(CHANGES_FORMAT),
  schemaVersion: z.literal(CHANGES_VERSION),
  versions: z.array(z.unknown()),
});

/** Reads the text of the file. Undefined when nothing in it holds up; single versions that do not are left out. */
export function readChanges(text: string): VersionChanges[] | undefined {
  try {
    return takeChanges(JSON.parse(text));
  } catch {
    return undefined;
  }
}

export function takeChanges(raw: unknown): VersionChanges[] | undefined {
  const file = fileSchema.safeParse(raw);
  if (!file.success) return undefined;
  const versions = file.data.versions.flatMap((entry) => {
    const version = versionSchema.safeParse(entry);
    return version.success ? [version.data] : [];
  });
  return versions.length > 0 ? versions : undefined;
}

/**
 * What a camera gets by going from one version to another, the newest first. Without knowing what runs on it, only what
 * is new in the version it goes to.
 */
export function changesBetween(
  versions: readonly VersionChanges[],
  from: string | undefined,
  to: string,
): VersionChanges[] {
  return versions
    .filter(({ version }) =>
      from === undefined
        ? version === to
        : compareVersions(version, from) > 0 && compareVersions(version, to) <= 0,
    )
    .sort((a, b) => compareVersions(b.version, a.version));
}
