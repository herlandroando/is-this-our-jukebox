import type { ArmPoseKey, EyeSpecial } from "./params.ts";
import {
  ARM_POSE_CONFIGS,
  cloneAnchors,
  RIG_LOGICAL_H,
  RIG_LOGICAL_W,
  type LayerAnchor,
  type RigAnchorKey,
} from "./rigAnchors.ts";
import type { Live2DFrameState } from "./useJukeChanAnimator.ts";
import { MOOD_PROFILES } from "../useJukeChanMood.ts";

interface ManifestEntry {
  file: string;
  width: number;
  height: number;
}

interface LoadedTexture {
  image: HTMLImageElement;
  glTex: WebGLTexture | null;
  width: number;
  height: number;
}

interface MeshQuadOptions {
  cols?: number;
  rows?: number;
  alpha?: number;
  bendX?: number;
  rotRad?: number;
  scaleX?: number;
  scaleY?: number;
  offsetX?: number;
  offsetY?: number;
  pivotOriginX?: number;
  pivotOriginY?: number;
  additive?: boolean;
  tintRgb?: [number, number, number];
  tintMix?: number;
  maskTexKey?: RigAnchorKey;
  maskAnchor?: LayerAnchor;
  maskOffsetX?: number;
  maskOffsetY?: number;
  maskScaleX?: number;
  maskScaleY?: number;
  maskRotRad?: number;
  maskOriginX?: number;
  maskOriginY?: number;
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return [0, 0.94, 1];
  const n = parseInt(clean, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;

in vec2 aPos;
in vec2 aUv;
in vec2 aMaskUv;

uniform vec2 uViewport;

out vec2 vUv;
out vec2 vMaskUv;

void main() {
  vUv = aUv;
  vMaskUv = aMaskUv;
  float nx = (aPos.x / uViewport.x) * 2.0 - 1.0;
  float ny = 1.0 - (aPos.y / uViewport.y) * 2.0;
  gl_Position = vec4(nx, ny, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
in vec2 vMaskUv;

uniform sampler2D uTex;
uniform sampler2D uMaskTex;
uniform int uUseMask;
uniform int uMode; // 0 = texture, 1 = radial glow, 2 = solid eq bar
uniform float uAlpha;
uniform vec3 uTint;
uniform float uTintMix;

out vec4 outColor;

void main() {
  if (uMode == 1) {
    vec2 d = (vUv - vec2(0.5)) * 2.0;
    float dist = length(d);
    float falloff = pow(max(0.0, 1.0 - dist), 2.15);
    outColor = vec4(uTint, falloff * uAlpha);
    return;
  }

  if (uMode == 2) {
    // Rounded glowing equalizer bar
    vec2 p = abs(vUv - vec2(0.5)) * 2.0;
    float edge = smoothstep(1.0, 0.65, max(p.x, p.y));
    outColor = vec4(uTint, edge * uAlpha);
    return;
  }

  vec4 tex = texture(uTex, vUv);
  if (tex.a < 0.005) discard;

  float alpha = tex.a * uAlpha;
  if (uUseMask == 1) {
    if (vMaskUv.x < 0.0 || vMaskUv.x > 1.0 || vMaskUv.y < 0.0 || vMaskUv.y > 1.0) {
      discard;
    }
    vec4 m = texture(uMaskTex, vMaskUv);
    float lum = dot(m.rgb, vec3(0.299, 0.587, 0.114));
    // Bright sclera pixels pass (> 0.52), dark eyelashes mask out (< 0.42)
    float insideSclera = m.a * smoothstep(0.42, 0.66, lum);
    alpha *= insideSclera;
  }

  if (alpha < 0.005) discard;
  vec3 col = mix(tex.rgb, uTint, uTintMix);
  outColor = vec4(col, alpha);
}
`;

export class JukeChanMeshRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private ibo: WebGLBuffer | null = null;
  private dummyTex: WebGLTexture | null = null;

  private uViewport: WebGLUniformLocation | null = null;
  private uTex: WebGLUniformLocation | null = null;
  private uMaskTex: WebGLUniformLocation | null = null;
  private uUseMask: WebGLUniformLocation | null = null;
  private uMode: WebGLUniformLocation | null = null;
  private uAlpha: WebGLUniformLocation | null = null;
  private uTint: WebGLUniformLocation | null = null;
  private uTintMix: WebGLUniformLocation | null = null;

  private textures = new Map<string, LoadedTexture>();
  private manifest: Record<string, ManifestEntry> = {};
  private anchors: Record<RigAnchorKey, LayerAnchor> = cloneAnchors();
  private disposed = false;
  public isReady = false;
  public backend: "webgl2" | "canvas2d" = "webgl2";

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.initContext();
  }

  private initContext() {
    const gl = this.canvas.getContext("webgl2", {
      alpha: true,
      antialias: true,
      premultipliedAlpha: false,
      powerPreference: "high-performance",
    });

    if (gl && this.initWebGL(gl)) {
      this.gl = gl;
      this.backend = "webgl2";
      return;
    }

    this.backend = "canvas2d";
    this.ctx2d = this.canvas.getContext("2d");
  }

  private compileShader(
    gl: WebGL2RenderingContext,
    type: number,
    src: string
  ): WebGLShader | null {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn("[JukeChanMeshRenderer] shader compile error:", gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  private initWebGL(gl: WebGL2RenderingContext): boolean {
    const vs = this.compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
    if (!vs || !fs) return false;

    const prog = gl.createProgram();
    if (!prog) return false;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn("[JukeChanMeshRenderer] program link error:", gl.getProgramInfoLog(prog));
      gl.deleteProgram(prog);
      return false;
    }

    this.program = prog;
    this.uViewport = gl.getUniformLocation(prog, "uViewport");
    this.uTex = gl.getUniformLocation(prog, "uTex");
    this.uMaskTex = gl.getUniformLocation(prog, "uMaskTex");
    this.uUseMask = gl.getUniformLocation(prog, "uUseMask");
    this.uMode = gl.getUniformLocation(prog, "uMode");
    this.uAlpha = gl.getUniformLocation(prog, "uAlpha");
    this.uTint = gl.getUniformLocation(prog, "uTint");
    this.uTintMix = gl.getUniformLocation(prog, "uTintMix");

    this.vao = gl.createVertexArray();
    this.vbo = gl.createBuffer();
    this.ibo = gl.createBuffer();

    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    const stride = 6 * 4;
    const locPos = gl.getAttribLocation(prog, "aPos");
    const locUv = gl.getAttribLocation(prog, "aUv");
    const locMaskUv = gl.getAttribLocation(prog, "aMaskUv");
    gl.enableVertexAttribArray(locPos);
    gl.vertexAttribPointer(locPos, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(locUv);
    gl.vertexAttribPointer(locUv, 2, gl.FLOAT, false, stride, 2 * 4);
    gl.enableVertexAttribArray(locMaskUv);
    gl.vertexAttribPointer(locMaskUv, 2, gl.FLOAT, false, stride, 4 * 4);
    gl.bindVertexArray(null);

    // 1x1 white fallback texture so sampler units are always valid
    const dummy = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, dummy);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([255, 255, 255, 255])
    );
    this.dummyTex = dummy;

    gl.enable(gl.BLEND);
    return true;
  }

  public setAnchorOverrides(
    overrides?: Partial<Record<RigAnchorKey, Partial<LayerAnchor>>>
  ) {
    this.anchors = cloneAnchors(overrides);
  }

  public getAnchors(): Record<RigAnchorKey, LayerAnchor> {
    return this.anchors;
  }

  public async loadAssets(onReady?: () => void): Promise<void> {
    try {
      const resp = await fetch("/assets/jukechan/manifest.json");
      if (!resp.ok) throw new Error(`manifest HTTP ${resp.status}`);
      this.manifest = (await resp.json()) as Record<string, ManifestEntry>;
      if (this.disposed) return;

      const entries = Object.entries(this.manifest).filter(
        ([key]) => key !== "master_ref" && key !== "mini_avatar"
      );

      await Promise.all(
        entries.map(([key, meta]) => this.loadSingleTexture(key, meta))
      );

      if (!this.disposed) {
        this.isReady = true;
        onReady?.();
      }
    } catch (err) {
      console.warn("[JukeChanMeshRenderer] failed to load assets:", err);
    }
  }

  private loadSingleTexture(key: string, meta: ManifestEntry): Promise<void> {
    return new Promise((resolve) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        if (this.disposed) {
          resolve();
          return;
        }
        let glTex: WebGLTexture | null = null;
        if (this.gl) {
          const gl = this.gl;
          glTex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, glTex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        }
        this.textures.set(key, {
          image: img,
          glTex,
          width: img.naturalWidth || meta.width,
          height: img.naturalHeight || meta.height,
        });
        resolve();
      };
      img.onerror = () => resolve();
      img.src = meta.file;
    });
  }

  private getHeightForAnchor(key: string, anchor: LayerAnchor): number {
    if (anchor.h) return anchor.h;
    const tex = this.textures.get(key);
    if (tex && tex.width > 0) {
      return anchor.w * (tex.height / tex.width);
    }
    const meta = this.manifest[key];
    if (meta && meta.width > 0) {
      return anchor.w * (meta.height / meta.width);
    }
    return anchor.w;
  }

  private transformPoint(
    lx: number,
    ly: number,
    cx: number,
    cy: number,
    rotRad: number,
    originX: number,
    originY: number
  ): [number, number] {
    const px = cx + lx;
    const py = cy + ly;
    if (Math.abs(rotRad) < 1e-5) return [px, py];
    const dx = px - originX;
    const dy = py - originY;
    const c = Math.cos(rotRad);
    const s = Math.sin(rotRad);
    return [originX + dx * c - dy * s, originY + dx * s + dy * c];
  }

  private drawMesh(
    texKey: string | null,
    anchor: LayerAnchor,
    opts: MeshQuadOptions = {},
    mode: 0 | 1 | 2 = 0
  ) {
    const tex = texKey ? this.textures.get(texKey) : null;
    if (mode === 0 && !tex) return;

    const alpha = opts.alpha ?? 1;
    if (alpha <= 0.005) return;

    const cols = opts.cols ?? 1;
    const rows = opts.rows ?? 1;
    const w = anchor.w * (opts.scaleX ?? 1);
    const h = this.getHeightForAnchor(texKey ?? "torso_hoodie", anchor) * (opts.scaleY ?? 1);
    const cx = anchor.cx + (opts.offsetX ?? 0);
    const cy = anchor.cy + (opts.offsetY ?? 0);
    const rotRad = opts.rotRad ?? 0;
    const originX = opts.pivotOriginX ?? cx;
    const originY = opts.pivotOriginY ?? cy;
    const bendX = opts.bendX ?? 0;

    if (this.gl && this.program && this.vao) {
      this.drawWebGLMesh(
        tex ?? null,
        anchor,
        { cols, rows, w, h, cx, cy, rotRad, originX, originY, bendX, alpha, mode, opts }
      );
      return;
    }

    if (this.ctx2d) {
      this.drawCanvas2DPart(
        tex ?? null,
        anchor,
        { w, h, cx, cy, rotRad, originX, originY, bendX, alpha, mode, opts }
      );
    }
  }

  private drawWebGLMesh(
    tex: LoadedTexture | null,
    anchor: LayerAnchor,
    cfg: {
      cols: number;
      rows: number;
      w: number;
      h: number;
      cx: number;
      cy: number;
      rotRad: number;
      originX: number;
      originY: number;
      bendX: number;
      alpha: number;
      mode: 0 | 1 | 2;
      opts: MeshQuadOptions;
    }
  ) {
    const gl = this.gl!;
    const { cols, rows, w, h, cx, cy, rotRad, originX, originY, bendX, alpha, mode, opts } = cfg;

    const vertCount = (cols + 1) * (rows + 1);
    const verts = new Float32Array(vertCount * 6);

    const maskTex = opts.maskTexKey ? this.textures.get(opts.maskTexKey) : null;
    const useMask = mode === 0 && !!maskTex?.glTex && !!opts.maskAnchor;
    let maskW = 1;
    let maskH = 1;
    let maskX0 = 0;
    let maskY0 = 0;
    if (useMask && opts.maskAnchor && maskTex) {
      const ma = opts.maskAnchor;
      maskW = ma.w * (opts.maskScaleX ?? 1);
      maskH = this.getHeightForAnchor(opts.maskTexKey!, ma) * (opts.maskScaleY ?? 1);
      maskX0 = ma.cx + (opts.maskOffsetX ?? 0) - maskW * 0.5;
      maskY0 = ma.cy + (opts.maskOffsetY ?? 0) - maskH * 0.5;
    }

    let vi = 0;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      // Bend factor relative to pivotY: 0 at root, 1 at free tip
      const distFromPivot = Math.abs(v - anchor.pivotY);
      const maxSpan = Math.max(0.01, Math.max(anchor.pivotY, 1 - anchor.pivotY));
      const t = Math.min(1, distFromPivot / maxSpan);
      const bendOffset = bendX * (t * t);

      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const lx = (u - 0.5) * w + bendOffset;
        const ly = (v - 0.5) * h;
        const [wx, wy] = this.transformPoint(lx, ly, cx, cy, rotRad, originX, originY);

        let mu = 0;
        let mv = 0;
        if (useMask && opts.maskAnchor) {
          // Invert mask rotation around mask origin to get mask-local UV
          const mOx = opts.maskOriginX ?? opts.maskAnchor.cx;
          const mOy = opts.maskOriginY ?? opts.maskAnchor.cy;
          const mr = -(opts.maskRotRad ?? 0);
          const dx = wx - mOx;
          const dy = wy - mOy;
          const mc = Math.cos(mr);
          const ms = Math.sin(mr);
          const unrotX = mOx + dx * mc - dy * ms;
          const unrotY = mOy + dx * ms + dy * mc;
          mu = (unrotX - maskX0) / maskW;
          mv = (unrotY - maskY0) / maskH;
        }

        verts[vi++] = wx;
        verts[vi++] = wy;
        verts[vi++] = u;
        verts[vi++] = v;
        verts[vi++] = mu;
        verts[vi++] = mv;
      }
    }

    const indices = new Uint16Array(cols * rows * 6);
    let ii = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * (cols + 1) + c;
        const b = a + 1;
        const d = (r + 1) * (cols + 1) + c;
        const e = d + 1;
        indices[ii++] = a;
        indices[ii++] = d;
        indices[ii++] = b;
        indices[ii++] = b;
        indices[ii++] = d;
        indices[ii++] = e;
      }
    }

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.DYNAMIC_DRAW);

    if (opts.additive) {
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    } else {
      gl.blendFuncSeparate(
        gl.SRC_ALPHA,
        gl.ONE_MINUS_SRC_ALPHA,
        gl.ONE,
        gl.ONE_MINUS_SRC_ALPHA
      );
    }

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex?.glTex ?? this.dummyTex);
    gl.uniform1i(this.uTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, useMask ? maskTex!.glTex : this.dummyTex);
    gl.uniform1i(this.uMaskTex, 1);

    gl.uniform2f(this.uViewport, RIG_LOGICAL_W, RIG_LOGICAL_H);
    gl.uniform1i(this.uUseMask, useMask ? 1 : 0);
    gl.uniform1i(this.uMode, mode);
    gl.uniform1f(this.uAlpha, alpha);
    const tint = opts.tintRgb ?? [1, 1, 1];
    gl.uniform3f(this.uTint, tint[0], tint[1], tint[2]);
    gl.uniform1f(this.uTintMix, opts.tintMix ?? 0);

    gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  }

  private drawCanvas2DPart(
    tex: LoadedTexture | null,
    _anchor: LayerAnchor,
    cfg: {
      w: number;
      h: number;
      cx: number;
      cy: number;
      rotRad: number;
      originX: number;
      originY: number;
      bendX: number;
      alpha: number;
      mode: 0 | 1 | 2;
      opts: MeshQuadOptions;
    }
  ) {
    const ctx = this.ctx2d!;
    const { w, h, cx, cy, rotRad, originX, originY, bendX, alpha, mode, opts } = cfg;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (opts.additive) ctx.globalCompositeOperation = "lighter";
    ctx.translate(originX, originY);
    ctx.rotate(rotRad);
    ctx.translate(cx - originX, cy - originY);

    if (mode === 1) {
      const [r, g, b] = opts.tintRgb ?? [0, 0.94, 1];
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, w * 0.5);
      grad.addColorStop(
        0,
        `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, 1)`
      );
      grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = grad;
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
    } else if (mode === 2) {
      const [r, g, b] = opts.tintRgb ?? [0, 0.94, 1];
      ctx.fillStyle = `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
      ctx.beginPath();
      ctx.roundRect(-w * 0.5, -h * 0.5, w, h, Math.min(w, h) * 0.4);
      ctx.fill();
    } else if (tex) {
      const dx = -w * 0.5 + bendX * 0.35;
      const dy = -h * 0.5;
      if (opts.maskAnchor) {
        // Clamp iris safely inside eye bounds in Canvas2D fallback
        ctx.beginPath();
        const mw = opts.maskAnchor.w * (opts.maskScaleX ?? 1) * 0.85;
        const mh =
          this.getHeightForAnchor(opts.maskTexKey!, opts.maskAnchor) *
          (opts.maskScaleY ?? 1) *
          0.72;
        ctx.ellipse(
          (opts.maskAnchor.cx + (opts.maskOffsetX ?? 0)) - cx,
          (opts.maskAnchor.cy + (opts.maskOffsetY ?? 0)) - cy,
          mw * 0.5,
          mh * 0.5,
          0,
          0,
          Math.PI * 2
        );
        ctx.clip();
      }
      ctx.drawImage(tex.image, dx, dy, w, h);
    }
    ctx.restore();
  }

