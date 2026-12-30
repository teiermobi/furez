import { BRIGHTEST, LEFT, MARK, OPEN } from './legible';

/**
 * A photo as a recipe would show it. The sums are those of `applyLook` in @frs/domain; shader.test.ts holds both
 * against each other. Every number may also lie between those of two recipes, black and white included: that is what
 * lets the picture go softly from one to the other, for the price of a single one.
 *
 * `turn` takes the picture over to the photo before (-1) or after it (1): the photos are mixed first and developed once.
 * `light` belongs to the three of them, and `plain` is how much of the photo shows without the recipe. `names` is for a
 * page with names on it (look/legible.ts): its width and height, and how far to the right they go at the mark and beside
 * it. Without names it is 0, and `light` is for all of the photo. With `turning` at 1 the photo steps back to its `light`
 * behind all of the names, with 0 only around the one at the mark, to its `markLight`.
 */
export const LOOK_SHADER = `
uniform shader before;
uniform shader photo;
uniform shader after;
uniform float4 look[7];
uniform float3 light;
uniform float3 markLight;
uniform float turn;
uniform float plain;
uniform float4 names;
uniform float turning;

const float BRIGHTEST = ${BRIGHTEST};
const float LEFT = ${LEFT};
const float MARK = ${MARK};
const float MORE = ${(OPEN / LEFT) ** (1 / 2.2)};
const float FURTHER = ${(MARK / LEFT) ** (1 / 2.2)};

float hash(float2 p) {
  p = fract(p * float2(0.443897, 0.441423));
  p += dot(p, p.yx + 19.19);
  return fract((p.x + p.y) * p.x);
}

float3 develop(float3 c, float4 k0, float4 k1, float4 k2, float4 k3, float4 k4, float4 k5, float4 k6) {
  c += k1.xyz * min(1.0, dot(c, float3(0.2126, 0.7152, 0.0722)) / 0.25);

  float chroma = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  if (k0.x < 1.0 && chroma > 0.08) {
    float weight = min(1.0, (chroma - 0.08) / 0.3);
    float blue = (c.b > c.r && c.b > c.g) ? k2.y : 0.0;
    float depth = (k2.x + blue) * weight * (1.0 - k0.x);
    c *= float3(1.0 - depth, 1.0 - depth, 1.0 - depth * 0.6);
  }

  float l = dot(c, float3(0.2126, 0.7152, 0.0722));
  float grey = dot(c, k0.yzw);
  c = mix(float3(l) + (c - float3(l)) * k1.w, float3(grey), k0.x);
  l = mix(l, grey, k0.x);

  float target = 0.5 + (l - 0.5) * k2.z;
  if (target > 0.5) {
    target += (target - 0.5) * k2.w;
  } else {
    target -= (0.5 - target) * k3.x;
  }
  if (target > 0.68) {
    target = 0.68 + (target - 0.68) * k3.y;
  }
  target = clamp(target, 0.0, 1.0);
  float scale = l > 0.001 ? min(target / l, 2.5) : 2.5;
  c = c * scale + (target - l * scale);

  float shadows = clamp((0.5 - target) * 2.0, 0.0, 1.0);
  float highlights = clamp((target - 0.5) * 2.0, 0.0, 1.0);
  c += k4.rgb * shadows + k5.rgb * highlights + k6.rgb;
  return clamp(c, 0.0, 1.0);
}

float3 grained(float3 c, float2 p, float small, float large) {
  if (small + large <= 0.0) {
    return c;
  }
  float2 fine = floor(p);
  float2 coarse = floor(p / 2.0);
  float n = small * (hash(fine) + hash(fine + 17.31) - 1.0) + large * (hash(coarse) + hash(coarse + 17.31) - 1.0);
  float l = dot(c, float3(0.2126, 0.7152, 0.0722));
  float midtones = 1.0 - abs(l * 2.0 - 1.0);
  return clamp(c + n * (0.35 + 0.65 * midtones), 0.0, 1.0);
}

float3 behindNames(float3 c, float2 p, float shine, float markShine) {
  float2 at = p / names.xy;
  float open = min(BRIGHTEST, shine * MORE);
  // The names stand around the middle. Everything here is so wide that nobody sees where it begins or ends.
  float rows = 1.0 - 0.3 * smoothstep(0.24, 0.6, abs(at.y - 0.5));
  float scrim = rows * (1.0 - smoothstep(names.w - 0.4, names.w + 0.4, at.x));
  // At rest it is around the name at the mark and the small line under it. Further right the sign of a slot has ended.
  float2 off = max(float2(0.0), float2(at.x - names.z, abs(at.y - 0.522) - 0.042)) / float2(0.24, 0.12);
  float around = exp(-dot(off, off));
  float start = 1.0 - smoothstep(0.2, 0.86, at.x);
  // It takes a little less than it could: what is still too bright then is held back below.
  float resting = mix(open, min(open, 1.25 * markShine * mix(FURTHER, 1.0, start)), around);
  c *= mix(resting, mix(open, shine, scrim), turning);

  // What is brighter than most of the photo is held back where there is writing, and at the mark a little further.
  float beside = rows * (1.0 - smoothstep(names.w, names.w + 0.55, at.x));
  float mark = 1.0 - smoothstep(names.z, names.z + 0.55, at.x);
  mark *= 1.0 - smoothstep(0.03, 0.2, abs(at.y - 0.512));
  float2 held = mix(around * float2(start, 1.0 - start), float2(beside, mark * (1.0 - beside)), turning);
  float most = pow(LEFT, held.x) * pow(MARK, held.y);
  float over = dot(pow(c, float3(2.2)), float3(0.2126, 0.7152, 0.0722)) / most;
  c /= pow(1.0 + over * over, 1.0 / 4.4);
  // In dark colours a soft edge shows its steps. Half a step of noise hides them.
  return c + (hash(p + 7.7) - 0.5) / 255.0;
}

half4 main(float2 p) {
  float3 raw = float3(photo.eval(p).rgb);
  float shine = light.y;
  float markShine = markLight.y;
  if (turn > 0.0) {
    raw = mix(raw, float3(after.eval(p).rgb), turn);
    shine = mix(shine, light.z, turn);
    markShine = mix(markShine, markLight.z, turn);
  } else if (turn < 0.0) {
    raw = mix(raw, float3(before.eval(p).rgb), -turn);
    shine = mix(shine, light.x, -turn);
    markShine = mix(markShine, markLight.x, -turn);
  }
  float3 c = develop(raw, look[0], look[1], look[2], look[3], look[4], look[5], look[6]);
  c = mix(grained(c, p, look[3].z, look[3].w), raw, plain);
  return half4(half3(names.x > 0.0 ? behindNames(c, p, shine, markShine) : c * shine), 1.0);
}
`;
