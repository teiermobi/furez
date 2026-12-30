import { grainOf, isMonochrome, lookTransform, type RecipeSettings } from '@frs/domain';
import eveningUrl from '../assets/sample-evening.jpg?inline';
import interiorUrl from '../assets/sample-interior.jpg?inline';
import landscapeUrl from '../assets/sample-landscape.jpg?inline';
import nightUrl from '../assets/sample-night.jpg?inline';
import portraitUrl from '../assets/sample-portrait.jpg?inline';
import streetUrl from '../assets/sample-street.jpg?inline';

/**
 * Renders a sample photo through a recipe. One WebGL2 context serves every preview: the recipe is baked into a
 * small 3D lookup table, the GPU applies it with trilinear filtering and adds grain, and the result is copied into
 * the canvas that asked for it. Work is spread over animation frames so the interface never stalls.
 * The photos are CC0; sources in assets/CREDITS.md.
 */

export const SAMPLES = [
  { id: 'street', url: streetUrl },
  { id: 'portrait', url: portraitUrl },
  { id: 'landscape', url: landscapeUrl },
] as const;
export type SampleId = (typeof SAMPLES)[number]['id'];
/** The collection shows its recipes in other light as well. */
export const SCENES = [
  ...SAMPLES,
  { id: 'evening', url: eveningUrl },
  { id: 'night', url: nightUrl },
  { id: 'interior', url: interiorUrl },
] as const;
export type SceneId = (typeof SCENES)[number]['id'];
/** Width of every sample photo in pixels (all 3:2). */
export const SAMPLE_WIDTH = 2400;
/** The detail view comes at least this much closer than the whole photo; one photo pixel per screen pixel if more. */
const DETAIL_MIN_ZOOM = 2;

/**
 * How a preview frames its photo. `zoom` runs from 0 (the whole photo) to 1 (the detail view); `focus` is the point
 * it zooms towards, as fractions of the photo from its top left.
 */
export interface PhotoView {
  zoom: number;
  focus: { x: number; y: number };
}

/** The share of the photo's width a 3:2 canvas of this many device pixels shows in the detail view. */
export function detailSpan(deviceWidth: number): number {
  return Math.min(1 / DETAIL_MIN_ZOOM, deviceWidth / SAMPLE_WIDTH);
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** Points per axis of the lookup table: 17 is the common size for grading LUTs, smooth with trilinear filtering. */
const LUT_SIZE = 17;
/** Frame time the queue may use before it yields to the browser. */
const FRAME_BUDGET_MS = 6;
const LUT_CACHE_LIMIT = 96;

const VERTEX = `#version 300 es
in vec2 corner;
uniform vec2 uvScale;
uniform vec2 uvOffset;
out vec2 uv;
void main() {
  uv = (corner * 0.5 + 0.5) * uvScale + uvOffset;
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 uv;
uniform sampler2D photo;
uniform sampler3D lut;
uniform float lutScale;
uniform float lutOffset;
uniform float grainAmount;
uniform float grainSize;
uniform vec2 photoSize;
out vec4 color;

float hash(vec2 p) {
  p = fract(p * vec2(443.897, 441.423));
  p += dot(p, p.yx + 19.19);
  return fract((p.x + p.y) * p.x);
}

void main() {
  vec3 c = texture(photo, uv).rgb;
  vec3 graded = texture(lut, c * lutScale + lutOffset).rgb;
  if (grainAmount > 0.0) {
    // Grain belongs to the photo: it grows when zooming in and moves with the photo when dragged.
    vec2 cell = floor(uv * photoSize / grainSize);
    float n = hash(cell) + hash(cell + 17.31) - 1.0;
    float l = dot(graded, vec3(0.2126, 0.7152, 0.0722));
    float midtones = 1.0 - abs(l * 2.0 - 1.0);
    graded += n * grainAmount * (0.35 + 0.65 * midtones);
  }
  color = vec4(clamp(graded, 0.0, 1.0), 1.0);
}`;

type UniformName =
  'uvScale' | 'uvOffset' | 'lutScale' | 'lutOffset' | 'grainAmount' | 'grainSize' | 'photoSize';

interface Gpu {
  canvas: OffscreenCanvas;
  gl: WebGL2RenderingContext;
  uniforms: Record<UniformName, WebGLUniformLocation | null>;
  photos: Map<SceneId, WebGLTexture>;
}

const images = new Map<SceneId, Promise<ImageBitmap>>();
let gpu: Gpu | undefined | null;
const luts = new Map<string, Uint8Array>();

function loadImage(id: SceneId): Promise<ImageBitmap> {
  let image = images.get(id);
  if (!image) {
    const url = SCENES.find((scene) => scene.id === id)?.url ?? streetUrl;
    image = new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => {
        resolve(element);
      };
      element.onerror = () => {
        reject(new Error('The sample photo does not load'));
      };
      element.src = url;
      // GL's rows run bottom up: flip once here, so the output comes out the right way round.
    }).then((element) => createImageBitmap(element, { imageOrientation: 'flipY' }));
    images.set(id, image);
  }
  return image;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('The shader cannot be created');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
    throw new Error(gl.getShaderInfoLog(shader) ?? 'Shader');
  return shader;
}