  private getBrowKey(browY: number, browAngle: number, eyeSmile: number): string {
    if (browAngle > 0.35) return "brows_angry";
    if (browAngle < -0.35) return "brows_sad";
    if (eyeSmile > 0.45 || browY > 0.28) return "brows_happy";
    return "brows_neutral";
  }

  private getMouthKey(frame: Live2DFrameState): {
    key: RigAnchorKey;
    sy: number;
  } {
    if (frame.mouthShape === "pout" && frame.mouthOpen < 0.2) {
      return { key: "mouth_pout", sy: 1 };
    }
    if (
      (frame.moodKey === "galau" || frame.emotion === "sad") &&
      frame.mouthOpen > 0.16
    ) {
      return { key: "mouth_open_o", sy: 0.65 + frame.mouthOpen * 0.45 };
    }
    if (frame.mouthShape === "o" && frame.mouthOpen < 0.45) {
      return { key: "mouth_open_o", sy: 0.72 + frame.mouthOpen * 0.65 };
    }
    if (frame.mouthOpen > 0.52) {
      return { key: "mouth_open_a", sy: 0.72 + frame.mouthOpen * 0.35 };
    }
    if (frame.mouthOpen > 0.16) {
      return { key: "mouth_open_i", sy: 0.68 + frame.mouthOpen * 0.48 };
    }
    if (frame.mouthShape === "cat" || frame.mouthForm > 0.55) {
      return { key: "mouth_cat", sy: 1 };
    }
    const frownSquash = frame.mouthForm < -0.15 ? -0.9 : 1;
    return { key: "mouth_smile", sy: frownSquash };
  }

