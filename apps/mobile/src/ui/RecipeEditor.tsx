import {
  DYNAMIC_RANGES,
  DYNAMIC_RANGE_PRIORITIES,
  EFFECT_LEVELS,
  FILM_SIMULATIONS,
  GRAIN_SIZES,
  KELVIN,
  normalizeSettings,
  RANGES,
  WHITE_BALANCE_MODES,
  type RecipeSettings,
} from '@frs/domain';
import { useEffect, useMemo, useState } from 'react';
import { FIRST_KELVIN, kelvin, signed, type RowId } from '../core/describe';
import type { Range } from '../core/scale';
import type { Looks } from '../look/looks';
import { useStrings } from '../state/library';
import { showLive } from './live';
import { TickScale } from './TickScale';
import { Wheel } from './Wheel';
import { Words } from './Words';

type Change = (change: Partial<RecipeSettings>) => void;

/** Coarser than the camera's ten kelvin, so that a finger can set it. */
const KELVIN_SCALE: Range = { ...KELVIN, step: 50 };

const LEVELS = {
  highlight: RANGES.tone,
  shadow: RANGES.tone,
  color: RANGES.color,
  sharpness: RANGES.sharpness,
  noiseReduction: RANGES.noiseReduction,
  clarity: RANGES.clarity,
} as const satisfies Partial<Record<RowId, Range>>;

function named<T extends string>(
  ids: readonly T[],
  names: Readonly<Record<T, string>>,
): { id: T; name: string }[] {
  return ids.map((id) => ({ id, name: names[id] }));
}

export interface EditorProps {
  row: RowId;
  settings: RecipeSettings;
  /** The photo above: it follows the scales. */
  looks: Looks;
  /** A choice between words: the photo fades over to it. */
  onChoose: Change;
  /** The end of a scale: the photo is already there. */
  onSet: Change;
}

/** What opens under a row of a recipe. */
export function RowEditor({ row, settings, looks, onChoose, onSet }: EditorProps) {
  const t = useStrings();
  const names = t.values.settings;
  const scale = { settings, looks, onSet };
  switch (row) {
    case 'film':
      return <Films {...scale} />;
    case 'whiteBalance':
      return <Lights {...scale} />;
    case 'range': {
      const { dynamicRange, dynamicRangePriority } = settings;
      return (
        <>
          <Words
            options={named(DYNAMIC_RANGES, t.values.dynamicRange)}
            value={dynamicRangePriority === 'off' ? dynamicRange : undefined}
            onChange={(id) => {
              onChoose({ dynamicRange: id, dynamicRangePriority: 'off' });
            }}
          />
          <Words
            label={names.dynamicRangePriority}
            options={named(DYNAMIC_RANGE_PRIORITIES, t.values.priority)}
            value={dynamicRangePriority}
            onChange={(id) => {
              // Leaving the priority leads back to plain DR100, as on the camera.
              onChoose({
                dynamicRangePriority: id,
                ...(id === 'off' && dynamicRange === 'auto' ? { dynamicRange: 'dr100' } : {}),
              });
            }}
          />
        </>
      );
    }
    case 'grain': {
      const { grain } = settings;
      return (
        <>
          <Words
            options={named(EFFECT_LEVELS, t.values.effects)}
            value={grain.strength}
            onChange={(strength) => {
              onChoose({ grain: { ...grain, strength } });
            }}
          />
          {grain.strength !== 'off' && (
            <Words
              label={names['grain.size']}
              options={named(GRAIN_SIZES, t.values.grainSizes)}
              value={grain.size}
              onChange={(size) => {
                onChoose({ grain: { ...grain, size } });
              }}
            />
          )}
        </>
      );
    }
    case 'colorChrome':
    case 'colorChromeBlue':
      return (
        <Words
          options={named(EFFECT_LEVELS, t.values.effects)}
          value={settings[row]}
          onChange={(id) => {
            onChoose({ [row]: id });
          }}
        />
      );
    case 'kelvin':
      return <Level {...scale} part={KELVIN_PART} label={names['whiteBalance.kelvin']} say={kelvin} />;
    case 'shift':
      return (
        <>
          <Level {...scale} caption part={RED} label={names['whiteBalance.shiftRed']} />
          <Level {...scale} caption part={BLUE} label={names['whiteBalance.shiftBlue']} />
        </>
      );
    case 'tint':
      return (
        <>
          <Level {...scale} caption part={WARM} label={names['monochromaticColor.warmCool']} />
          <Level {...scale} caption part={GREEN} label={names['monochromaticColor.magentaGreen']} />
        </>
      );
    default:
      return <Level {...scale} part={PARTS[row]} label={names[row]} />;
  }
}

interface Turned {
  settings: RecipeSettings;
  looks: Looks;
  onSet: Change;
}