function createGpu(): Gpu | null {
  const canvas = new OffscreenCanvas(1200, 800);
  const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false, alpha: false });
  if (!gl) return null;
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  // One triangle that covers the viewport.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, 'corner');
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

  gl.uniform1i(gl.getUniformLocation(program, 'photo'), 0);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_3D, gl.createTexture());
  gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RGB8, LUT_SIZE, LUT_SIZE, LUT_SIZE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
    gl.texParameteri(gl.TEXTURE_3D, wrap, gl.CLAMP_TO_EDGE);
  gl.uniform1i(gl.getUniformLocation(program, 'lut'), 1);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  const at = (name: UniformName) => gl.getUniformLocation(program, name);
  const uniforms: Gpu['uniforms'] = {
    uvScale: at('uvScale'),
    uvOffset: at('uvOffset'),
    lutScale: at('lutScale'),
    lutOffset: at('lutOffset'),
    grainAmount: at('grainAmount'),
    grainSize: at('grainSize'),
    photoSize: at('photoSize'),
  };
  gl.uniform1f(uniforms.lutScale, (LUT_SIZE - 1) / LUT_SIZE);
  gl.uniform1f(uniforms.lutOffset, 0.5 / LUT_SIZE);
  return { canvas, gl, uniforms, photos: new Map() };
}

function photoTexture(state: Gpu, id: SceneId, image: ImageBitmap): void {
  const { gl } = state;
  gl.activeTexture(gl.TEXTURE0);
  const existing = state.photos.get(id);
  if (existing) {
    gl.bindTexture(gl.TEXTURE_2D, existing);
    return;
  }
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, image);
  gl.generateMipmap(gl.TEXTURE_2D);
  // Mipmaps keep thumbnails sharp instead of shimmering.
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  state.photos.set(id, texture);
}

function lutFor(settings: RecipeSettings): Uint8Array {
  const key = JSON.stringify(settings);
  const cached = luts.get(key);
  if (cached) {
    // Refresh its place: the map keeps insertion order, the oldest goes first.
    luts.delete(key);
    luts.set(key, cached);
    return cached;
  }
  const transform = lookTransform(settings);
  const table = new Uint8Array(LUT_SIZE * LUT_SIZE * LUT_SIZE * 3);
  const step = 1 / (LUT_SIZE - 1);
  let index = 0;
  for (let b = 0; b < LUT_SIZE; b++)
    for (let g = 0; g < LUT_SIZE; g++)
      for (let r = 0; r < LUT_SIZE; r++) {
        const out = transform([r * step, g * step, b * step]);
        table[index++] = Math.round(out[0] * 255);
        table[index++] = Math.round(out[1] * 255);
        table[index++] = Math.round(out[2] * 255);
      }
  luts.set(key, table);
  if (luts.size > LUT_CACHE_LIMIT) {
    const oldest = luts.keys().next();
    if (!oldest.done) luts.delete(oldest.value);
  }
  return table;
}

interface Job {
  target: HTMLCanvasElement;
  settings: RecipeSettings;
  grain: boolean;
  sample: SceneId;
  view?: PhotoView;
}

