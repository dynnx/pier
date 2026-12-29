import { DECK, type NightLayout, type TimeOfDay } from "@/lib/first-run/welcome";
import { dayShader, LIVE_SAMPLES, nightShader, VERTEX } from "./shaders";
import { WORD_PAPER, wordPictures, type WordShape } from "./word";

/** The most pixels drawn for one picture: while it moves, and for one that stands still. */
const LIVE_PIXELS = 1.4e6;
const STILL_PIXELS = 6e6;
/** A still picture is drawn this often, each time a little finer. */
export const STILL_PASSES = 10;

export type Water = {
  resize: (w: number, h: number, size: number) => void;
  word: (shape: WordShape, layout: NightLayout, mirrored: boolean) => void;
  /** `pass` counts up while a still picture gets finer; -1 while the water moves. */
  draw: (t: number, lit: number, pass: number) => void;
  dispose: () => void;
};

/**
 * Readies the graphics card for the water. null when there is none: the baked picture stays. The
 * shader is compiled beside everything else, since that can take a second on Windows.
 */
export async function createWater(
  canvas: HTMLCanvasElement,
  time: TimeOfDay,
  still: boolean,
): Promise<Water | null> {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: "low-power",
    // Drawn by the processor, it would take all of it.
    failIfMajorPerformanceCaveat: true,
    preserveDrawingBuffer: still,
  });
  if (!gl) return null;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const card = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  if (/swiftshader|llvmpipe|softpipe|basic render/i.test(card)) return null;
  const program = gl.createProgram();
  const source = time === "night" ? nightShader(LIVE_SAMPLES) : dayShader(LIVE_SAMPLES / 2);
  for (const [type, text] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, source],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader || !program) return null;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  if (!program) return null;
  gl.linkProgram(program);
  const beside = gl.getExtension("KHR_parallel_shader_compile");
  while (beside && !gl.isContextLost() && !gl.getProgramParameter(program, beside.COMPLETION_STATUS_KHR))
    await new Promise((done) => setTimeout(done, 30));
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const places = new Map<string, WebGLUniformLocation | null>();
  const at = (name: string) => {
    if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
    return places.get(name) ?? null;
  };
  gl.uniform1i(at("X"), 0);
  gl.uniform1i(at("Y"), 1);
  gl.uniform1f(at("PIER"), 1);
  gl.uniform1f(at("V"), 1);
  gl.uniform1f(at("HY"), 0.075);
  gl.uniform4f(at("B"), 1e3, 0, 1, 1);
  if (still) {
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
  }
  const textures = [gl.createTexture(), gl.createTexture()];
  const upload = (unit: number, picture: HTMLCanvasElement | null) => {
    if (!picture) return;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, textures[unit]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
  };
  return {
    resize(w, h, size) {
      const most = still ? STILL_PIXELS : LIVE_PIXELS;
      const scale =
        Math.min(window.devicePixelRatio || 1, Math.sqrt(most / Math.max(1, w * h))) * size;
      const pw = Math.max(1, Math.round(w * scale));
      const ph = Math.max(1, Math.round(h * scale));
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      gl.viewport(0, 0, pw, ph);
      gl.uniform2f(at("R"), pw, ph);
    },
    word(shape, layout, mirrored) {
      const pictures = wordPictures(shape, mirrored);
      upload(0, pictures.word);
      upload(1, pictures.light);
      // One pixel of the paper in units of the water, at the pier.
      const px = layout.font / pictures.size / layout.unit;
      const base = DECK + (0.24 * layout.font) / layout.unit;
      const wide = (shape.wide * layout.font) / layout.unit;
      const { w, h } = WORD_PAPER;
      gl.uniform1f(at("HY"), layout.lift);
      gl.uniform4f(
        at("B"),
        -(wide / 2 + 1.7),
        base + (WORD_PAPER.base - 0.5) * h * px,
        w * px,
        h * px,
      );
      gl.uniform1f(at("WX"), wide + 1.7);
    },
    draw(t, lit, pass) {
      gl.uniform1f(at("T"), t);
      gl.uniform1f(at("K"), lit);
      gl.uniform1f(at("N"), Math.max(0, pass) * LIVE_SAMPLES);
      if (still) gl.blendColor(0, 0, 0, 1 / (Math.max(0, pass) + 1));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      gl.deleteProgram(program);
      for (const texture of textures) gl.deleteTexture(texture);
    },
  };
}
