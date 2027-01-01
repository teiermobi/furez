/**
 * A photo as recipes would show it. The sums are those of `applyLook` in @frs/domain; shader.test.ts holds both against
 * each other. Every number may also lie between those of two recipes, black and white included: that is what lets the
 * picture go softly from one to the other.
 *
 * Left of `edge` it is `look`, right of it `next`: with the edge a recipe comes in across the photo. Each pixel is
 * developed once, so two recipes cost no more than one. `line` is how clearly the edge itself is seen. `turn` takes the
 * picture over to the photo before (-1) or after it (1): the photos are mixed first. `plain` is how much of the photo
 * shows without a recipe.
 */
export const LOOK_SHADER = `
uniform shader before;
uniform shader photo;
uniform shader after;
uniform float4 look[7];
uniform float4 next[7];
uniform float edge;
uniform float line;
uniform float turn;
uniform float plain;

const float3 CHALK = float3(0.953, 0.918, 0.839);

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

half4 main(float2 p) {
  float3 raw = float3(photo.eval(p).rgb);
  if (turn > 0.0) {
    raw = mix(raw, float3(after.eval(p).rgb), turn);
  } else if (turn < 0.0) {
    raw = mix(raw, float3(before.eval(p).rgb), -turn);
  }
  float2 grain;
  float3 c;
  if (p.x < edge) {
    c = develop(raw, look[0], look[1], look[2], look[3], look[4], look[5], look[6]);
    grain = look[3].zw;
  } else {
    c = develop(raw, next[0], next[1], next[2], next[3], next[4], next[5], next[6]);
    grain = next[3].zw;
  }
  c = mix(grained(c, p, grain.x, grain.y), raw, plain);
  // As wide as the lines of the icons, and without steps wherever it stands.
  float on = clamp((0.75 - abs(p.x - edge)) * 3.0 + 0.5, 0.0, 1.0) * line;
  return half4(half3(mix(c, CHALK, on)), 1.0);
}
`;
