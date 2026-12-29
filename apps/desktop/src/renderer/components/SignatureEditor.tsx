import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { formatSigned, isMonochrome, type FilmSimulation, type RecipeSettings } from '@frs/domain';
import type { Strings } from '../../shared/i18n';
import { ColourPad, hexOf } from './ColourPad';
import { Icon } from './icons';
import { Marked } from './Marked';
import { FADING } from '../lib/motion';
import { Button, Mark } from './ui';
import {
  closeness,
  closerFilms,
  exposureFor,
  formatExposure,
  matchColours,
  missOf,
  type Match,
} from '../lib/colour-match';
import { useStrings } from '../lib/language';
import type { Rgb } from '../lib/preview';
import { css, REFERENCES, signatureOf } from '../lib/signature';

/*
 * The colour signature of a recipe, and a way to tune it by colour instead of by setting: pick a field, give it the
 * colour you want, and the recipe follows at once. Every field you set shows two halves: your
 * colour above, what the camera can make of it below. Closing the panel ends the wish; the recipe keeps what it
 * found, and one ⌘Z takes a whole drag back.
 */

/** A colour editing session: the recipe as it was when it began, and the colours asked for since. */
interface Session {
  reference: RecipeSettings;
  wanted: (Rgb | undefined)[];
}

type Turned = Exclude<keyof Strings['signature']['settings'], 'film'>;

/** The settings the search may turn, and what each of them acts on: a recipe never acts on one colour alone. */
const ENTRIES: readonly {
  id: Turned;
  reach: keyof Strings['signature']['reach'];
  read: (settings: RecipeSettings, t: Strings) => string;
}[] = [
  { id: 'shiftRed', reach: 'whole', read: (s, t) => formatSigned(s.whiteBalance.shiftRed, t) },
  { id: 'shiftBlue', reach: 'whole', read: (s, t) => formatSigned(s.whiteBalance.shiftBlue, t) },
  { id: 'color', reach: 'colours', read: (s, t) => formatSigned(s.color, t) },
  { id: 'highlight', reach: 'bright', read: (s, t) => formatSigned(s.highlight, t) },
  { id: 'shadow', reach: 'dark', read: (s, t) => formatSigned(s.shadow, t) },
  { id: 'colorChrome', reach: 'strong', read: (s, t) => t.values.effects[s.colorChrome] },
  { id: 'colorChromeBlue', reach: 'blue', read: (s, t) => t.values.effects[s.colorChromeBlue] },
  { id: 'warmCool', reach: 'whole', read: (s, t) => formatSigned(s.monochromaticColor.warmCool, t) },
  { id: 'magentaGreen', reach: 'whole', read: (s, t) => formatSigned(s.monochromaticColor.magentaGreen, t) },
];

