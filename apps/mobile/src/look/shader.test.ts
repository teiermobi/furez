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
import { LOOK_SIZE, lookUniforms } from './uniforms';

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

const COLOURS: Rgb[] = Array.from({ length: SIDE * SIDE }, (_, index) => {
  const part = (step: number) => ((index * step) % 256) / 255;
  return [part(7), part(31), part(101)];
});

function draw(a: RecipeSettings, b: RecipeSettings, amount: number, light = 1): Rgb[] {
  const pixels = new Uint8Array(SIDE * SIDE * 4);
  COLOURS.forEach((colour, index) => {
    pixels.set([...colour.map((channel) => Math.round(channel * 255)), 255], index * 4);
  });
  const info = {
    width: SIDE,
    height: SIDE,
    colorType: kit.ColorType.RGBA_8888,
    alphaType: kit.AlphaType.Unpremul,
    colorSpace: kit.ColorSpace.SRGB,
  };
  const image = kit.MakeImage(info, pixels, SIDE * 4)!;
  const photo = image.makeShaderOptions(
    kit.TileMode.Clamp,
    kit.TileMode.Clamp,
    kit.FilterMode.Nearest,
    kit.MipmapMode.None,
  );
  const effect = kit.RuntimeEffect.Make(LOOK_SHADER, (error) => {
    throw new Error(error);
  })!;
  const shader = effect.makeShaderWithChildren(
    [...lookUniforms(a), ...lookUniforms(b), amount, light, 0, 0],
    [photo],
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

function furthest(drawn: Rgb[], wanted: (colour: Rgb) => Rgb): number {
  return Math.max(
    ...drawn.flatMap((colour, index) => {
      const aim = wanted(COLOURS[index]!);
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
      expect(furthest(draw(settings, settings, 0), lookTransform(settings)), filmSimulation).toBeLessThan(
        CLOSE,
      );
    }
  });

  it('mixes two recipes and dims the picture', () => {
    const [a, b] = [recipe({ filmSimulation: 'velvia' }), recipe({ filmSimulation: 'acros' })];
    const [from, to] = [lookTransform(a), lookTransform(b)];
    const mixed =
      (part: number, light: number) =>
      (colour: Rgb): Rgb => {
        const [x, y] = [from(colour), to(colour)];
        return [0, 1, 2].map((at) => (x[at as 0] * (1 - part) + y[at as 0] * part) * light) as unknown as Rgb;
      };
    expect(furthest(draw(a, b, 0.4), mixed(0.4, 1))).toBeLessThan(CLOSE);
    expect(furthest(draw(a, b, 1, 0.7), mixed(1, 0.7))).toBeLessThan(CLOSE);
  });

  it('adds grain only when the recipe has some, and never much', () => {
    const plain = recipe({});
    const rough = recipe({ grain: { strength: 'strong', size: 'small' } });
    const off = furthest(draw(rough, rough, 0), lookTransform(plain));
    expect(off).toBeGreaterThan(CLOSE);
    expect(off).toBeLessThan(0.12);
  });
});
