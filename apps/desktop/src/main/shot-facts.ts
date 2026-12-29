import type { ExifTags } from '@frs/domain';
import type { ShotFacts } from '../shared/api';

export type { ShotFacts };

const number = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
};

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

const german = (value: number, digits = 1): string =>
  value.toLocaleString('de-DE', { maximumFractionDigits: digits, useGrouping: false });

const THIRDS: Readonly<Record<number, string>> = { 0: '', 1: '⅓', 2: '⅔' };

function exposureOf(value: unknown): string | undefined {
  const raw = text(value);
  if (raw && /^\d+\/\d+$/.test(raw)) return `${raw} s`;
  const seconds = number(value);
  if (seconds === undefined || seconds <= 0) return undefined;
  if (seconds >= 1) return `${german(seconds)} s`;
  return `1/${Math.round(1 / seconds)} s`;
}

function compensationOf(value: unknown): string | undefined {
  const ev = number(value);
  if (ev === undefined || Math.abs(ev) < 0.05) return undefined;
  const thirds = Math.round(Math.abs(ev) * 3);
  const whole = Math.floor(thirds / 3);
  const rest = THIRDS[thirds % 3] ?? '';
  const amount = whole > 0 ? `${whole}${rest}` : rest;
  return `${ev > 0 ? '+' : '−'}${amount} EV`;
}

/** Facts from exiftool tags; every field is left out when the photo does not carry it. */
export function factsFrom(tags: ExifTags): ShotFacts {
  const facts: ShotFacts = {};
  const exposure = exposureOf(tags.ExposureTime ?? tags.ShutterSpeed);
  if (exposure) facts.exposure = exposure;
  const aperture = number(tags.FNumber ?? tags.Aperture);
  if (aperture !== undefined && aperture > 0) facts.aperture = `f/${german(aperture)}`;
  const iso = number(tags.ISO);
  if (iso !== undefined && iso > 0) facts.iso = `ISO ${Math.round(iso)}`;
  const focal = number(tags.FocalLength);
  if (focal !== undefined && focal > 0) facts.focal = `${german(focal, 0)} mm`;
  const lens = text(tags.LensModel) ?? text(tags.Lens);
  if (lens) facts.lens = lens;
  const camera = text(tags.Model);
  if (camera) facts.camera = camera;
  const compensation = compensationOf(tags.ExposureCompensation);
  if (compensation) facts.compensation = compensation;
  return facts;
}

/** EXIF orientation 1…8 → clockwise degrees the stored pixels need to stand upright. */
export function rotationOf(orientation: unknown): 0 | 90 | 180 | 270 {
  switch (number(orientation)) {
    case 3:
    case 4:
      return 180;
    case 5:
    case 6:
      return 90;
    case 7:
    case 8:
      return 270;
    default:
      return 0;
  }
}