  private renderArmPose(
    pose: ArmPoseKey,
    alpha: number,
    layer: "behind" | "front",
    frame: Live2DFrameState,
    bodyShiftY: number,
    bodyRotRad: number,
    headShiftX: number,
    headShiftY: number,
    headRotRad: number
  ) {
    if (alpha <= 0.005) return;
    const pieces = ARM_POSE_CONFIGS[pose] ?? ARM_POSE_CONFIGS.relaxed;
    const bodyPivotX = 300;
    const bodyPivotY = 690;
    const idleSwayRad =
      ((Math.sin(frame.nowMs * 0.0024) * 1.3 - frame.bodySway * 0.3) * Math.PI) / 180;

    for (const piece of pieces) {
      if (piece.layer !== layer) continue;
      const anchor = this.anchors[piece.anchorKey];
      const h = this.getHeightForAnchor(piece.assetKey, anchor);
      let dx = 0;
      let dy = bodyShiftY;
      let rot = bodyRotRad;

      if (layer === "behind") {
        rot += piece.side === "L" ? idleSwayRad : -idleSwayRad;
      } else if (pose === "holdEarcup") {
        dx = headShiftX * 0.42;
        dy = headShiftY * 0.55 + bodyShiftY * 0.45;
        rot += (frame.armWavePhase * 1.4 + frame.headRoll * 0.3) * (Math.PI / 180);
      } else if (pose === "peace") {
        rot += (frame.armWavePhase * 3.8 + frame.headRoll * 0.2) * (Math.PI / 180);
      } else if (pose === "wave") {
        rot += (frame.armWavePhase * 9.5) * (Math.PI / 180);
      } else if (pose === "thumbsUp") {
        dy += frame.armWavePhase * 3.5;
        rot += (frame.armWavePhase * 2.2) * (Math.PI / 180);
      } else if (pose === "holdMic") {
        dx = headShiftX * 0.35;
        dy += headShiftY * 0.35 + frame.armWavePhase * 2.8;
        rot += (frame.headRoll * 0.35) * (Math.PI / 180);
      } else if (pose === "clap") {
        dy -= Math.abs(frame.armWavePhase) * 4.0;
        rot += (frame.armWavePhase * 2.5) * (Math.PI / 180);
      } else if (pose === "heartHands" || pose === "claspedSad") {
        dy += frame.armWavePhase * 2.8 - frame.breath * 2.0;
      } else if (pose === "crossedPout") {
        dy -= frame.breath * 3.0;
      } else if (pose === "fanHot" || pose === "airGuitar" || pose === "surprisedUp") {
        dy += Math.sin(frame.armWavePhase) * 4.0;
        rot += (frame.armWavePhase * 5.2) * (Math.PI / 180);
      }

      const pivotOriginX =
        layer === "behind" ? bodyPivotX : anchor.cx + dx + (anchor.pivotX - 0.5) * anchor.w;
      const pivotOriginY =
        layer === "behind" ? bodyPivotY : anchor.cy + dy + (anchor.pivotY - 0.5) * h;

      this.drawMesh(piece.assetKey, anchor, {
        alpha,
        offsetX: dx,
        offsetY: dy,
        rotRad: rot,
        pivotOriginX,
        pivotOriginY,
        scaleX: 0.98 + alpha * 0.02,
        scaleY: 0.98 + alpha * 0.02,
      });
    }
  }

