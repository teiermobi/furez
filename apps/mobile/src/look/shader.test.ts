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
import { LOOK_SHADER } from './shader';
import { LOOK_SIZE, lookUniforms, NO_EDGE, rowsOf, STILL } from './uniforms';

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
  /** What comes in from the right, with its edge so many pixels from the left. */
  next?: number[];
  edge?: number;
  line?: number;
  turn?: number;
  plain?: number;
  photo?: Rgb[];
}

function draw(
  look: number[],
  { next = look, edge = NO_EDGE, line = 0, turn = 0, plain = 0, photo = COLOURS }: Scene = {},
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
  const shader = effect.makeShaderWithChildren([...look, ...next, edge, line, turn, plain], photos);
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
    // The photo with its one look: no edge anywhere, no turn, nothing plain.
    expect(STILL.slice(LOOK_SIZE)).toEqual([NO_EDGE, 0, 0, 0]);
  });

  it('gets its numbers without any recipe too: too few of them end the app', () => {
    expect(rowsOf([])).toHaveLength(1);
    expect(rowsOf([])[0]).toHaveLength(LOOK_SIZE);
    expect(furthest(draw(rowsOf([])[0]!), lookTransform(DEFAULT_SETTINGS))).toBeLessThan(CLOSE);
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

  it('goes over to the photo before and after', () => {
    const settings = recipe({ filmSimulation: 'classicChrome', color: 2 });
    const look = lookUniforms(settings);
    const wanted = lookTransform(settings);
    expect(furthest(draw(look, { turn: -1 }), wanted, BEFORE)).toBeLessThan(CLOSE);
    expect(furthest(draw(look, { turn: 1 }), wanted, AFTER)).toBeLessThan(CLOSE);
    // Halfway both photos are there in equal parts, developed as one.
    const half = COLOURS.map((colour, index) =>
      colour.map((channel, at) => (channel + AFTER[index]![at as 0 | 1 | 2]) / 2),
    ) as unknown as Rgb[];
    expect(furthest(draw(look, { turn: 0.5 }), wanted, half)).toBeLessThan(CLOSE);
  });

  it('shows one recipe left of the edge and the next one right of it', () => {
    const settings = [recipe({ filmSimulation: 'acros' }), recipe({ filmSimulation: 'velvia', color: 3 })];
    const [one, other] = settings.map(lookUniforms) as [number[], number[]];
    const wanted = settings.map(lookTransform) as [(colour: Rgb) => Rgb, (colour: Rgb) => Rgb];
    for (const edge of [0, 7, 16, SIDE]) {
      const drawn = draw(one, { next: other, edge });
      const off = drawn.map((colour, index) => {
        const aim = wanted[index % SIDE < edge ? 0 : 1](COLOURS[index]!);
        return Math.max(...colour.map((channel, at) => Math.abs(channel - aim[at as 0 | 1 | 2])));
      });
      expect(Math.max(...off), String(edge)).toBeLessThan(CLOSE);
    }
  });

  it('draws the edge as a fine light line, and nothing beside it', () => {
    const [one, other] = [recipe({}), recipe({ filmSimulation: 'acros' })].map(lookUniforms) as [
      number[],
      number[],
    ];
    const without = draw(one, { next: other, edge: 12.5 });
    const drawn = draw(one, { next: other, edge: 12.5, line: 1 });
    drawn.forEach((colour, index) => {
      const away = Math.abs((index % SIDE) - 12);
      if (away === 0) expect(Math.abs(colour[0] - 0.953)).toBeLessThan(CLOSE);
      if (away > 1) expect(colour).toEqual(without[index]);
    });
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
      const now = draw(looks[0]!.map((value, at) => value + ((looks[1]![at]! - value) * step) / steps));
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

  it('adds grain only when the recipe has some, and never much', () => {
    const plain = recipe({});
    const rough = recipe({ grain: { strength: 'strong', size: 'small' } });
    const off = furthest(draw(lookUniforms(rough)), lookTransform(plain));
    expect(off).toBeGreaterThan(CLOSE);
    expect(off).toBeLessThan(0.12);
  });
});