function paint(job: Job, image: ImageBitmap): void {
  const { target } = job;
  const width = target.width;
  const height = target.height;
  if (width === 0 || height === 0) return;
  const context = target.getContext('2d');
  if (!context) return;

  if (gpu === undefined || gpu?.gl.isContextLost()) gpu = createGpu();
  if (!gpu) {
    // Without WebGL the photo is shown as it is; black and white at least stays black and white.
    context.filter = isMonochrome(job.settings.filmSimulation) ? 'grayscale(1)' : 'none';
    context.setTransform(1, 0, 0, -1, 0, height);
    context.drawImage(image, 0, 0, width, height);
    context.setTransform(1, 0, 0, 1, 0, 0);
    return;
  }
  const { gl, canvas, uniforms } = gpu;
  if (canvas.width < width || canvas.height < height) {
    canvas.width = Math.max(canvas.width, width);
    canvas.height = Math.max(canvas.height, height);
  }
  photoTexture(gpu, job.sample, image);

  // Cover: crop the photo to the target's aspect, centred; then zoom towards the focus, at most to one photo pixel
  // per canvas pixel. Texture rows run bottom up, so the focus's y turns round.
  const photoAspect = image.width / image.height;
  const targetAspect = width / height;
  const scaleX = targetAspect < photoAspect ? targetAspect / photoAspect : 1;
  const scaleY = targetAspect > photoAspect ? photoAspect / targetAspect : 1;
  const amount = clamp(job.view?.zoom ?? 0, 0, 1);
  // Photo pixels per canvas pixel when the whole photo shows.
  const density = (image.width * scaleX) / width;
  const full = Math.max(DETAIL_MIN_ZOOM, density);
  const zoom = 1 + amount * (full - 1);
  const spanX = scaleX / zoom;
  const spanY = scaleY / zoom;
  const focusX = 0.5 + amount * ((job.view?.focus.x ?? 0.5) - 0.5);
  const focusY = 0.5 + amount * (0.5 - (job.view?.focus.y ?? 0.5));
  const centreX = clamp(focusX, spanX / 2, 1 - spanX / 2);
  const centreY = clamp(focusY, spanY / 2, 1 - spanY / 2);
  gl.uniform2f(uniforms.uvScale, spanX, spanY);
  gl.uniform2f(uniforms.uvOffset, centreX - spanX / 2, centreY - spanY / 2);

  const grain = job.grain ? grainOf(job.settings) : { amount: 0, size: 1 };
  gl.uniform1f(uniforms.grainAmount, grain.amount);
  // Sized in photo pixels so that, seen whole, a grain is `size` points across on screen.
  gl.uniform1f(uniforms.grainSize, grain.size * window.devicePixelRatio * density);
  gl.uniform2f(uniforms.photoSize, image.width, image.height);

  gl.activeTexture(gl.TEXTURE1);
  gl.texSubImage3D(
    gl.TEXTURE_3D,
    0,
    0,
    0,
    0,
    LUT_SIZE,
    LUT_SIZE,
    LUT_SIZE,
    gl.RGB,
    gl.UNSIGNED_BYTE,
    lutFor(job.settings),
  );
  gl.viewport(0, 0, width, height);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  // The viewport sits at the bottom left of the GL canvas, which is the bottom of the 2D canvas's coordinates.
  context.drawImage(canvas, 0, canvas.height - height, width, height, 0, 0, width, height);
}

const queue = new Map<HTMLCanvasElement, Job>();
let scheduled = false;

function flush(): void {
  scheduled = false;
  const jobs = [...queue.values()];
  const needed = [...new Set(jobs.map((job) => job.sample))];
  void Promise.all(needed.map(async (id) => [id, await loadImage(id)] as const)).then((loaded) => {
    const bitmaps = new Map(loaded);
    const start = performance.now();
    for (const [target, job] of queue) {
      const image = bitmaps.get(job.sample);
      if (!image) continue;
      queue.delete(target);
      if (target.isConnected) paint(job, image);
      if (performance.now() - start > FRAME_BUDGET_MS) break;
    }
    if (queue.size > 0) schedule();
  });
}

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(flush);
}

/** Asks for `target` to show a sample photo through `settings`. The latest request for a canvas wins. */
export function renderPhoto(
  target: HTMLCanvasElement,
  settings: RecipeSettings,
  grain: boolean,
  sample: SceneId,
  view?: PhotoView,
): void {
  queue.set(target, { target, settings, grain, sample, view });
  schedule();
}