  public render(frame: Live2DFrameState) {
    // Sync Canvas pixel size with minimum 1.5x supersampling on 1x displays for crisp lineart
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, Math.max(1.5, window.devicePixelRatio || 1));
    const targetW = Math.max(360, Math.round((rect.width || 300) * dpr));
    const targetH = Math.max(480, Math.round((rect.height || 400) * dpr));
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    if (this.gl) {
      this.gl.viewport(0, 0, targetW, targetH);
      this.gl.clearColor(0, 0, 0, 0);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    } else if (this.ctx2d) {
      this.ctx2d.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx2d.clearRect(0, 0, targetW, targetH);
      this.ctx2d.setTransform(
        targetW / RIG_LOGICAL_W,
        0,
        0,
        targetH / RIG_LOGICAL_H,
        0,
        0
      );
    }

    const moodProfile = MOOD_PROFILES[frame.moodKey] ?? MOOD_PROFILES.hype;
    const primaryRgb = hexToRgb01(moodProfile.primary);
    const secondaryRgb = hexToRgb01(moodProfile.secondary);

    const bodyShiftY = frame.bounce * 1.15;
    const bodyRotRad = (frame.bodySway * Math.PI) / 180;
    const bodyScaleX = 1 + frame.breath * 0.012;
    const bodyScaleY = 1 + frame.breath * 0.016;