function Films({ settings, looks, onSet }: Turned) {
  const t = useStrings();
  // A black-and-white film drops the colour values. Turning past one must not lose them, so every film starts here.
  const [base] = useState(settings);
  const films = useMemo(
    () => FILM_SIMULATIONS.map((filmSimulation) => normalizeSettings({ ...base, filmSimulation })),
    [base],
  );
  const names = useMemo(() => FILM_SIMULATIONS.map((key) => ({ key, name: t.values.films[key] })), [t]);
  return (
    <Wheel
      label={t.values.settings.filmSimulation}
      names={names}
      settings={films}
      at={FILM_SIMULATIONS.indexOf(settings.filmSimulation)}
      looks={looks}
      onRest={(index) => {
        const film = films[index];
        if (film) onSet(film);
      }}
    />
  );
}

/** The light a recipe is balanced for. How far it is shifted from there is a row of its own. */
function Lights({ settings, looks, onSet }: Turned) {
  const t = useStrings();
  const [base] = useState(settings);
  const lights = useMemo(
    () =>
      WHITE_BALANCE_MODES.map((mode): RecipeSettings => {
        const { whiteBalance } = base;
        const degrees = mode === 'kelvin' ? { kelvin: whiteBalance.kelvin ?? FIRST_KELVIN } : {};
        return { ...base, whiteBalance: { ...whiteBalance, mode, ...degrees } };
      }),
    [base],
  );
  const names = useMemo(
    () => WHITE_BALANCE_MODES.map((key) => ({ key, name: t.values.whiteBalance[key] })),
    [t],
  );
  return (
    <Wheel
      label={t.values.settings['whiteBalance.mode']}
      names={names}
      settings={lights}
      at={WHITE_BALANCE_MODES.indexOf(settings.whiteBalance.mode)}
      looks={looks}
      onRest={(index) => {
        const light = lights[index];
        if (light) onSet({ whiteBalance: light.whiteBalance });
      }}
    />
  );
}

/** One number of a recipe: where it stands, and the recipe with another one in its place. */
interface Part {
  range: Range;
  of: (settings: RecipeSettings) => number;
  with: (settings: RecipeSettings, value: number) => Partial<RecipeSettings>;
}

const level = (id: keyof typeof LEVELS): Part => ({
  range: LEVELS[id],
  of: (settings) => settings[id],
  with: (_, value) => ({ [id]: value }),
});
const PARTS: Readonly<Record<keyof typeof LEVELS, Part>> = {
  highlight: level('highlight'),
  shadow: level('shadow'),
  color: level('color'),
  sharpness: level('sharpness'),
  noiseReduction: level('noiseReduction'),
  clarity: level('clarity'),
};
const KELVIN_PART: Part = {
  range: KELVIN_SCALE,
  of: ({ whiteBalance }) => whiteBalance.kelvin ?? FIRST_KELVIN,
  with: ({ whiteBalance }, value) => ({ whiteBalance: { ...whiteBalance, kelvin: value } }),
};
const shifted = (axis: 'shiftRed' | 'shiftBlue'): Part => ({
  range: RANGES.whiteBalanceShift,
  of: ({ whiteBalance }) => whiteBalance[axis],
  with: ({ whiteBalance }, value) => ({ whiteBalance: { ...whiteBalance, [axis]: value } }),
});
const RED = shifted('shiftRed');
const BLUE = shifted('shiftBlue');
const tinted = (axis: 'warmCool' | 'magentaGreen'): Part => ({
  range: RANGES.monochromaticColor,
  of: ({ monochromaticColor }) => monochromaticColor[axis],
  with: ({ monochromaticColor }, value) => ({
    monochromaticColor: { ...monochromaticColor, [axis]: value },
  }),
});
const WARM = tinted('warmCool');
const GREEN = tinted('magentaGreen');

function Level({
  part,
  label,
  settings,
  looks,
  onSet,
  say = signed,
  caption = false,
}: {
  part: Part;
  label: string;
  settings: RecipeSettings;
  looks: Looks;
  onSet: Change;
  say?: typeof signed;
  caption?: boolean;
}) {
  const t = useStrings();
  const preview = useMemo(() => {
    const variant = (value: number): RecipeSettings =>
      normalizeSettings({ ...settings, ...part.with(settings, value) });
    return {
      looks,
      variant,
      onTurn: (value: number) => {
        showLive(variant(value));
      },
    };
  }, [settings, looks, part]);
  // What the finger pointed to is over as soon as the recipe says something itself.
  useEffect(
    () => () => {
      showLive(undefined);
    },
    [settings],
  );
  return (
    <TickScale
      label={label}
      range={part.range}
      value={part.of(settings)}
      say={(value) => say(value, t)}
      caption={caption}
      preview={preview}
      onChange={(value) => {
        onSet(part.with(settings, value));
      }}
    />
  );
}
