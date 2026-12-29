import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  EFFECT_NAMES,
  FILM_NAMES,
  formatSigned,
  isMonochrome,
  type FilmSimulation,
  type RecipeSettings,
} from '@frs/domain';
import { ColourPad, hexOf } from './ColourPad';
import { Icon } from './icons';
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

/** The settings the search may turn, and what each of them acts on: a recipe never acts on one colour alone. */
const ENTRIES: readonly {
  label: string;
  reach: string;
  read: (settings: RecipeSettings) => string;
}[] = [
  { label: 'Verschiebung Rot', reach: 'ganzes Bild', read: (s) => formatSigned(s.whiteBalance.shiftRed) },
  { label: 'Verschiebung Blau', reach: 'ganzes Bild', read: (s) => formatSigned(s.whiteBalance.shiftBlue) },
  { label: 'Farbe', reach: 'alle Farben, kräftige mehr', read: (s) => formatSigned(s.color) },
  { label: 'Lichter', reach: 'helle Töne', read: (s) => formatSigned(s.highlight) },
  { label: 'Schatten', reach: 'dunkle Töne', read: (s) => formatSigned(s.shadow) },
  { label: 'Color Chrome', reach: 'kräftige Farben', read: (s) => EFFECT_NAMES[s.colorChrome] },
  { label: 'Color Chrome FX Blau', reach: 'kräftiges Blau', read: (s) => EFFECT_NAMES[s.colorChromeBlue] },
  {
    label: 'Tönung warm/kalt',
    reach: 'ganzes Bild',
    read: (s) => formatSigned(s.monochromaticColor.warmCool),
  },
  {
    label: 'Tönung Magenta/Grün',
    reach: 'ganzes Bild',
    read: (s) => formatSigned(s.monochromaticColor.magentaGreen),
  },
];

export function SignatureEditor({
  settings,
  onChange,
}: {
  settings: RecipeSettings;
  onChange: (settings: RecipeSettings) => void;
}) {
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
        label: entry.label,
        reach: entry.reach,
        from: entry.read(session.reference),
        to: entry.read(settings),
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
                aria-label={`${reference.label}: Farbe anpassen`}
                title={`${reference.label} anpassen`}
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
              {reference.label}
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
                  <h4 className="text-md font-medium text-chalk">{selected.label}</h4>
                  <span className="text-sm text-dim">
                    Jede Einstellung wirkt aufs ganze Bild. Die anderen Farben gehen darum ein Stück mit.
                  </span>
                </span>
                <span className="-mt-1.5 -mr-3 ml-auto flex shrink-0 items-center">
                  {wanted[open] && (
                    <Button
                      tone="quiet"
                      onClick={() => {
                        want(open, undefined);
                      }}
                    >
                      Zurücksetzen
                    </Button>
                  )}
                  <Button tone="quiet" onClick={close}>
                    Fertig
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
                    {wanted[open] ? closeness(misses[open] ?? 0) : 'So gibt das Rezept es heute wieder'}
                  </span>
                  <span className="text-sm text-dim tabular-nums">
                    Gewünscht {hexOf(target)}, Rezept {hexOf(given)}
                  </span>
                  {exposure !== 0 && (
                    <span className="mt-1 text-sm text-dim">
                      {exposure > 0 ? 'Heller' : 'Dunkler'} wird{' '}
                      {selected.label === 'Licht' ? 'es' : 'die Farbe'} über die Belichtung: etwa{' '}
                      <span className="text-chalk tabular-nums">{formatExposure(exposure)}</span>.
                    </span>
                  )}
                </span>
              </div>

              {(changes.length > 0 || filmBefore) && (
                <div className="flex flex-col gap-2">
                  <span className="text-base text-plain">Dafür stellt das Rezept um:</span>
                  <dl className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-5 gap-y-1.5 text-base">
                    {filmBefore && (
                      <Change
                        label="Filmsimulation"
                        reach="ganzes Bild"
                        from={FILM_NAMES[filmBefore]}
                        to={FILM_NAMES[settings.filmSimulation]}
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
                    Mit <span className="text-chalk">{FILM_NAMES[closer.film]}</span> käme das Rezept deutlich
                    näher heran.
                  </span>
                  <Button
                    tone="plain"
                    onClick={() => {
                      onChange(closer.match.settings);
                    }}
                  >
                    Wechseln
                  </Button>
                </div>
              )}

              <p className="text-sm text-faint">
                {isMonochrome(settings.filmSimulation)
                  ? 'Gedreht wird nur an Tönung, Lichtern und Schatten.'
                  : 'Gedreht wird nur an Weißabgleich-Verschiebung, Farbe, Lichtern, Schatten und Color Chrome.'}{' '}
                Körnung, Schärfe, Klarheit und Dynamikbereich bleiben, wie sie sind.
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Change({ label, reach, from, to }: { label: string; reach: string; from: string; to: string }) {
  return (
    <>
      <dt className="text-dim">{label}</dt>
      <dd className="text-right text-chalk tabular-nums">
        <span className="text-faint">{from}</span>
        <span className="sr-only"> wird zu </span>
        <Icon name="next" size={13} className="mx-1.5 inline align-[-1px] text-faint" />
        {to}
      </dd>
      <dd className="text-faint">{reach}</dd>
    </>
  );
}
