import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import {
  DYNAMIC_RANGE_PRIORITIES,
  DYNAMIC_RANGES,
  EFFECT_LEVELS,
  FILM_SIMULATIONS,
  GRAIN_SIZES,
  KELVIN,
  normalizeSettings,
  RANGES,
  recipeSettingsSchema,
  type LookStats,
  type RecipeSettings,
} from '@frs/domain';
import type { ClaudeLook } from '../shared/api';
import { messages, type Strings } from '../shared/i18n';

/**
 * Reference photos → recipe with Claude's vision. Runs in the main process only: the API key never reaches the
 * window. The answer is constrained to a JSON schema, then checked against the camera's ranges like any import.
 */

export const CLAUDE_MODEL = 'claude-opus-5-5';
const MAX_TOKENS = 16_000;

/** White balance modes Claude may choose: the custom presets depend on a measured grey card, so they are left out. */
const WB_MODES = [
  'auto',
  'autoWhitePriority',
  'autoAmbiencePriority',
  'daylight',
  'shade',
  'incandescent',
  'fluorescent1',
  'fluorescent2',
  'fluorescent3',
  'underwater',
  'kelvin',
] as const;

/** What Claude answers, with every text in the language of the app. */
const answerIn = ({ language, exposure, iso }: Strings['claude']) =>
  z.object({
    name: z.string().describe(`Short evocative recipe name in ${language}, at most 25 characters`),
    filmSimulation: z.enum(FILM_SIMULATIONS),
    grainStrength: z.enum(EFFECT_LEVELS),
    grainSize: z.enum(GRAIN_SIZES),
    colorChrome: z.enum(EFFECT_LEVELS),
    colorChromeBlue: z.enum(EFFECT_LEVELS),
    whiteBalanceMode: z.enum(WB_MODES),
    kelvin: z
      .number()
      .int()
      .nullable()
      .describe('Only for whiteBalanceMode "kelvin": 2500 to 10000 in steps of 10'),
    shiftRed: z.number().int().describe('White balance shift red, -9 to 9'),
    shiftBlue: z.number().int().describe('White balance shift blue, -9 to 9'),
    dynamicRange: z.enum(DYNAMIC_RANGES),
    dynamicRangePriority: z.enum(DYNAMIC_RANGE_PRIORITIES),
    highlight: z.number().describe('Highlight tone, -2 to +4 in steps of 0.5'),
    shadow: z.number().describe('Shadow tone, -2 to +4 in steps of 0.5'),
    color: z.number().int().describe('Color (saturation), -4 to 4; ignored for monochrome films'),
    sharpness: z.number().int().describe('-4 to 4'),
    noiseReduction: z.number().int().describe('High ISO NR, -4 to 4'),
    clarity: z.number().int().describe('-5 to 5'),
    monochromaticWarmCool: z
      .number()
      .int()
      .describe('Monochromatic color warm/cool, -18 to 18; only for Acros and Monochrome films'),
    monochromaticMagentaGreen: z.number().int().describe('Monochromatic color magenta/green, -18 to 18'),
    exposureCompensation: z.string().describe(`Advice in ${language}, e.g. "${exposure}"; empty if none`),
    iso: z.string().describe(`Advice in ${language}, e.g. "${iso}"; empty if none`),
    reasons: z
      .array(z.string())
      .describe(
        `2 to 6 short sentences in ${language}: what you see in the photos and which setting reproduces it`,
      ),
    confidence: z.enum(['low', 'medium', 'high']),
  });
type Answer = z.infer<ReturnType<typeof answerIn>>;

const systemFor = (
  language: string,
): string => `You design Fujifilm film simulation recipes for an X-E5 (X-Trans V sensor, X-Processor 5).
Given reference photos, choose the in-camera settings that make straight-out-of-camera JPEGs look as close as possible to them.

How the controls behave:
- Film simulation sets the base palette and tone curve. Classic Chrome: muted, hard tones, cyan skies. Classic Negative: low saturation, hard contrast, teal shadows, warm highlights. Nostalgic Negative: amber highlights, soft. Eterna: very flat, desaturated, cinematic. Eterna Bleach Bypass: very low saturation, hard contrast. Velvia: saturated, contrasty. Provia: neutral standard. Astia: soft tones, saturated colour. Reala Ace: natural, accurate, moderate contrast. Pro Neg Std/Hi: soft portrait tones. Acros (+Ye/R/G filter) and Monochrome (+filters) for black and white; Sepia.
- Highlight/Shadow tone: positive makes them harder (brighter highlights / darker shadows), negative softer.
- Color changes saturation; Clarity changes local contrast (it slows the camera, prefer small values).
- White balance shift: red positive warms, blue positive cools; use both for warm/cool and green/magenta casts.
- Grain: Off/Weak/Strong, Small/Large. Color Chrome deepens saturated colours; Color Chrome FX Blue deepens blues.
- Dynamic range DR200/DR400 protect highlights (DR400 needs ISO 640+). D-Range Priority replaces DR and tones; use it only for very flat looks.

Judge the look, not the scene: tone curve, black point, highlight roll-off, saturation, colour casts, split toning, grain and sharpness.
The local measurements are a hint; trust what you see. Write every reason and advice text in ${language}.`;

export interface ClaudeRequest {
  images: { mediaType: 'image/jpeg'; data: string }[];
  stats?: LookStats;
  wish?: string;
}

export class ClaudeUnavailable extends Error {}

