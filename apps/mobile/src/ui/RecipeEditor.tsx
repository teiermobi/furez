import {
  DYNAMIC_RANGES,
  DYNAMIC_RANGE_PRIORITIES,
  EFFECT_LEVELS,
  GRAIN_SIZES,
  KELVIN,
  RANGES,
  WHITE_BALANCE_MODES,
  type RecipeSettings,
} from '@frs/domain';
import { useCallback } from 'react';
import type { RowId } from '../core/describe';
import { kelvin, signed } from '../core/describe';
import type { Range } from '../core/scale';
import type { Strings } from '../i18n/strings';
import { useStrings } from '../state/library';
import { TickScale } from './TickScale';
import { Words } from './Words';

type Change = (change: Partial<RecipeSettings>) => void;

/** Coarser than the camera's ten kelvin, so that a finger can set it. */
const KELVIN_SCALE: Range = { ...KELVIN, step: 50 };
/** Where the temperature starts when someone turns to it: about the light of noon. */
const FIRST_KELVIN = 5500;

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

/** What opens under a row of a recipe. The film has a page of its own, with the dial. */
export function RowEditor({
  row,
  settings,
  onChange,
}: {
  row: Exclude<RowId, 'film'>;
  settings: RecipeSettings;
  onChange: Change;
}) {
  const t = useStrings();
  const names = t.values.settings;
  switch (row) {
    case 'range': {
      const { dynamicRange, dynamicRangePriority } = settings;
      return (
        <>
          <Words
            options={named(DYNAMIC_RANGES, t.values.dynamicRange)}
            value={dynamicRangePriority === 'off' ? dynamicRange : undefined}
            onChange={(id) => {
              onChange({ dynamicRange: id, dynamicRangePriority: 'off' });
            }}
          />
          <Words
            label={names.dynamicRangePriority}
            options={named(DYNAMIC_RANGE_PRIORITIES, t.values.priority)}
            value={dynamicRangePriority}
            onChange={(id) => {
              // Leaving the priority leads back to plain DR100, as on the camera.
              onChange({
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
              onChange({ grain: { ...grain, strength } });
            }}
          />
          {grain.strength !== 'off' && (
            <Words
              label={names['grain.size']}
              options={named(GRAIN_SIZES, t.values.grainSizes)}
              value={grain.size}
              onChange={(size) => {
                onChange({ grain: { ...grain, size } });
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
            onChange({ [row]: id });
          }}
        />
      );
    case 'whiteBalance':
      return <WhiteBalance settings={settings} onChange={onChange} t={t} />;
    case 'tint': {
      const tint = settings.monochromaticColor;
      return (
        <>
          {(['warmCool', 'magentaGreen'] as const).map((axis) => (
            <Level
              key={axis}
              caption
              label={names[`monochromaticColor.${axis}`]}
              range={RANGES.monochromaticColor}
              value={tint[axis]}
              onChange={(value) => {
                onChange({ monochromaticColor: { ...tint, [axis]: value } });
              }}
            />
          ))}
        </>
      );
    }
    default:
      return (
        <Level
          label={names[row]}
          range={LEVELS[row]}
          value={settings[row]}
          onChange={(value) => {
            onChange({ [row]: value });
          }}
        />
      );
  }
}

function WhiteBalance({ settings, onChange, t }: { settings: RecipeSettings; onChange: Change; t: Strings }) {
  const { whiteBalance } = settings;
  const names = t.values.settings;
  const change = (part: Partial<RecipeSettings['whiteBalance']>): void => {
    onChange({ whiteBalance: { ...whiteBalance, ...part } });
  };
  return (
    <>
      <Words
        options={named(WHITE_BALANCE_MODES, t.values.whiteBalance)}
        value={whiteBalance.mode}
        onChange={(mode) => {
          change(mode === 'kelvin' ? { mode, kelvin: whiteBalance.kelvin ?? FIRST_KELVIN } : { mode });
        }}
      />
      {whiteBalance.mode === 'kelvin' && (
        <TickScale
          caption
          label={names['whiteBalance.kelvin']}
          range={KELVIN_SCALE}
          value={whiteBalance.kelvin ?? FIRST_KELVIN}
          said={kelvin(whiteBalance.kelvin ?? FIRST_KELVIN, t)}
          onChange={(value) => {
            change({ kelvin: value });
          }}
        />
      )}
      {(['shiftRed', 'shiftBlue'] as const).map((shift) => (
        <Level
          key={shift}
          caption
          label={names[`whiteBalance.${shift}`]}
          range={RANGES.whiteBalanceShift}
          value={whiteBalance[shift]}
          onChange={(value) => {
            change({ [shift]: value });
          }}
        />
      ))}
    </>
  );
}

function Level({
  label,
  range,
  value,
  onChange,
  caption = false,
}: {
  label: string;
  range: Range;
  value: number;
  onChange: (value: number) => void;
  caption?: boolean;
}) {
  const t = useStrings();
  const change = useCallback(onChange, [onChange]);
  return (
    <TickScale
      label={label}
      range={range}
      value={value}
      said={signed(value, t)}
      onChange={change}
      caption={caption}
    />
  );
}
