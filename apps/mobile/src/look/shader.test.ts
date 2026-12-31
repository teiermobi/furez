/// <reference types="node" />
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  DEFAULT_SETTINGS,
  FILM_SIMULATIONS,
  lookTransform,
  normalizeSettings,
  type RecipeSettings,
  type Rgb,
} from '@frs/domain';
import type { CanvasKit } from 'canvaskit-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { mixedAt } from '../core/dial';
import { LARGE_TEXT, lightFor, SMALL_TEXT } from './legible';
import { LOOK_SHADER } from './shader';
import { LOOK_SIZE, lookUniforms, rowsOf, STILL } from './uniforms';

/** The same Skia the phone draws with, on the processor: every colour the shader makes is held against the domain. */
const require = createRequire(import.meta.url);
const SIDE = 24;
let kit: CanvasKit;

beforeAll(async () => {
  const init = require('canvaskit-wasm') as (options: {
    locateFile: (file: string) => string;
  }) => Promise<CanvasKit>;
  const folder = path.dirname(require.resolve('canvaskit-wasm'));
  kit = await init({ locateFile: (file: string) => path.join(folder, file) });
});

const coloursOf = (steps: Rgb): Rgb[] =>
  Array.from({ length: SIDE * SIDE }, (_, index) => {
    const part = (step: number) => ((index * step) % 256) / 255;
    return [part(steps[0]), part(steps[1]), part(steps[2])];
  });
const COLOURS = coloursOf([7, 31, 101]);
/** The photos before and after it. */
const BEFORE = coloursOf([13, 53, 5]);
const AFTER = coloursOf([91, 3, 29]);
/** The deepest shadows, where a lifted recipe has the most to do. */
const DARK = COLOURS.map((colour): Rgb => [
  Math.round(colour[0] * 12) / 255,
  Math.round(colour[1] * 12) / 255,
  Math.round(colour[2] * 12) / 255,
]);

interface Scene {
  light?: Rgb;
  turn?: number;
  plain?: number;
  photo?: Rgb[];
  /** The picture is a page with names, and the one at the mark goes so far to the right. */
  reach?: number;
  /** Or it has words from one side to the other. */
  words?: boolean;
}

function draw(
  look: number[],
  { light = [1, 1, 1], turn = 0, plain = 0, photo = COLOURS, reach, words = false }: Scene = {},
): Rgb[] {
  const info = {
    width: SIDE,
    height: SIDE,
    colorType: kit.ColorType.RGBA_8888,
    alphaType: kit.AlphaType.Unpremul,
    colorSpace: kit.ColorSpace.SRGB,
  };
  const photos = [BEFORE, photo, AFTER].map((colours) => {
    const pixels = new Uint8Array(SIDE * SIDE * 4);
    colours.forEach((colour, index) => {
      pixels.set([...colour.map((channel) => Math.round(channel * 255)), 255], index * 4);
    });
    return kit
      .MakeImage(info, pixels, SIDE * 4)!
      .makeShaderOptions(kit.TileMode.Clamp, kit.TileMode.Clamp, kit.FilterMode.Nearest, kit.MipmapMode.None);
  });
  const effect = kit.RuntimeEffect.Make(LOOK_SHADER, (error) => {
    throw new Error(error);
  })!;
  const shader = effect.makeShaderWithChildren(
    [
      ...look,
      ...light,
      turn,
      plain,
      ...(words ? [SIDE, SIDE, 1, 1] : reach === undefined ? [0, 0, 0, 0] : [SIDE, SIDE, reach, 0]),
    ],
    photos,
  );
  const surface = kit.MakeSurface(SIDE, SIDE)!;
  const paint = new kit.Paint();
  paint.setShader(shader);
  surface.getCanvas().drawPaint(paint);
  const out = surface.makeImageSnapshot().readPixels(0, 0, info) as Uint8Array;
  return COLOURS.map((_, index): Rgb => [
    (out[index * 4] ?? 0) / 255,
    (out[index * 4 + 1] ?? 0) / 255,
    (out[index * 4 + 2] ?? 0) / 255,
  ]);
}

const recipe = (change: Partial<RecipeSettings>): RecipeSettings =>
  normalizeSettings({ ...structuredClone(DEFAULT_SETTINGS), ...change });

function furthest(drawn: Rgb[], wanted: (colour: Rgb) => Rgb, from = COLOURS): number {
  return Math.max(
    ...drawn.flatMap((colour, index) => {
      const aim = wanted(from[index]!);
      return colour.map((channel, at) => Math.abs(channel - aim[at as 0 | 1 | 2]));
    }),
  );
}

