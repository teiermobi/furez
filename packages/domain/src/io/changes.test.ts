import { describe, expect, it } from 'vitest';
import file from '../../../../camera/x-e5/changes.json';
import { compareVersions } from '../codec/interface-file';
import { changesBetween, readChanges, takeChanges } from './changes';

/** This is what checks the file before a version goes out: see camera/x-e5/README.md. */
describe('camera/x-e5/changes.json', () => {
  it('holds nothing an app would leave out', () => {
    expect(takeChanges(file)).toEqual(file.versions);
  });

  it('goes back from the newest version', () => {
    const versions = file.versions.map(({ version }) => version);
    expect(versions).toEqual([...new Set(versions)].sort((a, b) => compareVersions(b, a)));
  });
});

describe('the changes of a version', () => {
  const entry = (version: string, title = version) => ({
    version,
    changes: [{ title: { de: title, en: title }, text: { de: 'Neu.', en: 'New.' } }],
  });
  const list = (...versions: unknown[]) => ({ format: 'furez-changes', schemaVersion: 1, versions });
  const between = (from: string | undefined, to: string) =>
    changesBetween([entry('1.1.8'), entry('1.10.0'), entry('1.2.0'), entry('1.2.1')], from, to).map(
      ({ version }) => version,
    );

  it('are those between what runs and what comes, the newest first', () => {
    expect(between('1.1.8', '1.2.1')).toEqual(['1.2.1', '1.2.0']);
    expect(between('1.1.11', '1.10.0')).toEqual(['1.10.0', '1.2.1', '1.2.0']);
    expect(between('1.2.1', '1.2.1')).toEqual([]);
    expect(between(undefined, '1.2.1')).toEqual(['1.2.1']);
    expect(between(undefined, '1.2.2')).toEqual([]);
  });

  it('are left out where they do not hold up', () => {
    const long = entry('1.2.3', 'x'.repeat(41));
    const read = takeChanges(list(entry('1.2.1'), long, entry('../..'), { version: '1.2.0', changes: [] }));
    expect(read?.map(({ version }) => version)).toEqual(['1.2.1']);
    expect(takeChanges(list(long))).toBeUndefined();
    expect(takeChanges({ ...list(entry('1.2.1')), schemaVersion: 2 })).toBeUndefined();
    expect(readChanges('<html>')).toBeUndefined();
  });
});
