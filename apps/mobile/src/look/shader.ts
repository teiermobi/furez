/**
 * A photo as two recipes would show it, and any mixture of them: that is what lets the picture follow the dial. The
 * sums are those of `applyLook` in @frs/domain; shader.test.ts holds both against each other.
 */
export const LOOK_SHADER = `
uniform shader photo;
uniform float4 lookA[7];
uniform float4 lookB[7];
uniform float amount;
uniform float light;
uniform float2 origin;

float hash(float2 p) {
  p = fract(p * float2(0.443897, 0.441423));
  p += dot(p, p.yx + 19.19);
  return fract((p.x + p.y) * p.x);
}

float3 develop(float3 c, float4 k0, float4 k1, float4 k2, float4 k3, float4 k4, float4 k5, float4 k6) {
  c += k1.xyz;

  float chroma = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  if (k0.x < 0.5 && chroma > 0.08) {
    float weight = min(1.0, (chroma - 0.08) / 0.3);
    float blue = (c.b > c.r && c.b > c.g) ? k2.y : 0.0;
    float depth = (k2.x + blue) * weight;
    c *= float3(1.0 - depth, 1.0 - depth, 1.0 - depth * 0.6);
  }

  float l;
  if (k0.x > 0.5) {
    l = dot(c, k0.yzw);
    c = float3(l);
  } else {
    l = dot(c, float3(0.2126, 0.7152, 0.0722));
    c = float3(l) + (c - float3(l)) * k1.w;
  }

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
  c *= l > 0.001 ? target / l : 1.0;

  float shadows = clamp((0.5 - target) * 2.0, 0.0, 1.0);
  float highlights = clamp((target - 0.5) * 2.0, 0.0, 1.0);
  c += k4.rgb * shadows + k5.rgb * highlights + k6.rgb;
  return clamp(c, 0.0, 1.0);
}

float3 grained(float3 c, float2 p, float strength, float size) {
  if (strength <= 0.0) {
    return c;
  }
  float2 cell = floor((p - origin) / max(size, 1.0));
  float n = hash(cell) + hash(cell + 17.31) - 1.0;
  float l = dot(c, float3(0.2126, 0.7152, 0.0722));
  float midtones = 1.0 - abs(l * 2.0 - 1.0);
  return clamp(c + n * strength * (0.35 + 0.65 * midtones), 0.0, 1.0);
}

half4 main(float2 p) {
  float3 c = float3(photo.eval(p).rgb);
  float3 a = grained(develop(c, lookA[0], lookA[1], lookA[2], lookA[3], lookA[4], lookA[5], lookA[6]), p, lookA[3].z, lookA[3].w);
  float3 b = a;
  if (amount > 0.0) {
    b = grained(develop(c, lookB[0], lookB[1], lookB[2], lookB[3], lookB[4], lookB[5], lookB[6]), p, lookB[3].z, lookB[3].w);
  }
  return half4(half3(mix(a, b, amount) * light), 1.0);
}
`;