export function SignatureEditor({
  settings,
  onChange,
}: {
  settings: RecipeSettings;
  onChange: (settings: RecipeSettings) => void;
}) {
  const t = useStrings();
  const words = t.signature;
  const [open, setOpen] = useState<number>();
  const [session, setSession] = useState<Session>();
  const [found, setFilms] = useState<{ film: FilmSimulation; match: Match }[]>([]);
  const signature = signatureOf(settings);
  const wanted = session?.wanted ?? [];

  const close = (): void => {
    setOpen(undefined);
    setSession(undefined);
  };
  const choose = (index: number): void => {
    if (open === index) {
      close();
      return;
    }
    setOpen(index);
    setSession((current) => current ?? { reference: settings, wanted: [] });
  };

  const want = (index: number, rgb: Rgb | undefined): void => {
    const reference = session?.reference ?? settings;
    const next = [...wanted];
    next[index] = rgb;
    setSession({ reference, wanted: next });
    onChange(matchColours({ base: settings, reference, wanted: next }).settings);
  };

  // How close each wanted colour came, for the recipe as it is now (it may also have been changed by hand).
  const misses = signature.map((rgb, index) => {
    const wish = wanted[index];
    return wish ? missOf(index, rgb, wish) : 0;
  });

  // Once the colours rest, look whether another film simulation would come clearly closer.
  const wishing = session?.wanted.some(Boolean) === true;
  useEffect(() => {
    if (!session?.wanted.some(Boolean)) return;
    const timer = setTimeout(() => {
      const wish = { base: settings, reference: session.reference, wanted: session.wanted };
      setFilms(closerFilms(wish, matchColours(wish)));
    }, 320);
    return () => {
      clearTimeout(timer);
    };
  }, [session, settings]);
  const closer = wishing ? found[0] : undefined;

  const changes = session
    ? ENTRIES.map((entry) => ({
        label: words.settings[entry.id],
        reach: words.reach[entry.reach],
        from: entry.read(session.reference, t),
        to: entry.read(settings, t),
      })).filter((entry) => entry.from !== entry.to)
    : [];
  // The film simulation it started on, if a suggestion has switched it since.
  const filmBefore =
    session && session.reference.filmSimulation !== settings.filmSimulation
      ? session.reference.filmSimulation
      : undefined;
  const selected = open === undefined ? undefined : REFERENCES[open];
  const target = open === undefined ? undefined : (wanted[open] ?? signature[open]);
  const given = open === undefined ? undefined : signature[open];
  // Brightness of a colour is mostly exposure: say how much, instead of bending the whole recipe for it.
  const wish = open === undefined ? undefined : wanted[open];
  const tone = selected?.id === 'shadow' || selected?.id === 'light';
  const exposure = wish && given && !tone ? exposureFor(given, wish) : 0;

  return (
    <div className="flex flex-col">
      <div className="flex w-full flex-col gap-2.5">
        <div className="flex h-11 w-full overflow-hidden rounded-xs">
          {REFERENCES.map((reference, index) => {
            const rgb = signature[index] ?? [0, 0, 0];
            const wish = wanted[index];
            return (
              <button
                key={reference.id}
                type="button"
                onClick={() => {
                  choose(index);
                }}
                aria-pressed={open === index}
                aria-label={words.adjustLabel(words.references[reference.id])}
                title={words.adjust(words.references[reference.id])}
                className="relative flex flex-1 cursor-pointer flex-col transition-[filter] -outline-offset-2 hover:brightness-110 focus-visible:z-10"
              >
                {wish && <span aria-hidden className="h-1/2 w-full" style={{ backgroundColor: css(wish) }} />}
                <span
                  aria-hidden
                  className="w-full flex-1 transition-[background-color]"
                  style={{ backgroundColor: css(rgb) }}
                />
              </button>
            );
          })}
        </div>
        <div aria-hidden className="relative flex w-full">
          {REFERENCES.map((reference, index) => (
            <span
              key={reference.id}
              className={`relative min-w-0 flex-1 truncate pl-[9px] text-sm transition-colors ${open === index ? 'text-chalk' : 'text-faint'}`}
            >
              <Mark on={open === index} className="left-0 h-3.5" />
              {words.references[reference.id]}
            </span>
          ))}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {selected && open !== undefined && target && given && (
          <motion.div key="panel" {...FADING}>
            <div
              className="mt-8 mb-4 flex flex-col gap-6"
              onKeyDown={(event) => {
                if (event.key === 'Escape') close();
              }}
            >
              <div className="flex items-start gap-3">
                <span className="flex min-w-0 flex-col gap-1">
                  <h4 className="text-md font-medium text-chalk">{words.references[selected.id]}</h4>
                  <span className="text-sm text-dim">{words.intro}</span>
                </span>
                <span className="-mt-1.5 -mr-3 ml-auto flex shrink-0 items-center">
                  {wanted[open] && (
                    <Button
                      tone="quiet"
                      onClick={() => {
                        want(open, undefined);
                      }}
                    >
                      {words.reset}
                    </Button>
                  )}
                  <Button tone="quiet" onClick={close}>
                    {t.common.done}
                  </Button>
                </span>
              </div>

              <ColourPad
                value={target}
                reached={wish ? given : undefined}
                onChange={(rgb) => {
                  want(open, rgb);
                }}
              />

              <div className="flex items-center gap-5">
                <span className="flex h-11 w-22 shrink-0 overflow-hidden rounded-xs">
                  <span className="flex-1" style={{ backgroundColor: css(target) }} />
                  <span
                    className="flex-1 transition-[background-color]"
                    style={{ backgroundColor: css(given) }}
                  />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="text-base text-chalk">
                    {wanted[open] ? words.closeness[closeness(misses[open] ?? 0)] : words.asIs}
                  </span>
                  <span className="text-sm text-dim tabular-nums">
                    {words.compare(hexOf(target), hexOf(given))}
                  </span>
                  {exposure !== 0 && (
                    <span className="mt-1 text-sm text-dim">
                      <Marked
                        text={(exposure > 0 ? words.brighter : words.darker)(`*${formatExposure(exposure)}*`)}
                        mark={(amount) => <span className="text-chalk tabular-nums">{amount}</span>}
                      />
                    </span>
                  )}
                </span>
              </div>

              {(changes.length > 0 || filmBefore) && (
                <div className="flex flex-col gap-2">
                  <span className="text-base text-plain">{words.changes}</span>
                  <dl className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-5 gap-y-1.5 text-base">
                    {filmBefore && (
                      <Change
                        label={words.settings.film}
                        reach={words.reach.whole}
                        from={t.values.films[filmBefore]}
                        to={t.values.films[settings.filmSimulation]}
                      />
                    )}
                    {changes.map((entry) => (
                      <Change key={entry.label} {...entry} />
                    ))}
                  </dl>
                </div>
              )}

              {closer && (
                <div className="flex items-center gap-3">
                  <span className="min-w-0 flex-1 text-base text-dim">
                    <Marked
                      text={words.closer(t.values.films[closer.film])}
                      mark={(film) => <span className="text-chalk">{film}</span>}
                    />
                  </span>
                  <Button
                    tone="plain"
                    onClick={() => {
                      onChange(closer.match.settings);
                    }}
                  >
                    {words.switch}
                  </Button>
                </div>
              )}

              <p className="text-sm text-faint">
                {isMonochrome(settings.filmSimulation) ? words.turnsMono : words.turnsColour}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Change({ label, reach, from, to }: { label: string; reach: string; from: string; to: string }) {
  const { signature } = useStrings();
  return (
    <>
      <dt className="text-dim">{label}</dt>
      <dd className="text-right text-chalk tabular-nums">
        <span className="text-faint">{from}</span>
        <span className="sr-only"> {signature.becomes} </span>
        <Icon name="next" size={13} className="mx-1.5 inline align-[-1px] text-faint" />
        {to}
      </dd>
      <dd className="text-faint">{reach}</dd>
    </>
  );
}