const luminance = (colour: Rgb): number => {
  const [red, green, blue] = colour.map((part) =>
    part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4,
  ) as unknown as Rgb;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

/** What WCAG calls contrast. */
const contrast = (letters: Rgb, behind: Rgb): number =>
  (luminance(letters) + 0.05) / (luminance(behind) + 0.05);

/** Two steps of 255: rounding of the photo, and rounding of the result. */
const CLOSE = 2.5 / 255;

describe('the shader', () => {
  it('takes as many numbers as a recipe gives', () => {
    expect(lookUniforms(recipe({}))).toHaveLength(LOOK_SIZE);
  });

  it('gets as many as it reads from the small photos in the lists: they draw nothing with one too many', () => {
    const effect = kit.RuntimeEffect.Make(LOOK_SHADER)!;
    const last = effect.getUniform(effect.getUniformCount() - 1);
    expect(LOOK_SIZE + STILL.length).toBe(last.slot + last.columns * last.rows);
    // The photo as it is: all of its light, no turn, nothing plain, no names.
    expect(STILL).toEqual([1, 1, 1, 0, 0, 0, 0, 0, 0]);
  });

  it('gets its numbers without any recipe too: too few of them end the app', () => {
    for (const settings of [[], [recipe({ filmSimulation: 'acros' })]]) {
      const rows = rowsOf(settings);
      for (const position of [-1, 0, 0.5, 3]) expect(mixedAt(rows, position)).toHaveLength(LOOK_SIZE);
    }
    expect(furthest(draw(mixedAt(rowsOf([]), 0)), lookTransform(DEFAULT_SETTINGS))).toBeLessThan(CLOSE);
  });

  it('shows every film as the domain works it out', () => {
    for (const filmSimulation of FILM_SIMULATIONS) {
      const settings = recipe({
        filmSimulation,
        highlight: 1.5,
        shadow: -1,
        color: 2,
        clarity: 3,
        colorChrome: 'strong',
        colorChromeBlue: 'weak',
        dynamicRange: 'dr200',
        whiteBalance: { mode: 'shade', shiftRed: 2, shiftBlue: -3 },
        monochromaticColor: { warmCool: 4, magentaGreen: -2 },
      });
      expect(furthest(draw(lookUniforms(settings)), lookTransform(settings)), filmSimulation).toBeLessThan(
        CLOSE,
      );
    }
  });

  it('shows the deepest shadows as the domain works them out', () => {
    for (const filmSimulation of FILM_SIMULATIONS) {
      const settings = recipe({
        filmSimulation,
        shadow: -2,
        whiteBalance: { mode: 'shade', shiftRed: 4, shiftBlue: -4 },
      });
      const drawn = draw(lookUniforms(settings), { photo: DARK });
      expect(furthest(drawn, lookTransform(settings), DARK), filmSimulation).toBeLessThan(CLOSE);
    }
  });

  it('dims the picture', () => {
    const settings = recipe({ filmSimulation: 'velvia' });
    const bright = lookTransform(settings);
    const dimmed = (colour: Rgb): Rgb => bright(colour).map((channel) => channel * 0.7) as unknown as Rgb;
    expect(furthest(draw(lookUniforms(settings), { light: [1, 0.7, 1] }), dimmed)).toBeLessThan(CLOSE);
  });

  it('goes over to the photo before and after, each with its own light', () => {
    const settings = recipe({ filmSimulation: 'classicChrome', color: 2 });
    const look = lookUniforms(settings);
    const lit =
      (light: number) =>
      (colour: Rgb): Rgb =>
        lookTransform(settings)(colour).map((channel) => channel * light) as unknown as Rgb;
    const light: Rgb = [0.8, 0.9, 0.6];
    expect(furthest(draw(look, { light, turn: -1 }), lit(0.8), BEFORE)).toBeLessThan(CLOSE);
    expect(furthest(draw(look, { light, turn: 1 }), lit(0.6), AFTER)).toBeLessThan(CLOSE);
    // Halfway both photos are there in equal parts, developed as one.
    const half = COLOURS.map((colour, index) =>
      colour.map((channel, at) => (channel + AFTER[index]![at as 0 | 1 | 2]) / 2),
    ) as unknown as Rgb[];
    expect(furthest(draw(look, { light, turn: 0.5 }), lit(0.75), half)).toBeLessThan(CLOSE);
  });

  it('shows the photo as it was, without the recipe', () => {
    const settings = recipe({ filmSimulation: 'acros', grain: { strength: 'strong', size: 'large' } });
    expect(furthest(draw(lookUniforms(settings), { plain: 1 }), (colour) => colour)).toBeLessThan(CLOSE);
  });

  it('goes from colour to black and white without a jump', () => {
    const rows = [
      recipe({ filmSimulation: 'velvia', colorChrome: 'strong' }),
      recipe({ filmSimulation: 'acros' }),
    ];
    const looks = rows.map(lookUniforms);
    const steps = 40;
    let before = draw(looks[0]!);
    for (let step = 1; step <= steps; step += 1) {
      const now = draw(mixedAt(looks, step / steps));
      const last = before;
      const moved = Math.max(
        ...now.flatMap((colour, index) =>
          colour.map((channel, at) => Math.abs(channel - last[index]![at as 0 | 1 | 2])),
        ),
      );
      expect(moved).toBeLessThan(0.1);
      before = now;
    }
  });

  it('keeps names readable on every photo, in every look and on the way to the next photo', () => {
    const chalk: Rgb = [0xf3 / 255, 0xea / 255, 0xd6 / 255];
    const gold: Rgb = [0xc9 / 255, 0xa8 / 255, 0x6a / 255];
    const white = COLOURS.map((): Rgb => [1, 1, 1]);
    // As if every photo had been measured as a dark one: then nothing but the shader itself helps.
    const light: Rgb = [1, 1, 1];
    /** The lowest contrast up to `end`, between two heights. Everything in parts of the page. */
    const least = (drawn: Rgb[], letters: Rgb, end: number, [top, foot]: [number, number]) =>
      Math.min(
        ...drawn
          .filter((_, index) => {
            const [x, y] = [((index % SIDE) + 0.5) / SIDE, (Math.floor(index / SIDE) + 0.5) / SIDE];
            return x < end && y > top && y < foot;
          })
          .map((behind) => contrast(letters, behind)),
      );
    for (const filmSimulation of FILM_SIMULATIONS)
      for (const photo of [white, COLOURS])
        for (const turn of [0, 0.5, 1]) {
          const look = lookUniforms(recipe({ filmSimulation, highlight: 4, shadow: -2, color: 4 }));
          // Short names, and the longest there can be.
          for (const reach of [0.6, 0.93]) {
            const drawn = draw(look, { light, photo, turn, reach });
            const told = `${filmSimulation} ${turn} ${reach}`;
            expect(least(drawn, chalk, reach, [0.46, 0.54]), told).toBeGreaterThan(LARGE_TEXT);
            expect(least(drawn, gold, 0.3, [0.46, 0.54]), told).toBeGreaterThan(LARGE_TEXT);
            // The film simulation, small under the name at the mark.
            expect(least(drawn, chalk, 0.46, [0.52, 0.58]), told).toBeGreaterThan(SMALL_TEXT);
          }
          // The page without a recipe has small words anywhere.
          const page = draw(look, { light, photo, turn, words: true });
          expect(least(page, chalk, 1, [0, 1]), filmSimulation).toBeGreaterThan(SMALL_TEXT);
        }
  });

  it('steps back only around the name at the mark, and shows the rest as the recipe makes it', () => {
    const look = lookUniforms(recipe({ filmSimulation: 'velvia' }));
    // The brightest there can be, measured as such.
    const photo = COLOURS.map((): Rgb => [1, 1, 1]);
    const most = lightFor(1);
    const lit = (reach?: number) => draw(look, { light: [most, most, most], photo, reach }).map(luminance);
    const open = draw(look, { photo }).map(luminance)[0]!;
    /** The pixel at a place given in parts of the page. */
    const at = (drawn: number[], x: number, y: number): number =>
      drawn[Math.floor(y * SIDE) * SIDE + Math.floor(x * SIDE)]!;
    const short = lit(0.5);
    // Behind the names further away nothing is left of it, nor at the other end of the page.
    for (const [x, y] of [
      [0.1, 0.02],
      [0.1, 0.2],
      [0.1, 0.84],
      [0.98, 0.02],
      [0.98, 0.5],
      [0.98, 0.98],
    ] as const)
      expect(at(short, x, y) / open, `${x} ${y}`).toBeGreaterThan(0.95);
    expect(at(short, 0.1, 0.5) / open).toBeLessThan(0.5);
    // It goes as far as the name.
    expect(at(short, 0.8, 0.5)).toBeGreaterThan(at(lit(0.93), 0.8, 0.5));
    // Nobody sees where it ends: from the mark on it only ever gets brighter, on pure white never twice as bright within a
    // twenty-fourth of the page.
    for (const way of [
      short.filter((_, index) => Math.floor(index / SIDE) === SIDE / 2),
      short.filter((_, index) => index % SIDE === 2 && index / SIDE > SIDE / 2),
    ])
      for (const [step, light] of way.entries())
        if (step > 0) {
          expect(light / way[step - 1]!).toBeGreaterThan(0.95);
          expect(light / way[step - 1]!).toBeLessThan(2);
        }
  });

  it('leaves a dark photo as it is, behind the name as well', () => {
    const photo = COLOURS.map((): Rgb => [0.12, 0.12, 0.12]);
    const look = lookUniforms(recipe({}));
    const without = draw(look, { photo });
    for (const reach of [0.46, 0.93])
      expect(furthest(draw(look, { photo, reach }), (colour) => colour, without)).toBeLessThan(0.02);
  });

  it('adds grain only when the recipe has some, and never much', () => {
    const plain = recipe({});
    const rough = recipe({ grain: { strength: 'strong', size: 'small' } });
    const off = furthest(draw(lookUniforms(rough)), lookTransform(plain));
    expect(off).toBeGreaterThan(CLOSE);
    expect(off).toBeLessThan(0.12);
  });
});