    const headShiftX = frame.headYaw * 14;
    const headShiftY = frame.bounce * 1.2 + frame.headPitch * 11;
    const headRotRad = (frame.headRoll * Math.PI) / 180;
    const headPivotX = 300 + headShiftX;
    const headPivotY = 418 + headShiftY;
    const yawSquashX = 1 - Math.abs(frame.headYaw) * 0.04;

    const pOffset = (anchor: LayerAnchor) => ({
      dx: headShiftX + frame.headYaw * 13 * anchor.parallaxZ,
      dy: headShiftY + frame.headPitch * 9 * anchor.parallaxZ,
    });

    // 1. Mood-Adaptive Ambient Rim Glow behind silhouette
    const glowPulse = 0.24 + (frame.isPlaying ? frame.bassEnergy * 0.22 : 0.05);
    this.drawMesh(
      null,
      { cx: 300, cy: 365, w: 540, h: 660, pivotX: 0.5, pivotY: 0.5, parallaxZ: 0 },
      { alpha: glowPulse, tintRgb: primaryRgb, additive: true },
      1
    );

    // 2. Back Hair (4x6 soft-bend mesh)
    {
      const a = this.anchors.back_hair;
      const { dx, dy } = pOffset(a);
      this.drawMesh("back_hair", a, {
        cols: 4,
        rows: 6,
        offsetX: dx,
        offsetY: dy,
        rotRad: headRotRad * 0.45 + (frame.hair.backRot * Math.PI) / 180,
        bendX: frame.hair.backRot * 2.2,
        pivotOriginX: headPivotX,
        pivotOriginY: 200 + dy,
      });
    }

