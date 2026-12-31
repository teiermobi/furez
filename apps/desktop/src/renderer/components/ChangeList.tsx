import type { VersionChanges } from '@frs/domain';
import { useLanguage } from '../lib/language';

/** What is new, in short sentences: one version, or several under their numbers when some were left out. */
export function ChangeList({ versions }: { versions: readonly VersionChanges[] }) {
  const language = useLanguage();
  return (
    <div className="flex flex-col gap-9">
      {versions.map(({ version, changes }) => (
        <section key={version} className="flex flex-col gap-5" aria-label={`FUREZ ${version}`}>
          {versions.length > 1 && <h3 className="text-base text-faint">{version}</h3>}
          <ul className="grid grid-cols-1 gap-x-12 gap-y-5 @min-[760px]:grid-cols-2">
            {changes.map(({ title, text }) => (
              <li key={title.en} className="flex flex-col gap-1">
                <span className="text-md font-medium text-plain">{title[language]}</span>
                <span className="max-w-[46ch] text-base text-dim">{text[language]}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
