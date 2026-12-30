import type { ReactNode } from 'react';
import { useStrings } from '../lib/language';
import { FurezMark } from './icons';

/*
 * The display of the camera as the installer of the FUREZ interface shows it: black, the mark, a title, the keys.
 * Used in the guide, so that what stands in the app is what stands on the camera. The thin line is the edge of the
 * display; everything else has its proportions from there.
 */

export interface ScreenKey {
  key: string;
  does: string;
  /** Filled: the key to press now. */
  main?: boolean;
}

export function CameraScreen({
  title,
  line,
  text,
  keys = [],
  words = false,
  done = false,
}: {
  title: string;
  line?: string;
  text?: ReactNode;
  keys?: readonly ScreenKey[];
  /** The interface itself writes its keys as words; only its installer draws them as buttons. */
  words?: boolean;
  /** It worked: the title is gold, as on the camera. */
  done?: boolean;
}) {
  return (
    <figure
      aria-label={useStrings().guide.showsLabel(title)}
      className="flex aspect-[3/2] flex-col rounded-lg border border-line px-7 py-6"
    >
      <FurezMark className="h-7 w-auto self-start text-chalk" />
      <p className={`mt-5 text-lg font-medium ${done ? 'text-accent' : 'text-chalk'}`}>{title}</p>
      {line && <p className="mt-0.5 text-base text-plain">{line}</p>}
      {text && <p className="mt-2 text-sm text-dim">{text}</p>}
      {keys.length > 0 && (
        <ul className="mt-auto flex flex-col gap-2 pt-3">
          {keys.map((entry) => (
            <li key={entry.key} className="flex items-center gap-4 text-base">
              {words ? (
                <span className={`font-medium ${entry.main ? 'text-accent' : 'text-dim'}`}>{entry.key}</span>
              ) : (
                <KeyCap main={entry.main ?? false}>{entry.key}</KeyCap>
              )}
              <span className={entry.main ? 'text-chalk' : 'text-dim'}>{entry.does}</span>
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}

/** A key of the camera, named as it is printed there. */
function KeyCap({ children, main }: { children: ReactNode; main: boolean }) {
  return (
    <span
      className={`inline-flex h-7 min-w-[104px] items-center justify-center rounded-[6px] px-3 text-sm font-medium ${main ? 'bg-accent text-black' : 'border border-faint text-plain'}`}
    >
      {children}
    </span>
  );
}