    // 3. Arms Behind Torso (180ms smooth crossfade)
    if (frame.armPoseBlend < 0.995 && frame.prevArmPose !== frame.armPose) {
      this.renderArmPose(
        frame.prevArmPose,
        1 - frame.armPoseBlend,
        "behind",
        frame,
        bodyShiftY,
        bodyRotRad,
        headShiftX,
        headShiftY,
        headRotRad
      );
    }
    this.renderArmPose(
      frame.armPose,
      frame.prevArmPose === frame.armPose ? 1 : frame.armPoseBlend,
      "behind",
      frame,
      bodyShiftY,
      bodyRotRad,
      headShiftX,
      headShiftY,
      headRotRad
    );

    // 4. Torso Hoodie (2x3 breathing mesh) + Reactive Equalizer Glow Overlay
    {
      const a = this.anchors.torso_hoodie;
      const isNonHypeMood = frame.moodKey !== "hype";
      this.drawMesh("torso_hoodie", a, {
        cols: 2,
        rows: 3,
        offsetY: bodyShiftY,
        rotRad: bodyRotRad,
        scaleX: bodyScaleX,
        scaleY: bodyScaleY,
        pivotOriginX: 300,
        pivotOriginY: 690,
        tintRgb: primaryRgb,
        tintMix: isNonHypeMood ? 0.08 : 0,
      });

      // 6 glowing audio-reactive bars aligned directly onto torso_hoodie chest equalizer
      const th = this.getHeightForAnchor("torso_hoodie", a);
      const barCxFracs = [0.305, 0.383, 0.462, 0.54, 0.618, 0.696];
      const barMaxFracs = [0.09, 0.148, 0.125, 0.148, 0.105, 0.11];
      const eqBottomY = a.cy + (0.532 - 0.5) * th + bodyShiftY;
      const barW = Math.max(8, a.w * 0.052);
      for (let i = 0; i < 6; i++) {
        const wave =
          0.5 +
          0.5 *
            Math.sin(
              frame.nowMs * 0.0085 + i * 0.9 + (frame.isPlaying ? frame.bassEnergy * 3.5 : 0)
            );
        const energy = frame.isPlaying
          ? 0.35 + frame.bassEnergy * 0.65 * wave + frame.vocalEnergy * 0.25
          : 0.25 + 0.15 * wave;
        const barH = Math.max(8, th * barMaxFracs[i] * Math.min(1.22, energy));
        const barColor = i % 2 === 0 ? primaryRgb : secondaryRgb;
        this.drawMesh(
          null,
          {
            cx: a.cx + (barCxFracs[i] - 0.5) * a.w,
            cy: eqBottomY - barH * 0.5,
            w: barW,
            h: barH,
            pivotX: 0.5,
            pivotY: 1,
            parallaxZ: 0,
          },
          {
            alpha: frame.isPlaying ? 0.5 : 0.22,
            tintRgb: barColor,
            additive: true,
            rotRad: bodyRotRad,
            pivotOriginX: 300,
            pivotOriginY: 690,
          },
          2
        );
      }
    }

    // 5. Head & Neck Blank
    {
      const a = this.anchors.head_neck_blank;
      this.drawMesh("head_neck_blank", a, {
        offsetX: headShiftX,
        offsetY: headShiftY,
        rotRad: headRotRad,
        scaleX: yawSquashX,
        pivotOriginX: headPivotX,
        pivotOriginY: headPivotY,
      });
    }

    // 6. Puffed Cheek Pout Patch (smooth alpha crossfade)
    if (frame.cheekPuff > 0.02) {
      const a = this.anchors.cheek_pout;
      const { dx, dy } = pOffset(a);
      this.drawMesh("cheek_pout", a, {
        alpha: Math.min(1, frame.cheekPuff),
        offsetX: dx,
        offsetY: dy,
        rotRad: headRotRad,
        scaleX: yawSquashX,
        pivotOriginX: headPivotX,
        pivotOriginY: headPivotY,
      });
    }