export async function suggestWithClaude(
  apiKey: string | undefined,
  request: ClaudeRequest,
  t: Strings,
): Promise<ClaudeLook> {
  const client = apiKey ? new Anthropic({ apiKey }) : new Anthropic();
  const content: Anthropic.Beta.BetaContentBlockParam[] = request.images.map((image) => ({
    type: 'image',
    source: { type: 'base64', media_type: image.mediaType, data: image.data },
  }));
  const hints = [
    request.stats && `Local measurements (0..1): ${JSON.stringify(roundStats(request.stats))}`,
    request.wish && `Wish of the photographer: ${request.wish}`,
    'Create the recipe.',
  ].filter(Boolean);
  content.push({ type: 'text', text: hints.join('\n\n') });

  let response;
  try {
    response = await client.beta.messages.parse({
      model: CLAUDE_MODEL,
      max_tokens: MAX_TOKENS,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high', format: betaZodOutputFormat(answerIn(t.claude)) },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: systemFor(t.claude.language),
      messages: [{ role: 'user', content }],
    });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError)
      throw new ClaudeUnavailable(messages.claude.keyRefused);
    if (error instanceof Anthropic.PermissionDeniedError)
      throw new ClaudeUnavailable(messages.claude.keyMayNot);
    if (error instanceof Anthropic.RateLimitError) throw new ClaudeUnavailable(messages.claude.tooMany);
    if (error instanceof Anthropic.APIConnectionError) throw new ClaudeUnavailable(messages.claude.offline);
    if (error instanceof Anthropic.APIError)
      throw new ClaudeUnavailable(messages.claude.failed(String(error.status ?? '?')));
    if (error instanceof Error && /api key|apiKey|authToken|credentials/i.test(error.message)) {
      throw new ClaudeUnavailable(messages.claude.noKey);
    }
    throw error;
  }
  if (response.stop_reason === 'refusal') throw new ClaudeUnavailable(messages.claude.refused);
  if (response.stop_reason === 'max_tokens') throw new ClaudeUnavailable(messages.claude.incomplete);
  const answer = response.parsed_output;
  if (!answer) throw new ClaudeUnavailable(messages.claude.unreadable);
  return toLook(answer, t);
}

/** Claude's answer → settings the camera accepts. Out-of-range values are clamped and named. */
export function toLook(answer: Answer, t: Strings): ClaudeLook {
  const corrections: string[] = [];
  const names = messages.claude.settings;
  const fit = (
    key: keyof typeof names,
    value: number,
    range: { min: number; max: number; step: number },
  ): number => {
    const stepped = Math.round(value / range.step) * range.step;
    const clamped = Math.min(range.max, Math.max(range.min, stepped)) || 0;
    if (clamped !== value)
      corrections.push(messages.claude.corrected(names[key], String(value), String(clamped)));
    return clamped;
  };
  const kelvin =
    answer.whiteBalanceMode === 'kelvin'
      ? fit('kelvin', answer.kelvin ?? 5500, { min: KELVIN.min, max: KELVIN.max, step: KELVIN.step })
      : undefined;
  const settings: RecipeSettings = {
    filmSimulation: answer.filmSimulation,
    grain: { strength: answer.grainStrength, size: answer.grainSize },
    colorChrome: answer.colorChrome,
    colorChromeBlue: answer.colorChromeBlue,
    whiteBalance: {
      mode: answer.whiteBalanceMode,
      ...(kelvin === undefined ? {} : { kelvin }),
      shiftRed: fit('shiftRed', answer.shiftRed, RANGES.whiteBalanceShift),
      shiftBlue: fit('shiftBlue', answer.shiftBlue, RANGES.whiteBalanceShift),
    },
    dynamicRange: answer.dynamicRange,
    dynamicRangePriority: answer.dynamicRangePriority,
    highlight: fit('highlight', answer.highlight, RANGES.tone),
    shadow: fit('shadow', answer.shadow, RANGES.tone),
    color: fit('color', answer.color, RANGES.color),
    sharpness: fit('sharpness', answer.sharpness, RANGES.sharpness),
    noiseReduction: fit('noiseReduction', answer.noiseReduction, RANGES.noiseReduction),
    clarity: fit('clarity', answer.clarity, RANGES.clarity),
    monochromaticColor: {
      warmCool: fit('warmCool', answer.monochromaticWarmCool, RANGES.monochromaticColor),
      magentaGreen: fit('magentaGreen', answer.monochromaticMagentaGreen, RANGES.monochromaticColor),
    },
  };
  const normalized = recipeSettingsSchema.parse(normalizeSettings(settings));
  const advice: ClaudeLook['advice'] = {};
  if (answer.exposureCompensation.trim())
    advice.exposureCompensation = answer.exposureCompensation.trim().slice(0, 60);
  if (answer.iso.trim()) advice.iso = answer.iso.trim().slice(0, 60);
  return {
    name: answer.name.trim().slice(0, 40) || t.recipe.fromPhotos,
    settings: normalized,
    advice,
    reasons: answer.reasons
      .map((reason) => reason.trim())
      .filter(Boolean)
      .slice(0, 8),
    confidence: answer.confidence,
    corrections,
  };
}

function roundStats(stats: LookStats): Record<string, number> {
  return Object.fromEntries(
    Object.entries(stats).map(([key, value]) => [key, Math.round(value * 1000) / 1000]),
  );
}
