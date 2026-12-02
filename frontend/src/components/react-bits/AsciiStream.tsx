"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import * as THREE from "three";
import "./ascii-stream.css";

export type AsciiStreamShape = "fan" | "funnel";

export interface AsciiStreamHandle {
  burst: (strength?: number) => void;
}

export interface AsciiStreamProps {
  colors?: [string, string];
  backgroundColor?: string;
  shape?: AsciiStreamShape;
  characters?: string;
  text?: string;
  scramble?: number;
  shuffle?: number;
  fontFamily?: string;
  fontWeight?: number | string;
  size?: number;
  spacing?: number;
  angle?: number;
  originX?: number;
  originY?: number;
  spread?: number;
  curve?: number;
  skew?: number;
  streams?: number;
  rows?: number;
  lines?: number;
  speed?: number;
  variance?: number;
  glyphs?: number;
  pulse?: number;
  pulseSpeed?: number;
  sheen?: number;
  beam?: number;
  flare?: number;
  glow?: number;
  grain?: number;
  intensity?: number;
  fade?: number;
  burstEvery?: number;
  intro?: boolean;
  interactive?: boolean;
  ignite?: number;
  burst?: number;
  seed?: number;
  paused?: boolean;
  quality?: number;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

interface Settings {
  colors: [string, string];
  backgroundColor: string;
  shape: AsciiStreamShape;
  characters: string;
  text: string;
  scramble: number;
  shuffle: number;
  fontFamily: string;
  fontWeight: number | string;
  size: number;
  spacing: number;
  angle: number;
  originX: number;
  originY: number;
  spread: number;
  curve: number;
  skew: number;
  streams: number;
  rows: number;
  lines: number;
  speed: number;
  variance: number;
  glyphs: number;
  pulse: number;
  pulseSpeed: number;
  sheen: number;
  beam: number;
  flare: number;
  glow: number;
  grain: number;
  intensity: number;
  fade: number;
  burstEvery: number;
  intro: boolean;
  interactive: boolean;
  ignite: number;
  burst: number;
  seed: number;
  paused: boolean;
  quality: number;
  reduced: boolean;
}

interface Controller {
  sync: () => void;
  burst: (strength?: number) => void;
  destroy: () => void;
}

interface Glint {
  at: number;
  span: number;
  amp: number;
  pace: number;
}

interface Strand {
  side: number;
  at: number;
  level: number;
  thick: number;
  tone: number;
  hot: number;
  drift: number;
  out: number;
  outLevel: number;
  outTone: number;
  inn: number;
  innLevel: number;
  band: [number, number] | null;
  glints: Glint[];
}

type Rgb = [number, number, number];

const DEFAULT_COLORS: [string, string] = ["#5227FF", "#FF9FFC"];
const DEFAULT_CHARACTERS = "ABCEGKRSXZ0235689";
const DEFAULT_FONT = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';
const MAX_LINES = 24;
const MAX_BANDS = 8;
const COLUMNS = 8;
const CELL_WIDTH = 72;
const CELL_HEIGHT = 120;
const BURSTS = 4;
const INTRO_SECONDS = 2.6;
const GLINT_FROM = Math.log(0.16);
const GLINT_SPAN = Math.log(1.7) - GLINT_FROM;
const TAU = Math.PI * 2;
const RAD = Math.PI / 180;

const strand = (
  side: number,
  at: number,
  level: number,
  thick: number,
  tone: number,
  hot: number,
  glints: Glint[] = [],
  band: [number, number] | null = null,
  out = 0,
  outLevel = 0,
  inn = 0,
  innLevel = 0,
): Strand => ({ side, at, level, thick, tone, hot, drift: 0.12, out, outLevel, outTone: tone, inn, innLevel, band, glints });

const MAINS: Strand[] = [
  strand(1, 0.56, 1, 1.05, 0.05, 0.1, [{ at: 0.97, span: 0.3, amp: 1.6, pace: 1 }], [0.6, 0.78], 0.3, 0.36, 0.16, 0.5),
  strand(-1, 0.7, 1, 1.05, 0.3, 1, [{ at: 0.93, span: 0.26, amp: 1.25, pace: 0.9 }], [0.57, 0.81], 0.2, 0.3, 0.24, 0.36),
  strand(-1, 0.3, 0.8, 1.4, 0, 0.05, [{ at: 0.4, span: 0.32, amp: 1, pace: 0.6 }], [0.33, 0.46], 0.16, 0.5, 0.08, 0.3),
  strand(1, 0.83, 0.8, 1, 0.45, 1, [{ at: 0.6, span: 0.24, amp: 1.2, pace: 1.15 }], [0.79, 0.94], 0.1, 0.24, 0.12, 0.24),
  strand(1, 0.27, 0.7, 1.4, 0, 0.05, [{ at: 0.55, span: 0.34, amp: 0.9, pace: 0.65 }], [0.3, 0.41], 0.14, 0.4, 0.1, 0.44),
  strand(-1, 0.97, 0.75, 1, 0.5, 1, [{ at: 0.66, span: 0.24, amp: 1.15, pace: 1.1 }], [0.9, 1.06], 0.1, 0.2, 0.12, 0.2),
  strand(1, 1.24, 0.6, 1, 0.35, 0.8, [{ at: 0.45, span: 0.24, amp: 0.9, pace: 1.25 }], [1.16, 1.32], 0.08, 0.18, 0.08, 0.18),
  strand(-1, 1.3, 0.55, 1, 0.4, 0.9, [{ at: 0.5, span: 0.24, amp: 0.85, pace: 1.2 }], [1.22, 1.38], 0.08, 0.18, 0.08, 0.18),
];

const ACCENTS: Strand[] = [
  strand(1, 1, 0.7, 0.85, 0.05, 0.1, [{ at: 0.72, span: 0.26, amp: 0.95, pace: 1.3 }]),
  strand(-1, 0.15, 0.5, 0.9, 0.75, 1, [{ at: 0.9, span: 0.5, amp: 0.5, pace: 0.7 }], null, 0.05, 0.16),
  strand(1, 0.15, 0.3, 0.8, 0.4, 0.6, [{ at: 1.05, span: 0.5, amp: 0.3, pace: 0.6 }]),
  strand(-1, 1.12, 0.22, 0.8, 0.4, 0.5, [], null, 0.12, 0.12),
  strand(1, 0.68, 0.2, 0.75, 0.35, 0.5),
  strand(-1, 0.5, 0.18, 0.75, 0.3, 0.5, [], null, 0, 0, 0.1, 0.1),
  strand(1, 0.44, 0.16, 0.75, 0.2, 0.4),
  strand(-1, 1.23, 0.18, 0.75, 0.4, 0.5, [], null, 0.1, 0.1),
  strand(1, 0.94, 0.15, 0.7, 0.4, 0.5),
  strand(-1, 0.86, 0.17, 0.7, 0.45, 0.5),
  strand(-1, 1.42, 0.16, 0.75, 0.4, 0.5, [], null, 0.12, 0.1),
  strand(1, 1.12, 0.13, 0.7, 0.3, 0.4),
  strand(-1, 0.21, 0.16, 0.75, 0.2, 0.4),
  strand(-1, 1.6, 0.12, 0.7, 0.4, 0.5),
  strand(1, 1.36, 0.1, 0.7, 0.35, 0.4),
  strand(1, 0.38, 0.14, 0.75, 0.15, 0.3),
];

const passVertex = `
out vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const streamFragment = `
precision highp float;
precision highp int;

uniform vec2 uResolution;
uniform vec2 uOrigin;
uniform vec2 uAxis;
uniform float uLength;
uniform float uBack;
uniform float uPixel;
uniform float uUnit;
uniform float uThick;
uniform float uFunnel;
uniform vec2 uKappa;
uniform vec2 uWide;
uniform int uLineCount;
uniform vec4 uLineA[${MAX_LINES}];
uniform vec4 uLineB[${MAX_LINES}];
uniform vec4 uLineC[${MAX_LINES}];
uniform vec4 uGlintA[${MAX_LINES}];
uniform vec4 uGlintB[${MAX_LINES}];
uniform int uBandCount;
uniform vec4 uBandA[${MAX_BANDS}];
uniform vec4 uBandB[${MAX_BANDS}];
uniform float uRow;
uniform float uAspect;
uniform sampler2D uAtlas;
uniform vec4 uGrid;
uniform sampler2D uText;
uniform float uTextLength;
uniform float uScramble;
uniform float uShuffle;
uniform float uTime;
uniform float uFlow;
uniform float uVariance;
uniform float uGlyphs;
uniform float uPulse;
uniform float uSheen;
uniform float uBeam;
uniform float uFlare;
uniform float uFade;
uniform float uSeed;
uniform float uIntro;
uniform float uWhite;
uniform float uFlip;
uniform vec3 uLabA;
uniform vec3 uLabB;
uniform vec3 uHot;
uniform vec3 uAzure;
uniform vec3 uWarm;
uniform vec3 uCream;
uniform vec3 uBursts[${BURSTS}];

out vec4 fragColor;

uint pcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

float rnd(float a, float b) {
  uint h = pcg(pcg(uint(int(a))) + uint(int(b)) * 2654435761u + uint(int(uSeed)));
  return float(h >> 8) * (1.0 / 16777216.0);
}

vec3 fromLab(vec3 c) {
  float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  l = l * l * l;
  m = m * m * m;
  s = s * s * s;
  return max(
    vec3(
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    ),
    0.0
  );
}

vec3 ramp(float t) {
  return fromLab(mix(uLabA, uLabB, clamp(t, 0.0, 1.0)));
}

float letter(float along, float up, float read, float rid, float pitch, out float tone) {
  tone = 0.0;
  float k = floor(along);
  float fx = along - k;
  if (read < 0.0) {
    fx = 1.0 - fx;
    k = -k - 1.0;
    up = 1.0 - up;
  }
  vec2 cell = vec2((fx - 0.5) * uAspect / 0.69 + 0.5, (up - 0.5) / 1.15 + 0.5);
  if (cell.x <= 0.0 || cell.x >= 1.0 || cell.y <= 0.0 || cell.y >= 1.0) return 0.0;
  float n = rnd(rid + 31.0, k);
  float tick = floor(uTime * uShuffle + n * 9.0);
  float index = floor(rnd(rid + 61.0, k + tick * 131.0) * uGrid.z);
  if (uTextLength > 0.5 && rnd(rid + 53.0, k + tick * 17.0) >= uScramble) {
    float at = mod(k + floor(rnd(rid, 12.0) * 64.0), uTextLength + 3.0);
    if (at >= uTextLength) return 0.0;
    index = floor(texelFetch(uText, ivec2(int(at), 0), 0).r * 255.0 + 0.5);
    if (index > 254.5) return 0.0;
  }
  tone = n * n;
  vec2 slot = vec2(mod(index, uGrid.x), floor(index / uGrid.x));
  vec2 uv = vec2((slot.x + cell.x) / uGrid.x, 1.0 - (slot.y + 1.0 - cell.y) / uGrid.y);
  float lod = max(log2(uGrid.w / (1.15 * pitch)) - 0.35, 0.0);
  return 0.9 * textureLod(uAtlas, uv, lod).r + 0.7 * textureLod(uAtlas, uv, lod + 2.3).r;
}

float glint(vec4 a, vec4 b, float lt, float wide, float way) {
  float sum = uPulse * (a.z * exp(-pow((lt - a.x) / (a.y * wide), 2.0)) + b.z * exp(-pow((lt - b.x) / (b.y * wide), 2.0)));
  if (b.w * way > 0.0) sum += abs(b.w) * exp(-pow((lt - a.w) / (0.26 * wide), 2.0));
  return sum;
}

void main() {
  vec2 p = gl_FragCoord.xy - uOrigin;
  vec2 q = vec2(dot(p, uAxis), dot(p, vec2(-uAxis.y, uAxis.x)));
  float Ts = q.x / uLength;
  float T = uFunnel > 0.5 ? abs(Ts) : Ts;
  float inbound = uFunnel > 0.5 && Ts < 0.0 ? 1.0 : 0.0;
  float way = inbound > 0.5 ? -1.0 : 1.0;
  float d0 = abs(q.y);
  float sideways = q.y >= 0.0 ? 1.0 : -1.0;
  float boost = 0.0;
  for (int i = 0; i < ${BURSTS}; i++) {
    float gap = Ts - uBursts[i].x;
    boost += uBursts[i].y * (gap > 0.0 ? exp(-pow(gap / 0.035, 2.0)) : exp(gap / uBursts[i].z));
  }
  vec3 light = vec3(0.0);
  float ink = 0.0;
  if (T > 0.012) {
    float kappa = sideways > 0.0 ? uKappa.x : uKappa.y;
    float Y = d0 / uLength;
    float z = Y;
    if (kappa > 1e-4) {
      float A = Y / (2.0 * kappa);
      float D = sqrt(A * A + 1.0 / (27.0 * kappa * kappa * kappa));
      float c1 = pow(A + D, 1.0 / 3.0);
      float c2 = pow(max(D - A, 0.0), 1.0 / 3.0);
      z = 2.0 * A / (c1 * c1 + c1 * c2 + c2 * c2);
    }
    float w = z / T;
    float m = 1.0 + 3.0 * kappa * z * z;
    float slope = w * m;
    float c = inversesqrt(1.0 + slope * slope);
    float J = uLength * T * m * c;
    float lt = log(T);
    float emerge = smoothstep(0.03, 0.26, T);
    float inside = 1.0 - smoothstep(0.75, 1.5, w / (sideways > 0.0 ? uWide.x : uWide.y));
    light += ramp(0.45 + 0.3 * T) * (uSheen * 0.05 * T * T * inside * (0.7 + 0.3 * sin(w / (sideways > 0.0 ? uWide.x : uWide.y) * 9.0 + 1.3)));
    for (int i = 0; i < ${MAX_LINES}; i++) {
      if (i >= uLineCount) break;
      vec4 A = uLineA[i];
      if (A.x * sideways <= 0.0) continue;
      vec4 B = uLineB[i];
      float dw = w - abs(A.x);
      float d = dw * J;
      if (abs(d) > 46.0 * uPixel && (dw > B.x || -dw > B.z)) continue;
      vec4 C = uLineC[i];
      float g = glint(uGlintA[i], uGlintB[i], lt, 1.0, way);
      float far = smoothstep(0.1, 0.75, T);
      float tone = A.w * far + C.x * T;
      float rise = smoothstep(0.03, 0.26 + 0.3 * (1.0 - A.y), T);
      float sig = uPixel * max(0.62, A.z * uThick * (0.45 + 0.6 * T) * (1.0 + 0.45 * min(g, 1.7)));
      float core = exp(-d * d / (sig * sig));
      float halo = exp(-d * d / (sig * sig * 36.0));
      float flick = 0.74 + 0.26 * sin(lt * 5.0 + C.z - uTime * 0.45);
      float amp = A.y * rise * ((0.2 + 0.8 * T) * flick + 1.7 * g);
      vec3 col = ramp(tone);
      vec3 lit = ramp(mix(tone, C.w, clamp(g, 0.0, 1.0) * far));
      light += mix(lit, vec3(1.0), uWhite * clamp(g * 0.55 - 0.25, 0.0, 0.6) * core * core) * (amp * (1.15 * core + 0.16 * halo));
      float bloomy = uUnit * 26.0 * (0.35 + 0.65 * T) * A.z;
      light += lit * (A.y * rise * g * (0.34 * exp(-d * d / (bloomy * bloomy)) + 0.3 * exp(-abs(d) / (0.55 * bloomy))));
      ink += A.y * rise * core * (0.4 + g);
      float sheet = emerge * (0.3 + 0.7 * T) * (0.55 + 0.9 * g) * uSheen;
      if (dw > 0.0 && dw < B.x) {
        float s = 1.0 - dw / B.x;
        light += ramp(C.y * far + C.x * T) * (B.y * s * s * (0.6 + 0.4 * s) * sheet);
      }
      if (dw < 0.0 && -dw < B.z) {
        float s = 1.0 + dw / B.z;
        light += col * (B.w * s * s * (0.6 + 0.4 * s) * sheet);
      }
    }
    for (int b = 0; b < ${MAX_BANDS}; b++) {
      if (b >= uBandCount) break;
      vec4 Ba = uBandA[b];
      if (Ba.x * sideways <= 0.0) continue;
      float w0 = abs(Ba.x);
      if (w < w0 || w >= Ba.y) continue;
      float dW = (Ba.y - w0) / Ba.z;
      float pitch = dW * J;
      float show = smoothstep(3.6 * uPixel, 7.5 * uPixel, pitch) * emerge * smoothstep(2.5 * uRow, 3.4 * uRow, d0);
      if (show <= 0.0) break;
      float rf = (w - w0) / dW;
      float r = min(floor(rf), Ba.z - 1.0);
      float fy = rf - r;
      float wc = w0 + (r + 0.5) * dW;
      float Tf = max(T + (w - wc) * J * slope * c / uLength, 1e-3);
      float mm = 3.0 * kappa * wc * wc;
      float sigma = ((1.0 + wc * wc) * log(Tf) - 0.5 * log(1.0 + mm * Tf * Tf) + 0.5 * wc * wc * mm * Tf * Tf) / (uAspect * dW);
      float rid = Ba.w + r;
      float pace = max(1.0 + uVariance * (rnd(rid, 11.0) * 2.0 - 1.0), 0.2);
      float along = sigma + (inbound > 0.5 ? 1.0 : -1.0) * uFlow * pace + floor(rnd(rid, 12.0) * 173.0);
      float tone;
      float cover = letter(along, sideways > 0.0 ? fy : 1.0 - fy, uFlip * (inbound > 0.5 ? -1.0 : 1.0), rid, pitch, tone);
      if (cover > 0.0) {
        vec4 Bb = uBandB[b];
        int li = int(Bb.w + 0.5);
        float g = glint(uGlintA[li], uGlintB[li], lt, 1.5, way);
        float lit = Bb.x * show * (0.3 + 0.7 * tone) * (0.16 + 0.3 * T + 0.8 * min(g, 1.2)) * (1.0 - smoothstep(Bb.y, Bb.y + 0.4, T));
        vec3 col = mix(ramp(0.05 + (0.5 + 0.4 * min(g, 1.0)) * smoothstep(0.1, 0.75, T) * Bb.z), vec3(1.0), uWhite * 0.16 * tone * tone * min(1.0, g));
        light += col * (uGlyphs * cover * lit);
        ink += uGlyphs * cover * lit * 1.3;
      }
      break;
    }
  }
  float source = uFunnel > 0.5 ? exp(-pow(T / 0.24, 2.0)) : 1.0 - smoothstep(-0.02, 0.34, Ts);
  float flare = uFlare * pow(smoothstep(0.42, 0.92, Ts), 1.15);
  float thin = uPixel * max(0.8, 1.2 * uUnit / uPixel);
  float wide = thin + uUnit * (5.0 * source * source + 9.0 * flare + 3.2 * boost);
  float core = exp(-pow(d0 / wide, 2.0));
  float heat = clamp(0.5 * source + 2.0 * flare + boost, 0.0, 1.0);
  light += mix(uHot, vec3(1.0), heat * uWhite) * (uBeam * core * (1.4 + 2.2 * source + 2.6 * flare + 3.0 * boost));
  ink += uBeam * exp(-pow(d0 / thin, 2.0)) * 0.7;
  vec3 cool = ramp(0.0);
  float tight = exp(-d0 / (uUnit * 5.0));
  light += cool * (uBeam * tight * (0.12 + 0.6 * boost));
  float aura = source * exp(-pow(d0 / (uUnit * 50.0), 2.0));
  light += mix(cool, uAzure, smoothstep(0.3, 0.95, aura)) * (uBeam * aura * 1.05);
  light += cool * (uBeam * exp(-d0 / (uUnit * 95.0)) * 0.2 * source);
  float fi = (flare + 0.6 * boost) * exp(-pow(d0 / (uUnit * (24.0 + 38.0 * min(flare, 1.4))), 3.0));
  vec3 rim = mix(uWarm, ramp(1.0), sideways < 0.0 ? 0.55 : 0.0);
  vec3 fc = mix(mix(ramp(1.0), rim, 0.35), rim, smoothstep(0.04, 0.4, fi));
  fc = mix(fc, uCream, smoothstep(0.58, 0.96, fi));
  light += fc * (uBeam * fi * (0.85 + 0.3 * fi));
  float off = d0 / uRow - 0.3;
  if (off > 0.0 && off < 3.0) {
    float r = floor(off);
    float near = uFunnel > 0.5 ? source : (1.0 - smoothstep(0.06, 0.36, Ts)) * smoothstep(uBack - 0.01, uBack + 0.09, Ts);
    float env = max(max(near, smoothstep(0.42, 0.75, Ts) * min(uFlare, 1.5)), 0.035 + boost);
    float rid = 900.0 + r + (sideways > 0.0 ? 0.0 : 7.0);
    float pace = max(1.0 + uVariance * (rnd(rid, 11.0) * 2.0 - 1.0), 0.2);
    float along = q.x / (uAspect * uRow) - uFlow * pace + floor(rnd(rid, 12.0) * 173.0);
    float tone;
    float cover = letter(along, sideways > 0.0 ? off - r : 1.0 - (off - r), uFlip, rid, uRow, tone);
    if (cover > 0.0) {
      float lit = env * (r < 0.5 ? 0.8 : (r < 1.5 ? 0.55 : 0.34 * clamp(fi * 3.0, 0.0, 1.0))) * (0.3 + 0.7 * tone);
      vec3 col = mix(mix(mix(uAzure, uHot, 0.45), mix(fc, vec3(1.0), 0.35 * uWhite), clamp(fi * 2.2, 0.0, 1.0)), vec3(1.0), uWhite * 0.2 * tone * tone);
      light += col * (uGlyphs * uBeam * cover * lit);
      ink += uGlyphs * uBeam * cover * lit * 1.3;
    }
  }
  if (uIntro < 1.0) {
    float eased = 1.0 - pow(1.0 - uIntro, 3.0);
    float shown = smoothstep(0.0, 0.5, eased * 1.55 - (Ts - uBack) / (1.0 - uBack)) * smoothstep(0.0, 0.25, uIntro);
    light *= shown;
    ink *= shown;
  }
  vec2 edge = min(gl_FragCoord.xy, uResolution - gl_FragCoord.xy) / (0.5 * min(uResolution.x, uResolution.y));
  float keep = mix(1.0, smoothstep(0.0, 0.6, edge.x) * smoothstep(0.0, 0.6, edge.y), uFade);
  fragColor = vec4(light * keep, ink * keep);
}
`;

const downFragment = `
precision highp float;

uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uFirst;
uniform float uThreshold;

in vec2 vUv;
out vec4 fragColor;

void main() {
  vec4 a = texture(uSource, vUv + uTexel * vec2(-1.0, -1.0));
  vec4 b = texture(uSource, vUv + uTexel * vec2(1.0, -1.0));
  vec4 c = texture(uSource, vUv + uTexel * vec2(-1.0, 1.0));
  vec4 d = texture(uSource, vUv + uTexel * vec2(1.0, 1.0));
  vec4 color = (a + b + c + d) * 0.125 + texture(uSource, vUv) * 0.5;
  if (uFirst > 0.5) {
    float peak = max(color.r, max(color.g, color.b));
    float knee = uThreshold * 0.6 + 1e-4;
    float soft = clamp(peak - uThreshold + knee, 0.0, 2.0 * knee);
    color.rgb *= max(soft * soft / (4.0 * knee), peak - uThreshold) / max(peak, 1e-4);
  }
  fragColor = color;
}
`;

const upFragment = `
precision highp float;

uniform sampler2D uSource;
uniform sampler2D uBase;
uniform vec2 uTexel;
uniform float uKeep;

in vec2 vUv;
out vec4 fragColor;

void main() {
  vec4 sum = texture(uSource, vUv) * 4.0;
  sum += texture(uSource, vUv + uTexel * vec2(-1.0, 0.0)) * 2.0;
  sum += texture(uSource, vUv + uTexel * vec2(1.0, 0.0)) * 2.0;
  sum += texture(uSource, vUv + uTexel * vec2(0.0, -1.0)) * 2.0;
  sum += texture(uSource, vUv + uTexel * vec2(0.0, 1.0)) * 2.0;
  sum += texture(uSource, vUv + uTexel * vec2(-1.0, -1.0));
  sum += texture(uSource, vUv + uTexel * vec2(1.0, -1.0));
  sum += texture(uSource, vUv + uTexel * vec2(-1.0, 1.0));
  sum += texture(uSource, vUv + uTexel * vec2(1.0, 1.0));
  fragColor = texture(uBase, vUv) + sum * (uKeep / 16.0);
}
`;

const compositeFragment = `
precision highp float;

uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec3 uBackdrop;
uniform float uGlow;
uniform float uExposure;
uniform float uInk;
uniform float uGrain;
uniform float uFilm;
uniform float uSeed;

in vec2 vUv;
out vec4 fragColor;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 encode(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void main() {
  vec4 scene = texture(uScene, vUv);
  vec3 light = max(scene.rgb + texture(uBloom, vUv).rgb * uGlow, 0.0) * uExposure;
  float peak = max(light.r, max(light.g, light.b));
  vec3 color;
  float body;
  if (uInk < 0.5) {
    float knee = 0.72;
    float mapped = peak <= knee ? peak : knee + (1.0 - knee) * (1.0 - exp(-(peak - knee) / (1.0 - knee)));
    vec3 seen = peak > 1e-5 ? light * (mapped / peak) : vec3(0.0);
    seen = mix(seen, vec3(mapped), smoothstep(1.0, 3.4, peak) * 0.94);
    color = uBackdrop + (1.0 - uBackdrop) * seen;
    body = mapped;
  } else {
    vec3 hue = peak > 1e-5 ? light / peak : vec3(1.0);
    float wash = 1.0 - exp(-peak * 1.7);
    float mark = clamp(scene.a * uExposure * 1.4, 0.0, 1.0);
    vec3 paper = uBackdrop * mix(vec3(1.0), pow(hue, vec3(1.15)), 0.78 * wash);
    float vivid = 1.0 - min(hue.r, min(hue.g, hue.b));
    vec3 pigment = uBackdrop * pow(hue, vec3(1.9)) * (mix(0.52, 0.3, mark) * mix(0.42, 1.0, vivid));
    color = mix(paper, pigment, mark * mark * (3.0 - 2.0 * mark));
    body = max(wash, mark);
  }
  vec3 shown = encode(color);
  if (uGrain > 0.0) {
    float speck = hash(gl_FragCoord.xy + uFilm * vec2(17.0, 59.0)) + hash(gl_FragCoord.xy * 1.31 + uFilm * 7.0) - 1.0;
    shown += speck * uGrain * 0.2 * (0.25 + body) * smoothstep(0.0, 0.06, body);
  }
  fragColor = vec4(shown + (hash(gl_FragCoord.xy + uSeed * 311.0) - 0.5) / 255.0, 1.0);
}
`;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const finite = (value: number, fallback: number) => (Number.isFinite(value) ? value : fallback);

const smooth = (from: number, to: number, value: number) => {
  const t = clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

const toLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4));

const toLab = (color: Rgb): Rgb => {
  const l = Math.cbrt(0.4122214708 * color[0] + 0.5363325363 * color[1] + 0.0514459929 * color[2]);
  const m = Math.cbrt(0.2119034982 * color[0] + 0.6806995451 * color[1] + 0.1073969566 * color[2]);
  const s = Math.cbrt(0.0883024619 * color[0] + 0.2817188376 * color[1] + 0.6299787005 * color[2]);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

const fromLab = (color: Rgb): Rgb => {
  const l = Math.pow(color[0] + 0.3963377774 * color[1] + 0.2158037573 * color[2], 3);
  const m = Math.pow(color[0] - 0.1055613458 * color[1] - 0.0638541728 * color[2], 3);
  const s = Math.pow(color[0] - 0.0894841775 * color[1] - 1.291485548 * color[2], 3);
  return [
    Math.max(0, 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    Math.max(0, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    Math.max(0, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
};

const shade = (lightness: number, chroma: number, hue: number): Rgb =>
  fromLab([lightness, chroma * Math.cos(hue), chroma * Math.sin(hue)]);

const glyphsOf = (value: string) =>
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value), (item) => item.segment)
    : Array.from(value);

const mulberry = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const arrange = (streams: number, lines: number, seed: number): Strand[] => {
  const picked = MAINS.slice(0, streams).concat(ACCENTS.slice(0, Math.min(ACCENTS.length, Math.round(lines * ACCENTS.length))));
  if (!seed) return picked.slice(0, MAX_LINES);
  const random = mulberry(seed * 7919 + 4421);
  return picked.slice(0, MAX_LINES).map((item) => {
    const shift = (random() - 0.5) * 0.09;
    return {
      ...item,
      at: Math.max(0.12, item.at + shift),
      level: item.level * (0.8 + 0.4 * random()),
      tone: clamp(item.tone + (random() - 0.5) * 0.4, 0, 1),
      band: item.band ? ([item.band[0] + shift, item.band[1] + shift] as [number, number]) : null,
      glints: item.glints.map((glint) => ({ ...glint, at: 0.2 + 0.9 * random(), pace: glint.pace * (0.8 + 0.4 * random()) })),
    };
  });
};

const isControl = (target: EventTarget | null) => {
  const element = target as Element | null;
  return (
    !!element &&
    typeof element.closest === "function" &&
    !!element.closest("a,button,input,textarea,select,label,summary,[role=button],[contenteditable=true]")
  );
};

const subscribeToMotion = (notify: () => void) => {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
};

const readMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const createStream = (root: HTMLDivElement, settingsRef: { current: Settings }): Controller | null => {
  const doc = root.ownerDocument;
  const view = doc.defaultView ?? window;
  const canvas = doc.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none";
  root.prepend(canvas);

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: false, antialias: false, powerPreference: "high-performance" });
  } catch {
    canvas.remove();
    return null;
  }
  if (!renderer.capabilities.isWebGL2) {
    renderer.dispose();
    canvas.remove();
    return null;
  }
  renderer.autoClear = false;
  const floats = renderer.extensions.has("EXT_color_buffer_float") || renderer.extensions.has("EXT_color_buffer_half_float");
  const texelType = floats ? THREE.HalfFloatType : THREE.UnsignedByteType;

  const probe = doc.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const colorCache = new Map<string, [number, number, number, number]>();

  const readColor = (value: string): [number, number, number, number] | null => {
    const cached = colorCache.get(value);
    if (cached) return cached;
    if (!probe || !value) return null;
    probe.fillStyle = "#010203";
    probe.fillStyle = value;
    if (String(probe.fillStyle) === "#010203" && value.trim().toLowerCase() !== "#010203") return null;
    probe.clearRect(0, 0, 1, 1);
    probe.fillRect(0, 0, 1, 1);
    const pixel = probe.getImageData(0, 0, 1, 1).data;
    const parsed: [number, number, number, number] = [pixel[0] / 255, pixel[1] / 255, pixel[2] / 255, pixel[3] / 255];
    if (colorCache.size > 32) colorCache.clear();
    colorCache.set(value, parsed);
    return parsed;
  };

  const readBackdrop = (): Rgb => {
    const own = readColor(settingsRef.current.backgroundColor);
    if (own && own[3] > 0.5) return [own[0], own[1], own[2]];
    let node: HTMLElement | null = root.parentElement;
    while (node) {
      const found = readColor(view.getComputedStyle(node).backgroundColor);
      if (found && found[3] > 0.5) return [found[0], found[1], found[2]];
      node = node.parentElement;
    }
    return [0.039, 0.039, 0.039];
  };

  const sheet = doc.createElement("canvas");
  const pen = sheet.getContext("2d");
  let atlas: THREE.CanvasTexture | null = null;
  let atlasKey = "";
  const blankText = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
  blankText.needsUpdate = true;
  let message: THREE.DataTexture = blankText;
  let strands: Strand[] = [];
  let strandKey = "";

  const vectors = (count: number) => Array.from({ length: count }, () => new THREE.Vector4());
  const uniforms = {
    uResolution: { value: new THREE.Vector2(1, 1) },
    uOrigin: { value: new THREE.Vector2() },
    uAxis: { value: new THREE.Vector2(1, 0) },
    uLength: { value: 1 },
    uBack: { value: -0.1 },
    uPixel: { value: 1 },
    uUnit: { value: 1 },
    uThick: { value: 1 },
    uFunnel: { value: 0 },
    uKappa: { value: new THREE.Vector2() },
    uWide: { value: new THREE.Vector2(1, 1) },
    uLineCount: { value: 0 },
    uLineA: { value: vectors(MAX_LINES) },
    uLineB: { value: vectors(MAX_LINES) },
    uLineC: { value: vectors(MAX_LINES) },
    uGlintA: { value: vectors(MAX_LINES) },
    uGlintB: { value: vectors(MAX_LINES) },
    uBandCount: { value: 0 },
    uBandA: { value: vectors(MAX_BANDS) },
    uBandB: { value: vectors(MAX_BANDS) },
    uRow: { value: 12 },
    uAspect: { value: 0.9 },
    uAtlas: { value: null as THREE.Texture | null },
    uGrid: { value: new THREE.Vector4(COLUMNS, 1, 1, CELL_HEIGHT) },
    uText: { value: blankText as THREE.Texture },
    uTextLength: { value: 0 },
    uScramble: { value: 0 },
    uShuffle: { value: 0.4 },
    uTime: { value: 0 },
    uFlow: { value: 0 },
    uVariance: { value: 0.3 },
    uGlyphs: { value: 1 },
    uPulse: { value: 1 },
    uSheen: { value: 1 },
    uBeam: { value: 1 },
    uFlare: { value: 1 },
    uFade: { value: 0 },
    uSeed: { value: 0 },
    uIntro: { value: 1 },
    uWhite: { value: 1 },
    uFlip: { value: 1 },
    uLabA: { value: new THREE.Vector3() },
    uLabB: { value: new THREE.Vector3() },
    uHot: { value: new THREE.Vector3() },
    uAzure: { value: new THREE.Vector3() },
    uWarm: { value: new THREE.Vector3() },
    uCream: { value: new THREE.Vector3() },
    uBursts: { value: Array.from({ length: BURSTS }, () => new THREE.Vector3(-9, 0, 1)) },
  };

  const pass = (fragmentShader: string, values: Record<string, THREE.IUniform>) =>
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: values,
      vertexShader: passVertex,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

  const streamMaterial = pass(streamFragment, uniforms);
  const downUniforms = {
    uSource: { value: null as THREE.Texture | null },
    uTexel: { value: new THREE.Vector2() },
    uFirst: { value: 0 },
    uThreshold: { value: 0.75 },
  };
  const downMaterial = pass(downFragment, downUniforms);
  const upUniforms = {
    uSource: { value: null as THREE.Texture | null },
    uBase: { value: null as THREE.Texture | null },
    uTexel: { value: new THREE.Vector2() },
    uKeep: { value: 0.62 },
  };
  const upMaterial = pass(upFragment, upUniforms);
  const compositeUniforms = {
    uScene: { value: null as THREE.Texture | null },
    uBloom: { value: null as THREE.Texture | null },
    uBackdrop: { value: new THREE.Vector3() },
    uGlow: { value: 1 },
    uExposure: { value: 1 },
    uInk: { value: 0 },
    uGrain: { value: 0.2 },
    uFilm: { value: 0 },
    uSeed: { value: 0 },
  };
  const compositeMaterial = pass(compositeFragment, compositeUniforms);
  const plane = new THREE.PlaneGeometry(2, 2);
  const quad = new THREE.Mesh(plane, streamMaterial);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const target = (w: number, h: number) =>
    new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
      type: texelType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });

  let sceneTarget: THREE.WebGLRenderTarget | null = null;
  let downTargets: THREE.WebGLRenderTarget[] = [];
  let upTargets: THREE.WebGLRenderTarget[] = [];

  let destroyed = false;
  let lost = false;
  let visible = true;
  let raf = 0;
  let last = 0;
  let width = 1;
  let height = 1;
  let pixelRatio = 1;
  let governor = 1;
  let warmup = 40;
  let counted = 0;
  let slow = 0;
  let spent = 0;
  let before = 0;
  let adaptive = true;
  let clock = 0;
  let flow = 0;
  let drift = 0;
  let grain = 0;
  let film = 0;
  let filmClock = 0;
  let swell = 0;
  let sinceBurst = 0;
  let intro = settingsRef.current.intro && !settingsRef.current.reduced && !settingsRef.current.paused ? 0 : 1;
  let trail: { side: number; w: number; lt: number; way: number; t: number } | null = null;
  const touchAge = new Float32Array(MAX_LINES).fill(-1);
  const touchAt = new Float32Array(MAX_LINES);
  const touchWay = new Float32Array(MAX_LINES);
  let press: { id: number; x: number; y: number; t: number } | null = null;
  const bursts: { born: number; power: number }[] = [];
  const geometry = { originX: 0, originY: 0, axisX: 1, axisY: 0, length: 1, funnel: false, kappas: [0, 0], widest: [1, 1], from: -0.2 };

  const now = () => view.performance.now() / 1000;

  const running = () => {
    const settings = settingsRef.current;
    return visible && !doc.hidden && !settings.paused && !settings.reduced;
  };

  const interactive = () => {
    const settings = settingsRef.current;
    return settings.interactive && !settings.reduced && !settings.paused && !destroyed && !lost;
  };

  const ratioFor = () =>
    Math.min(
      Math.min(view.devicePixelRatio || 1, 2) * clamp(finite(settingsRef.current.quality, 1), 0.25, 1) * governor,
      Math.sqrt(6e6 / Math.max(1, width * height)),
    );

  const release = () => {
    sceneTarget?.dispose();
    downTargets.forEach((item) => item.dispose());
    upTargets.forEach((item) => item.dispose());
    sceneTarget = null;
    downTargets = [];
    upTargets = [];
  };

  const draw = (material: THREE.ShaderMaterial, output: THREE.WebGLRenderTarget | null) => {
    quad.material = material;
    renderer.setRenderTarget(output);
    renderer.render(scene, camera);
  };

  const letters = () => {
    const settings = settingsRef.current;
    const family = settings.fontFamily || DEFAULT_FONT;
    const weight = String(settings.fontWeight || 700);
    const key = [settings.characters, settings.text, family, weight].join("\u0001");
    if (key === atlasKey && atlas) return;
    if (!pen) return;
    atlasKey = key;
    const pool = Array.from(new Set(glyphsOf(settings.characters || DEFAULT_CHARACTERS).filter((item) => item.trim()))).slice(0, 64);
    if (!pool.length) pool.push("0", "1");
    const words = settings.text ? glyphsOf(settings.text).slice(0, 255) : [];
    const all = pool.slice();
    words.forEach((item) => {
      if (item.trim() && !all.includes(item) && all.length < 128) all.push(item);
    });
    const count = Math.ceil(all.length / COLUMNS);
    sheet.width = COLUMNS * CELL_WIDTH;
    sheet.height = count * CELL_HEIGHT;
    pen.fillStyle = "#000";
    pen.fillRect(0, 0, sheet.width, sheet.height);
    pen.fillStyle = "#fff";
    pen.textAlign = "center";
    pen.textBaseline = "alphabetic";
    pen.font = `${weight} 100px ${family}`;
    const cap = pen.measureText("HX08").actualBoundingBoxAscent || 72;
    const tall = CELL_HEIGHT * 0.54;
    pen.font = `${weight} ${((tall / cap) * 100).toFixed(2)}px ${family}`;
    all.forEach((item, index) => {
      const fit = Math.min(1, (CELL_WIDTH * 0.92) / Math.max(pen.measureText(item).width, 1));
      pen.save();
      pen.translate(
        (index % COLUMNS) * CELL_WIDTH + CELL_WIDTH / 2,
        Math.floor(index / COLUMNS) * CELL_HEIGHT + (CELL_HEIGHT + tall) / 2,
      );
      pen.scale(fit, 1);
      pen.fillText(item, 0, 0);
      pen.restore();
    });
    atlas?.dispose();
    atlas = new THREE.CanvasTexture(sheet);
    atlas.generateMipmaps = true;
    atlas.minFilter = THREE.LinearMipmapLinearFilter;
    atlas.magFilter = THREE.LinearFilter;
    atlas.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    atlas.colorSpace = THREE.NoColorSpace;
    atlas.needsUpdate = true;
    uniforms.uAtlas.value = atlas;
    uniforms.uGrid.value.set(COLUMNS, count, pool.length, CELL_HEIGHT);
    if (message !== blankText) message.dispose();
    message = blankText;
    if (words.length) {
      const data = new Uint8Array(words.length);
      words.forEach((item, index) => {
        const at = item.trim() ? all.indexOf(item) : -1;
        data[index] = at < 0 ? 255 : at;
      });
      message = new THREE.DataTexture(data, words.length, 1, THREE.RedFormat, THREE.UnsignedByteType);
      message.unpackAlignment = 1;
      message.minFilter = THREE.NearestFilter;
      message.magFilter = THREE.NearestFilter;
      message.needsUpdate = true;
    }
    uniforms.uText.value = message;
    uniforms.uTextLength.value = words.length;
  };

  const render = () => {
    if (destroyed || lost || !sceneTarget || !downTargets.length) return;
    const settings = settingsRef.current;
    letters();
    if (!atlas) return;
    const w = canvas.width;
    const h = canvas.height;
    const funnel = settings.shape === "funnel";
    const upright = w / h < 0.85;
    const turn = finite(settings.angle, 0) * RAD + (upright ? Math.PI / 2 : 0);
    const ox = clamp(finite(settings.originX, 0), -2, 2);
    const oy = clamp(finite(settings.originY, 0), -2, 2);
    const originX = w / 2 + ((upright ? -oy : ox) * w) / 2;
    const originY = h / 2 - ((upright ? ox : oy) * h) / 2;
    const axisX = Math.cos(turn);
    const axisY = -Math.sin(turn);
    let fore = 1;
    let back = 0;
    let above = 1;
    let below = 1;
    for (let corner = 0; corner < 4; corner++) {
      const dx = (corner & 1 ? w : 0) - originX;
      const dy = (corner & 2 ? h : 0) - originY;
      const along = dx * axisX + dy * axisY;
      const across = dy * axisX - dx * axisY;
      fore = Math.max(fore, along);
      back = Math.max(back, -along);
      above = Math.max(above, across);
      below = Math.max(below, -across);
    }
    const length = funnel ? Math.max(fore, back) : fore;
    const row = clamp(finite(settings.size, 13), 6, 64) * clamp(Math.pow(length / pixelRatio / 1000, 0.6), 0.8, 1.6) * pixelRatio;
    const aspect = 0.9 * clamp(finite(settings.spacing, 1.2), 0.8, 3);
    const spread = clamp(finite(settings.spread, 1), 0.1, 3) * (1 + 0.012 * swell);
    const curve = clamp(finite(settings.curve, 1.1), 0, 4);
    const skew = clamp(finite(settings.skew, 0.12), -1, 1);
    const bends = [curve * (1 + skew), curve * (1 - skew)];
    const reach = [1.45 * spread * (1 + 0.35 * skew) * above, 1.45 * spread * (1 - 0.35 * skew) * below];
    const widest = [reach[0] / (length * (1 + bends[0])), reach[1] / (length * (1 + bends[1]))];
    const kappas = [bends[0] / (widest[0] * widest[0]), bends[1] / (widest[1] * widest[1])];
    const streams = Math.round(clamp(finite(settings.streams, 6), 0, MAINS.length));
    const lines = clamp(finite(settings.lines, 1), 0, 1);
    const seed = Math.round(clamp(finite(settings.seed, 0), 0, 9999));
    const key = [streams, lines.toFixed(3), seed].join("|");
    if (key !== strandKey) {
      strandKey = key;
      strands = arrange(streams, lines, seed);
      touchAge.fill(-1);
    }
    const most = Math.round(clamp(finite(settings.rows, 3), 1, 12));
    const lit = clamp(finite(settings.ignite, 1), 0, 3);
    let bands = 0;
    strands.forEach((item, index) => {
      const k = item.side > 0 ? 0 : 1;
      const at = item.at * widest[k];
      uniforms.uLineA.value[index].set(item.side * at, item.level, item.thick, item.tone);
      uniforms.uLineB.value[index].set(item.out * widest[k], item.outLevel, item.inn * widest[k], item.innLevel);
      uniforms.uLineC.value[index].set(item.drift, item.outTone, index * 2.399, item.hot);
      const age = touchAge[index];
      const level =
        age < 0 ? 0 : smooth(0, 0.16, age) * (1 - smooth(0.45, 1.7, age)) * (1 - smooth(0.2, 0.5, touchAt[index]));
      for (let n = 0; n < 2; n++) {
        const twin = n === 1 && !item.glints[1] && item.band ? item.glints[0] : null;
        const glint = item.glints[n] ?? twin;
        const slot = n === 0 ? uniforms.uGlintA.value[index] : uniforms.uGlintB.value[index];
        const extra = n === 0 ? touchAt[index] : 1.1 * lit * level * touchWay[index];
        if (!glint) {
          slot.set(0, 1, 0, extra);
          continue;
        }
        const start = (Math.log(glint.at) - GLINT_FROM) / GLINT_SPAN + (twin ? 0.5 : 0);
        const phase = (((start + drift * glint.pace) % 1) + 1) % 1;
        const where = Math.exp(GLINT_FROM + phase * GLINT_SPAN);
        const limit = item.at < 0.4 ? 0.85 : 9;
        slot.set(
          GLINT_FROM + phase * GLINT_SPAN,
          glint.span,
          glint.amp *
            (twin ? 0.9 : 1) *
            smooth(0.1, 0.4, phase) *
            (1 - smooth(0.9, 1, phase)) *
            (1 - smooth(0.6 * limit, limit, where)),
          extra,
        );
      }
      if (item.band && bands < MAX_BANDS) {
        const centre = ((item.band[0] + item.band[1]) / 2) * widest[k];
        const grow = 1 + 3 * kappas[k] * centre * centre;
        const scale = (length * grow) / Math.sqrt(1 + centre * centre * grow * grow);
        const count = Math.min(most, Math.floor(((item.band[1] - item.band[0]) * widest[k] * scale) / row + 0.15));
        if (count >= 1) {
          const half = (count * row) / (2 * scale);
          uniforms.uBandA.value[bands].set(item.side * (centre - half), centre + half, count, 40 + index * 16);
          uniforms.uBandB.value[bands].set(0.9 * item.level, item.at < 0.4 ? 0.4 : 9, item.at < 0.4 ? 0.5 : 1, index);
          bands++;
        }
      }
    });
    uniforms.uLineCount.value = strands.length;
    uniforms.uBandCount.value = bands;
    uniforms.uResolution.value.set(w, h);
    uniforms.uOrigin.value.set(originX, originY);
    uniforms.uAxis.value.set(axisX, axisY);
    uniforms.uLength.value = length;
    uniforms.uBack.value = -back / length;
    uniforms.uPixel.value = pixelRatio;
    uniforms.uUnit.value = length / 1750;
    uniforms.uThick.value = Math.pow(clamp(length / pixelRatio / 1000, 0.7, 2.2), 0.7);
    uniforms.uFunnel.value = funnel ? 1 : 0;
    uniforms.uKappa.value.set(kappas[0], kappas[1]);
    uniforms.uWide.value.set(widest[0], widest[1]);
    uniforms.uRow.value = row;
    uniforms.uAspect.value = aspect;
    uniforms.uScramble.value = clamp(finite(settings.scramble, 0.08), 0, 1);
    uniforms.uShuffle.value = clamp(finite(settings.shuffle, 0.4), 0, 30);
    uniforms.uTime.value = clock;
    uniforms.uFlow.value = flow;
    uniforms.uVariance.value = clamp(finite(settings.variance, 0.3), 0, 1);
    uniforms.uGlyphs.value = clamp(finite(settings.glyphs, 1), 0, 3);
    uniforms.uPulse.value = clamp(finite(settings.pulse, 1), 0, 3);
    uniforms.uSheen.value = clamp(finite(settings.sheen, 1), 0, 3);
    uniforms.uBeam.value = clamp(finite(settings.beam, 1), 0, 3);
    uniforms.uFade.value = clamp(finite(settings.fade, 0), 0, 1);
    uniforms.uSeed.value = seed * 7919;
    uniforms.uIntro.value = intro;
    uniforms.uFlip.value = axisX < -1e-4 ? -1 : 1;
    geometry.originX = originX;
    geometry.originY = originY;
    geometry.axisX = axisX;
    geometry.axisY = axisY;
    geometry.length = length;
    geometry.funnel = funnel;
    geometry.kappas = kappas;
    geometry.widest = widest;
    geometry.from = funnel ? -1.05 : -back / length - 0.05;
    const backdrop = readBackdrop();
    const ink = 0.2126 * backdrop[0] + 0.7152 * backdrop[1] + 0.0722 * backdrop[2] > 0.5;
    uniforms.uWhite.value = ink ? 0 : 1;
    const first = readColor(settings.colors?.[0] ?? DEFAULT_COLORS[0]) ?? [0.32, 0.15, 1, 1];
    const second = readColor(settings.colors?.[1] ?? DEFAULT_COLORS[1]) ?? [1, 0.62, 0.99, 1];
    const labA = toLab([toLinear(first[0]), toLinear(first[1]), toLinear(first[2])]);
    const labB = toLab([toLinear(second[0]), toLinear(second[1]), toLinear(second[2])]);
    uniforms.uLabA.value.set(labA[0], labA[1], labA[2]);
    uniforms.uLabB.value.set(labB[0], labB[1], labB[2]);
    const chromaA = Math.hypot(labA[1], labA[2]);
    const hueA = Math.atan2(labA[2], labA[1]);
    const toward = (target: number) => Math.atan2(Math.sin(target - hueA), Math.cos(target - hueA));
    const yellow = toward(100 * RAD);
    const cyan = toward(200 * RAD);
    const lighter = (Math.abs(yellow) < Math.abs(cyan) ? yellow : cyan) * Math.min(1, chromaA / 0.1);
    const hot = shade(labA[0] + (1 - labA[0]) * 0.62, chromaA * 0.55, hueA + clamp(lighter, -0.5, 0.5));
    uniforms.uHot.value.set(hot[0], hot[1], hot[2]);
    const azure = shade(Math.min(0.78, labA[0] + 0.2), chromaA * 0.62, hueA + clamp(lighter, -0.36, 0.36));
    uniforms.uAzure.value.set(azure[0], azure[1], azure[2]);
    const hueB = Math.atan2(labB[2], labB[1]);
    const turned = (((hueB + 75 * RAD) % TAU) + TAU) % TAU;
    const hueWarm = turned > 100 * RAD && turned < 200 * RAD ? hueB - 50 * RAD : hueB + 75 * RAD;
    const chromaB = Math.hypot(labB[1], labB[2]);
    const vivid = smooth(0.015, 0.07, Math.max(chromaA, chromaB));
    const warm = shade(0.7, Math.max(chromaB * 0.9, 0.18) * vivid, hueWarm);
    const cream = shade(0.95, 0.065 * vivid, hueWarm + clamp(Math.atan2(Math.sin(90 * RAD - hueWarm), Math.cos(90 * RAD - hueWarm)), -52 * RAD, 52 * RAD));
    uniforms.uWarm.value.set(warm[0], warm[1], warm[2]);
    uniforms.uCream.value.set(cream[0], cream[1], cream[2]);
    const strength = clamp(finite(settings.burst, 1), 0, 4);
    let arrived = 0;
    for (let i = 0; i < BURSTS; i++) {
      const item = bursts[i];
      const front = item ? geometry.from + (clock - item.born) * 0.5 : -9;
      const power = item ? item.power * strength * smooth(geometry.from, geometry.from + 0.25, front) * (1 - smooth(0.9, 1.25, front)) : 0;
      uniforms.uBursts.value[i].set(front, power, 0.14 + 0.08 * Math.max(front - geometry.from, 0));
      if (item) arrived += item.power * strength * Math.exp(-Math.pow((front - 1.02) / 0.3, 2));
    }
    uniforms.uFlare.value = clamp(finite(settings.flare, 1), 0, 3) * (1 + 0.04 * swell + 0.2 * Math.min(arrived, 2));
    draw(streamMaterial, sceneTarget);
    let source = sceneTarget;
    downTargets.forEach((item, index) => {
      downUniforms.uSource.value = source.texture;
      downUniforms.uTexel.value.set(1 / source.width, 1 / source.height);
      downUniforms.uFirst.value = index === 0 ? 1 : 0;
      draw(downMaterial, item);
      source = item;
    });
    let accumulated = downTargets[downTargets.length - 1];
    for (let k = downTargets.length - 2; k >= 0; k--) {
      upUniforms.uSource.value = accumulated.texture;
      upUniforms.uBase.value = downTargets[k].texture;
      upUniforms.uTexel.value.set(1 / accumulated.width, 1 / accumulated.height);
      draw(upMaterial, upTargets[k]);
      accumulated = upTargets[k];
    }
    compositeUniforms.uScene.value = sceneTarget.texture;
    compositeUniforms.uBloom.value = accumulated.texture;
    compositeUniforms.uBackdrop.value.set(toLinear(backdrop[0]), toLinear(backdrop[1]), toLinear(backdrop[2]));
    compositeUniforms.uGlow.value = clamp(finite(settings.glow, 1), 0, 4) * (ink ? 0.1 : 0.4);
    compositeUniforms.uExposure.value = clamp(finite(settings.intensity, 1), 0, 4);
    compositeUniforms.uInk.value = ink ? 1 : 0;
    compositeUniforms.uGrain.value = clamp(finite(settings.grain, 0.2), 0, 1);
    compositeUniforms.uFilm.value = film;
    compositeUniforms.uSeed.value = grain;
    draw(compositeMaterial, null);
  };

  const fire = (power: number) => {
    if (power <= 0) return;
    if (bursts.length >= BURSTS) bursts.shift();
    bursts.push({ born: clock, power });
    sinceBurst = 0;
  };

  const advance = (dt: number) => {
    const settings = settingsRef.current;
    clock += dt;
    grain = (grain + 0.618034) % 1;
    filmClock += dt;
    if (filmClock >= 1 / 24) {
      filmClock = 0;
      film = (film + 1) % 97;
    }
    flow += dt * finite(settings.speed, 3);
    drift += dt * 0.055 * finite(settings.pulseSpeed, 1);
    for (let k = 0; k < MAX_LINES; k++) {
      if (touchAge[k] < 0) continue;
      touchAge[k] += dt;
      touchAt[k] += dt * 0.5;
      if (touchAge[k] > 1.7 || touchAt[k] > 0.5) touchAge[k] = -1;
    }
    swell = Math.sin(clock * 0.31) + 0.5 * Math.sin(clock * 0.53 + 1.7);
    if (intro < 1) intro = Math.min(1, intro + dt / INTRO_SECONDS);
    while (bursts.length && geometry.from + (clock - bursts[0].born) * 0.5 > 1.7) bursts.shift();
    const every = finite(settings.burstEvery, 6);
    sinceBurst += dt;
    if (every > 0 && sinceBurst >= every) fire(1);
  };

  function tick(time: number) {
    raf = 0;
    if (destroyed || lost) return;
    const pause = last ? Math.max(0, (time - last) / 1000) : 0;
    const dt = last ? Math.min(0.05, pause) : 1 / 60;
    last = time;
    advance(dt);
    let rescale = false;
    if (warmup > 0) {
      warmup--;
    } else if (pause > 0 && adaptive) {
      counted++;
      spent += pause;
      if (pause > 0.024) slow++;
    }
    if (counted >= 60) {
      const average = spent / counted;
      const heavy = slow > 36;
      counted = 0;
      slow = 0;
      spent = 0;
      if (before > 0 && average > before * 0.9) {
        governor = Math.min(1, governor / 0.8);
        adaptive = false;
        rescale = true;
      } else if (heavy && governor > 0.5) {
        before = average;
        governor = Math.max(0.5, governor * 0.8);
        rescale = true;
      } else {
        before = 0;
      }
    }
    if (rescale) resize();
    else render();
    if (running() && !raf) raf = view.requestAnimationFrame(tick);
  }

  function wake() {
    if (destroyed || lost || raf || !running()) return;
    last = 0;
    raf = view.requestAnimationFrame(tick);
  }

  const resize = () => {
    if (destroyed) return;
    const rect = root.getBoundingClientRect();
    width = Math.max(1, root.clientWidth || rect.width);
    height = Math.max(1, root.clientHeight || rect.height);
    pixelRatio = ratioFor();
    warmup = 24;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    const w = canvas.width;
    const h = canvas.height;
    release();
    sceneTarget = target(w, h);
    const levels = pixelRatio > 1.5 ? 6 : 5;
    for (let k = 1; k <= levels; k++) {
      downTargets.push(target(w >> k, h >> k));
      upTargets.push(target(w >> k, h >> k));
    }
    render();
    wake();
  };

  const local = (clientX: number, clientY: number) => {
    const rect = root.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: (clientX - rect.left) * (width / rect.width),
      y: (clientY - rect.top) * (height / rect.height),
    };
  };

  const locate = (clientX: number, clientY: number) => {
    const spot = local(clientX, clientY);
    if (!spot) return null;
    const px = spot.x * pixelRatio - geometry.originX;
    const py = (height - spot.y) * pixelRatio - geometry.originY;
    const along = (px * geometry.axisX + py * geometry.axisY) / geometry.length;
    const across = (py * geometry.axisX - px * geometry.axisY) / geometry.length;
    const reach = geometry.funnel ? Math.abs(along) : along;
    if (reach < 0.1) return null;
    const side = across >= 0 ? 0 : 1;
    const kappa = geometry.kappas[side];
    const offset = Math.abs(across);
    let z = offset;
    if (kappa > 1e-4) {
      const a = offset / (2 * kappa);
      const d = Math.sqrt(a * a + 1 / (27 * kappa * kappa * kappa));
      const c1 = Math.cbrt(a + d);
      const c2 = Math.cbrt(Math.max(d - a, 0));
      z = (2 * a) / (c1 * c1 + c1 * c2 + c2 * c2);
    }
    return { side, w: z / reach, lt: Math.log(reach), way: along < 0 ? -1 : 1, t: now() };
  };

  const light = (line: number, lt: number, way: number) => {
    if (touchAge[line] < 0) {
      touchAge[line] = 0;
      touchAt[line] = lt;
      touchWay[line] = way;
    } else if (touchWay[line] === way && touchAge[line] > 0.45) {
      touchAge[line] = 0.45;
    }
  };

  const sweep = (side: number, from: number, to: number, lt: number, way: number) => {
    const low = Math.min(from, to);
    const high = Math.max(from, to);
    strands.forEach((item, index) => {
      if ((item.side > 0 ? 0 : 1) !== side) return;
      const at = item.at * geometry.widest[side];
      if (at > low && at <= high) light(index, lt, way);
    });
  };

  const brush = (clientX: number, clientY: number) => {
    const active = interactive() && finite(settingsRef.current.ignite, 1) > 0;
    const here = active ? locate(clientX, clientY) : null;
    const from = trail;
    trail = here;
    if (!here || !from || here.way !== from.way || here.t - from.t > 0.25) return;
    if (here.side === from.side) {
      sweep(here.side, from.w, here.w, here.lt, here.way);
    } else {
      sweep(from.side, 0, from.w, here.lt, here.way);
      sweep(here.side, 0, here.w, here.lt, here.way);
    }
    wake();
  };

  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    brush(event.clientX, event.clientY);
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === "touch" || event.button !== 0 || isControl(event.target) || !interactive()) return;
    fire(1);
    wake();
  };

  const onPointerLeave = (event: PointerEvent) => {
    if (event.pointerType !== "touch") trail = null;
  };

  const onTouchStart = (event: TouchEvent) => {
    const touch = event.changedTouches[0];
    if (!touch) return;
    press = { id: touch.identifier, x: touch.clientX, y: touch.clientY, t: now() };
    trail = null;
    brush(touch.clientX, touch.clientY);
  };

  const onTouchMove = (event: TouchEvent) => {
    const touch = Array.from(event.touches).find((item) => !press || item.identifier === press.id) ?? event.touches[0];
    if (touch) brush(touch.clientX, touch.clientY);
  };

  const onTouchEnd = (event: TouchEvent) => {
    const tap = press;
    press = null;
    trail = null;
    if (!tap || isControl(event.target) || !interactive()) return;
    const touch = Array.from(event.changedTouches).find((item) => item.identifier === tap.id);
    if (!touch) return;
    if (Math.hypot(touch.clientX - tap.x, touch.clientY - tap.y) > 10 || now() - tap.t > 0.5) return;
    fire(1);
    wake();
  };

  const onTouchCancel = () => {
    press = null;
    trail = null;
  };

  const onVisibility = () => {
    last = 0;
    if (!doc.hidden) wake();
  };

  const onLost = (event: Event) => {
    event.preventDefault();
    lost = true;
    view.cancelAnimationFrame(raf);
    raf = 0;
  };

  const onRestored = () => {
    lost = false;
    sceneTarget = null;
    downTargets = [];
    upTargets = [];
    atlasKey = "";
    resize();
  };

  const onTheme = () => {
    if (destroyed || lost) return;
    if (!raf) render();
  };

  const onFonts = () => {
    if (destroyed || lost) return;
    atlasKey = "";
    if (!raf) render();
  };

  root.addEventListener("pointermove", onPointerMove);
  root.addEventListener("pointerdown", onPointerDown);
  root.addEventListener("pointerleave", onPointerLeave);
  root.addEventListener("touchstart", onTouchStart, { passive: true });
  root.addEventListener("touchmove", onTouchMove, { passive: true });
  root.addEventListener("touchend", onTouchEnd, { passive: true });
  root.addEventListener("touchcancel", onTouchCancel, { passive: true });
  doc.addEventListener("visibilitychange", onVisibility);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  doc.fonts?.addEventListener?.("loadingdone", onFonts);
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(root);
  const intersection = new IntersectionObserver(
    (entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      last = 0;
      if (visible) wake();
    },
    { rootMargin: "80px" },
  );
  intersection.observe(root);
  const themes = new MutationObserver(onTheme);
  themes.observe(doc.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  resize();

  return {
    sync: () => {
      if (destroyed || lost) return;
      if (Math.abs(ratioFor() - pixelRatio) > 1e-3) {
        resize();
        return;
      }
      if (!raf) render();
      wake();
    },
    burst: (strength = 1) => {
      if (destroyed || lost) return;
      fire(clamp(finite(strength, 1), 0, 4));
      if (!raf) render();
      wake();
    },
    destroy: () => {
      destroyed = true;
      view.cancelAnimationFrame(raf);
      raf = 0;
      root.removeEventListener("pointermove", onPointerMove);
      root.removeEventListener("pointerdown", onPointerDown);
      root.removeEventListener("pointerleave", onPointerLeave);
      root.removeEventListener("touchstart", onTouchStart);
      root.removeEventListener("touchmove", onTouchMove);
      root.removeEventListener("touchend", onTouchEnd);
      root.removeEventListener("touchcancel", onTouchCancel);
      doc.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      doc.fonts?.removeEventListener?.("loadingdone", onFonts);
      resizeObserver.disconnect();
      intersection.disconnect();
      themes.disconnect();
      release();
      atlas?.dispose();
      if (message !== blankText) message.dispose();
      blankText.dispose();
      plane.dispose();
      [streamMaterial, downMaterial, upMaterial, compositeMaterial].forEach((item) => item.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
};

const AsciiStream = forwardRef<AsciiStreamHandle, AsciiStreamProps>(function AsciiStream(
  {
    colors = DEFAULT_COLORS,
    backgroundColor = "#0a0a0a",
    shape = "funnel",
    characters = DEFAULT_CHARACTERS,
    text = "",
    scramble = 0.08,
    shuffle = 0.4,
    fontFamily = "",
    fontWeight = 700,
    size = 13,
    spacing = 1.2,
    angle = 0,
    originX = 0,
    originY = 0,
    spread = 1,
    curve = 1.1,
    skew = 0.12,
    streams = 6,
    rows = 3,
    lines = 1,
    speed = 3,
    variance = 0.3,
    glyphs = 1,
    pulse = 1,
    pulseSpeed = 1,
    sheen = 1,
    beam = 1,
    flare = 1,
    glow = 1,
    grain = 0.2,
    intensity = 1,
    fade = 0,
    burstEvery = 6,
    intro = true,
    interactive = true,
    ignite = 1,
    burst = 1,
    seed = 0,
    paused = false,
    quality = 1,
    className,
    style,
    children,
  },
  ref,
) {
  const rootRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<Controller | null>(null);
  const reduced = useSyncExternalStore(subscribeToMotion, readMotion, () => false);
  const settings: Settings = {
    colors,
    backgroundColor,
    shape,
    characters,
    text,
    scramble,
    shuffle,
    fontFamily,
    fontWeight,
    size,
    spacing,
    angle,
    originX,
    originY,
    spread,
    curve,
    skew,
    streams,
    rows,
    lines,
    speed,
    variance,
    glyphs,
    pulse,
    pulseSpeed,
    sheen,
    beam,
    flare,
    glow,
    grain,
    intensity,
    fade,
    burstEvery,
    intro,
    interactive,
    ignite,
    burst,
    seed,
    paused,
    quality,
    reduced,
  };
  const settingsRef = useRef(settings);

  useEffect(() => {
    settingsRef.current = settings;
    controllerRef.current?.sync();
  });

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const controller = createStream(root, settingsRef);
    controllerRef.current = controller;
    return () => {
      controller?.destroy();
      controllerRef.current = null;
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      burst: (strength?: number) => controllerRef.current?.burst(strength),
    }),
    [],
  );

  return (
    <div
      ref={rootRef}
      className={["ascii-stream", className].filter(Boolean).join(" ")}
      style={{ backgroundColor, ...style }}
    >
      {children && <div className="ascii-stream__content">{children}</div>}
    </div>
  );
});

AsciiStream.displayName = "AsciiStream";

export { AsciiStream };
export default AsciiStream;