    // 7. Eyes & Gaze Tracking + Special Eye FX
    {
      const isAsleepOrClosed = frame.awareness === "asleep" || frame.eyeOpenL < 0.14;
      const isHappyArch = !isAsleepOrClosed && frame.eyeSmile > 0.45;
      const isTeary =
        !isAsleepOrClosed &&
        !isHappyArch &&
        (frame.eyeSpecial === "tears" || frame.moodKey === "galau");
      const isHalfLidded =
        !isAsleepOrClosed &&
        !isHappyArch &&
        !isTeary &&
        frame.eyeOpenL < 0.72 &&
        (frame.emotion === "pout" ||
          frame.emotion === "annoyed" ||
          frame.emotion === "sleepy");

      if (isAsleepOrClosed) {
        const a = this.anchors.eyes_closed;
        const { dx, dy } = pOffset(a);
        this.drawMesh("eyes_closed", a, {
          offsetX: dx,
          offsetY: dy,
          rotRad: headRotRad,
          scaleX: yawSquashX,
          pivotOriginX: headPivotX,
          pivotOriginY: headPivotY,
        });
      } else if (isHappyArch) {
        const a = this.anchors.eyes_happy;
        const { dx, dy } = pOffset(a);
        this.drawMesh("eyes_happy", a, {
          alpha: Math.min(1, (frame.eyeSmile - 0.35) / 0.35),
          offsetX: dx,
          offsetY: dy,
          rotRad: headRotRad,
          scaleX: yawSquashX,
          pivotOriginX: headPivotX,
          pivotOriginY: headPivotY,
        });
      } else if (isTeary) {
        const a = this.anchors.eyes_teary;
        const { dx, dy } = pOffset(a);
        this.drawMesh("eyes_teary", a, {
          offsetX: dx,
          offsetY: dy,
          rotRad: headRotRad,
          scaleX: yawSquashX,
          scaleY: Math.max(0.25, Math.min(1.12, frame.eyeOpenL)),
          pivotOriginX: headPivotX,
          pivotOriginY: headPivotY,
        });
      } else if (isHalfLidded) {
        const a = this.anchors.eyes_half;
        const { dx, dy } = pOffset(a);
        this.drawMesh("eyes_half", a, {
          offsetX: dx,
          offsetY: dy,
          rotRad: headRotRad,
          scaleX: yawSquashX,
          pivotOriginX: headPivotX,
          pivotOriginY: headPivotY,
        });
      } else {
        const openScaleY = Math.max(0.15, Math.min(1.15, frame.eyeOpenL));
        const scleraL = this.anchors.eye_sclera_L;
        const scleraR = this.anchors.eye_sclera_R;
        const offSL = pOffset(scleraL);
        const offSR = pOffset(scleraR);

        this.drawMesh("eye_sclera_L", scleraL, {
          offsetX: offSL.dx,
          offsetY: offSL.dy,
          rotRad: headRotRad,
          scaleX: yawSquashX,
          scaleY: openScaleY,
          pivotOriginX: headPivotX,
          pivotOriginY: headPivotY,
        });
        this.drawMesh("eye_sclera_R", scleraR, {
          offsetX: offSR.dx,
          offsetY: offSR.dy,
          rotRad: headRotRad,
          scaleX: yawSquashX,
          scaleY: openScaleY,
          pivotOriginX: headPivotX,
          pivotOriginY: headPivotY,
        });

        const irisL = this.anchors.eye_iris_L;
        const irisR = this.anchors.eye_iris_R;
        const offIL = pOffset(irisL);
        const offIR = pOffset(irisR);
        const gazeDx = frame.gazeX * 8.0;
        const gazeDy = frame.gazeY * 5.2;
        const irisScaleY = Math.min(frame.pupilScale, openScaleY);

        this.drawMesh("eye_iris_L", irisL, {
          offsetX: offIL.dx + gazeDx,
          offsetY: offIL.dy + gazeDy,
          rotRad: headRotRad,
          scaleX: frame.pupilScale * yawSquashX,
          scaleY: irisScaleY,
          pivotOriginX: headPivotX,
          pivotOriginY: headPivotY,
          maskTexKey: "eye_sclera_L",
          maskAnchor: scleraL,
          maskOffsetX: offSL.dx,
          maskOffsetY: offSL.dy,
          maskScaleX: yawSquashX,
          maskScaleY: openScaleY,
          maskRotRad: headRotRad,
          maskOriginX: headPivotX,
          maskOriginY: headPivotY,
        });
        this.drawMesh("eye_iris_R", irisR, {
          offsetX: offIR.dx + gazeDx,
          offsetY: offIR.dy + gazeDy,
          rotRad: headRotRad,
          scaleX: frame.pupilScale * yawSquashX,
          scaleY: irisScaleY,
          pivotOriginX: headPivotX,
          pivotOriginY: headPivotY,
          maskTexKey: "eye_sclera_R",
          maskAnchor: scleraR,
          maskOffsetX: offSR.dx,
          maskOffsetY: offSR.dy,
          maskScaleX: yawSquashX,
          maskScaleY: openScaleY,
          maskRotRad: headRotRad,
          maskOriginX: headPivotX,
          maskOriginY: headPivotY,
        });

        // Special Eye Overlay Icons (heart / star / spiral)
        if (
          frame.eyeSpecial === "heart" ||
          frame.eyeSpecial === "star" ||
          frame.eyeSpecial === "spiral"
        ) {
          const fxKey = `eye_fx_${frame.eyeSpecial}` as const;
          const fxPulse = 0.92 + 0.12 * Math.sin(frame.nowMs * 0.01);
          const fxSize = 16 * fxPulse;
          const fxAnchorL: LayerAnchor = {
            ...irisL,
            w: fxSize,
            h: fxSize,
          };
          const fxAnchorR: LayerAnchor = {
            ...irisR,
            w: fxSize,
            h: fxSize,
          };
          this.drawMesh(fxKey, fxAnchorL, {
            alpha: 0.92,
            offsetX: offIL.dx + gazeDx,
            offsetY: offIL.dy + gazeDy,
            rotRad: headRotRad,
            pivotOriginX: headPivotX,
            pivotOriginY: headPivotY,
          });
          this.drawMesh(fxKey, fxAnchorR, {
            alpha: 0.92,
            offsetX: offIR.dx + gazeDx,
            offsetY: offIR.dy + gazeDy,
            rotRad: headRotRad,
            pivotOriginX: headPivotX,
            pivotOriginY: headPivotY,
          });
        }
      }
    }

    // 8. Expressive Eyebrows
    {
      const browAnchor = this.anchors.brows;
      const { dx, dy } = pOffset(browAnchor);
      const browKey = this.getBrowKey(frame.browY, frame.browAngle, frame.eyeSmile);
      this.drawMesh(browKey, browAnchor, {
        offsetX: dx,
        offsetY: dy - frame.browY * 9,
        rotRad: headRotRad,
        scaleX: yawSquashX,
        pivotOriginX: headPivotX,
        pivotOriginY: headPivotY,
      });
    }

    // 9. Mouth & Lip-Sync (fade out smoothly when cheek_pout covers mouth)
    if (frame.cheekPuff < 0.85) {
      const { key: mouthKey, sy } = this.getMouthKey(frame);
      const a = this.anchors[mouthKey];
      const { dx, dy } = pOffset(a);
      this.drawMesh(mouthKey, a, {
        alpha: Math.max(0, 1 - frame.cheekPuff * 1.4),
        offsetX: dx,
        offsetY: dy,
        rotRad: headRotRad,
        scaleX: yawSquashX,
        scaleY: sy,
        pivotOriginX: headPivotX,
        pivotOriginY: headPivotY,
      });
    }

    // 10. Side Locks (2x5 soft quadratic bend meshes)
    {
      const sl = this.anchors.side_lock_L;
      const offL = pOffset(sl);
      this.drawMesh("side_lock_L", sl, {
        cols: 2,
        rows: 5,
        offsetX: offL.dx,
        offsetY: offL.dy,
        rotRad: headRotRad + (frame.hair.sideLRot * 0.5 * Math.PI) / 180,
        bendX: frame.hair.sideLRot * 2.0,
        pivotOriginX: headPivotX,
        pivotOriginY: headPivotY,
      });

      const sr = this.anchors.side_lock_R;
      const offR = pOffset(sr);
      this.drawMesh("side_lock_R", sr, {
        cols: 2,
        rows: 5,
        offsetX: offR.dx,
        offsetY: offR.dy,
        rotRad: headRotRad + (frame.hair.sideRRot * 0.5 * Math.PI) / 180,
        bendX: frame.hair.sideRRot * 2.0,
        pivotOriginX: headPivotX,
        pivotOriginY: headPivotY,
      });
    }

    // 11. Front Bangs + Vinyl Hairclip + Headphones (2.5D forward parallax)
    {
      const a = this.anchors.front_bangs_gear;
      const { dx, dy } = pOffset(a);
      const isNonHype = frame.moodKey !== "hype";
      this.drawMesh("front_bangs_gear", a, {
        cols: 2,
        rows: 2,
        offsetX: dx,
        offsetY: dy,
        rotRad: headRotRad + (frame.hair.bangsRot * 0.28 * Math.PI) / 180,
        scaleX: yawSquashX,
        pivotOriginX: headPivotX,
        pivotOriginY: headPivotY,
        tintRgb: primaryRgb,
        tintMix: isNonHype ? 0.06 : 0,
      });
    }

    // 12. Expressive Spring Ahoge (2x4 bendable tuft)
    {
      const a = this.anchors.ahoge;
      const { dx, dy } = pOffset(a);
      this.drawMesh("ahoge", a, {
        cols: 2,
        rows: 4,
        offsetX: dx,
        offsetY: dy,
        rotRad: headRotRad + (frame.hair.ahogeRot * 0.45 * Math.PI) / 180,
        bendX: frame.hair.ahogeRot * 1.15,
        pivotOriginX: headPivotX,
        pivotOriginY: headPivotY,
      });
    }

    // 13. Foreground Arms (smooth 180ms pose crossfade)
    if (frame.armPoseBlend < 0.995 && frame.prevArmPose !== frame.armPose) {
      this.renderArmPose(
        frame.prevArmPose,
        1 - frame.armPoseBlend,
        "front",
        frame,
        bodyShiftY,
        bodyRotRad,
        headShiftX,
        headShiftY,
        headRotRad
      );
    }
    this.renderArmPose(
      frame.armPose,
      frame.prevArmPose === frame.armPose ? 1 : frame.armPoseBlend,
      "front",
      frame,
      bodyShiftY,
      bodyRotRad,
      headShiftX,
      headShiftY,
      headRotRad
    );
  }

  public dispose() {
    this.disposed = true;
    if (this.gl) {
      const gl = this.gl;
      for (const tex of this.textures.values()) {
        if (tex.glTex) gl.deleteTexture(tex.glTex);
      }
      if (this.dummyTex) gl.deleteTexture(this.dummyTex);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      if (this.ibo) gl.deleteBuffer(this.ibo);
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.program) gl.deleteProgram(this.program);
    }
    this.textures.clear();
  }
}

export type { EyeSpecial };
