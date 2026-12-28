// Procedural datacenter scene for 布丁 VM 大逃亡 Online.
//
// Visual layer only: no gameplay, networking, faction, or balance logic lives
// here. The renderer mirrors the single-player original's language — rack
// corridor, LED sea, cold-aisle fog, monitor HUD, hand-drawn pudding — while
// giving each of the eight VM zones its own landmark and side props.
//
// Performance shape: capped/adaptive DPR is owned by App; this module batches
// LED/vent strokes, pre-renders fog/glow/noise sprites, simplifies far
// characters, and drops detail by quality tier before it drops frames.

export const TRACK = 6000;
export const ZONE_LEN = TRACK / 8;

export interface ZoneTheme {
  id: string;
  name: string;
  metric: string;
  hue: string;
  accent: string;
  deep: string;
  wall: string;
  wallAlt: string;
  floor: string;
  floorAlt: string;
  fog: string;
  heat: number;
}

export const ZONES: ZoneTheme[] = [
  { id: "disk", name: "硬碟倉庫", metric: "149.982 GiB", hue: "#2dd4bf", accent: "#67e8f9", deep: "#07202b", wall: "#14384a", wallAlt: "#1a465c", floor: "#102f42", floorAlt: "#153a50", fog: "186,230,253", heat: 0 },
  { id: "memory", name: "記憶體走廊", metric: "7.810 GiB", hue: "#67e8f9", accent: "#4ade80", deep: "#06242e", wall: "#14404c", wallAlt: "#1a4f5c", floor: "#0f3340", floorAlt: "#14404e", fog: "165,243,252", heat: 2 },
  { id: "balloon", name: "Balloon 房", metric: "6.139 GiB", hue: "#fb7185", accent: "#fda4af", deep: "#2b0d1c", wall: "#47203a", wallAlt: "#572847", floor: "#38182e", floorAlt: "#45203a", fog: "253,164,175", heat: 5 },
  { id: "cpu", name: "CPU 熔爐", metric: "1.500 核", hue: "#fb923c", accent: "#facc15", deep: "#2b1606", wall: "#4a2c14", wallAlt: "#5c381b", floor: "#3d2410", floorAlt: "#4c2e15", fog: "253,186,116", heat: 18 },
  { id: "swap", name: "Swap 沼澤", metric: "0.214 GiB", hue: "#a3e635", accent: "#bef264", deep: "#16280a", wall: "#2e4a1e", wallAlt: "#3a5c26", floor: "#274018", floorAlt: "#31501f", fog: "190,242,100", heat: 3 },
  { id: "cache", name: "快取迷宮", metric: "L1 · L2 · L3", hue: "#facc15", accent: "#67e8f9", deep: "#241b06", wall: "#4a3a12", wallAlt: "#5c4a18", floor: "#3d300f", floorAlt: "#4c3d14", fog: "254,240,138", heat: 8 },
  { id: "dorm", name: "鄰居宿舍", metric: "VM ×16", hue: "#c084fc", accent: "#f9a8d4", deep: "#211136", wall: "#3a215c", wallAlt: "#482a70", floor: "#2e1a4a", floorAlt: "#3a225c", fog: "216,180,254", heat: 1 },
  { id: "gate", name: "Hypervisor 大門", metric: "ADMIN", hue: "#fda4af", accent: "#fbbf24", deep: "#260e1e", wall: "#47203a", wallAlt: "#572847", floor: "#38182e", floorAlt: "#45203a", fog: "253,164,175", heat: 6 },
];

export function routeCenter(p: number): number {
  return Math.sin(p * 0.0016) * 0.55 + Math.sin(p * 0.00053 + 1.7) * 0.35;
}

export interface SceneEngine {
  progress: number;
  lane: number;
  speed: number;
  balloon: number;
  madness: number;
  offTimer: number;
  steerVel: number;
  zone: number;
  finished: boolean;
  finishMs: number | null;
  flash: string;
  flashUntil: number;
  zoneBannerUntil: number;
  goUntil: number;
  maxSpeed: number;
  confetti: { x: number; y: number; vx: number; vy: number; c: string; r: number }[];
  camLane: number;
  lastDrawAt: number;
  fogPhase: number;
  speedPhase: number;
}

export interface ScenePlayer {
  publicId: string;
  name: string;
  color: string;
  icon: string;
  faction: "escape" | "guard";
  kind: "human" | "agent" | "spectator" | "npc";
  isNpc: boolean;
  isMe: boolean;
  progress: number;
  lane: number;
  speed: number;
  cagedUntil: number | null;
  emote: string | null;
  emoteAt: number | null;
  finishedMs: number | null;
}

export interface SceneSnapshot {
  players: ScenePlayer[];
  nodes: { at: number; icon: string; owner: "escape" | "guard" | null; progress: number }[];
  traps: { progress: number; lane: number }[];
  escapeRes: number;
  guardRes: number;
  escapeLevel: number;
  guardLevel: number;
}

export interface SceneView {
  profile: { color: string; icon: string };
  emote: string | null;
  showPodium: boolean;
  fps: number;
  avgFps: number;
  worstFrameMs: number;
  syncMs: number;
  quality: 0 | 1 | 2;
  reducedMotion: boolean;
  rivalPos: (publicId: string, nowMs: number) => { progress: number; lane: number } | null;
}

type Ctx2D = CanvasRenderingContext2D;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function seeded(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
function fmtTime(ms: number | null): string {
  if (ms === null) return "—";
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const milli = Math.floor(ms % 1000);
  return `${m}:${String(s).padStart(2, "0")}.${String(milli).padStart(3, "0")}`;
}
function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const v = Number.parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  if (!Number.isFinite(v)) return [255, 179, 64];
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
const colorMemo = new Map<string, string>();
function memoColor(key: string, make: () => string): string {
  let v = colorMemo.get(key);
  if (v === undefined) {
    if (colorMemo.size > 512) colorMemo.clear();
    v = make();
    colorMemo.set(key, v);
  }
  return v;
}
function rgba(hex: string, alpha: number): string {
  return memoColor(`a${hex}|${alpha}`, () => {
    const [r, g, b] = hexRgb(hex);
    return `rgba(${r},${g},${b},${alpha})`;
  });
}
function shade(hex: string, amt: number): string {
  return memoColor(`s${hex}|${amt}`, () => {
    const [r, g, b] = hexRgb(hex);
    const f = (c: number) => clamp(Math.round(amt >= 0 ? c + (255 - c) * (amt / 100) : c * (1 + amt / 100)), 0, 255);
    return `rgb(${f(r)},${f(g)},${f(b)})`;
  });
}
function quad(ctx: Ctx2D, pts: [number, number][], fill: string) {
  ctx.beginPath();
  const first = pts[0];
  if (!first) return;
  ctx.moveTo(first[0], first[1]);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    if (p) ctx.lineTo(p[0], p[1]);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}
function rr(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

// ---- pre-rendered sprites (fog / glow / noise): no per-frame gradients ----
let fogSprite: HTMLCanvasElement | null = null;
let glowSprite: HTMLCanvasElement | null = null;
let noisePattern: CanvasPattern | null = null;
function makeRadialSprite(w: number, h: number, stops: [number, string][]): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (g) {
    const rg = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    for (const [at, col] of stops) rg.addColorStop(at, col);
    g.fillStyle = rg;
    g.fillRect(0, 0, w, h);
  }
  return c;
}
function ensureSprites(ctx: Ctx2D) {
  if (!fogSprite) fogSprite = makeRadialSprite(256, 128, [[0, "rgba(255,255,255,.20)"], [0.55, "rgba(255,255,255,.08)"], [1, "rgba(255,255,255,0)"]]);
  if (!glowSprite) glowSprite = makeRadialSprite(128, 128, [[0, "rgba(255,255,255,.55)"], [1, "rgba(255,255,255,0)"]]);
  if (!noisePattern) {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 128;
    const g = c.getContext("2d");
    if (g) {
      const img = g.createImageData(128, 128);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.random() > 0.5 ? 255 : 0;
        img.data[i] = v;
        img.data[i + 1] = v;
        img.data[i + 2] = v;
        img.data[i + 3] = Math.random() > 0.72 ? 26 : 0;
      }
      g.putImageData(img, 0, 0);
      noisePattern = ctx.createPattern(c, "repeat");
    }
  }
}

// ---- hand-drawn canvas glyphs (no emoji as final art) ----
export type GlyphKind =
  | "disk" | "memory" | "balloon" | "cpu" | "swap" | "cache" | "dorm" | "gate"
  | "pudding" | "human" | "agent" | "npc" | "flag" | "star" | "crown" | "sign"
  | "lock" | "eye" | "shield" | "heart" | "wind" | "clock" | "warning" | "check"
  | "arrowLeft" | "arrowRight" | "arrowUp" | "hand" | "laugh" | "scream" | "refresh"
  | "flame" | "clap" | "sos" | "handshake" | "party" | "whiteFlag" | "bolt";

const ICON_GLYPH: Record<string, GlyphKind> = {
  "💾": "disk", "🧠": "memory", "🎈": "balloon", "⚙️": "cpu", "🔄": "swap",
  "⚡": "cache", "👥": "dorm", "🚪": "gate", "🍮": "pudding", "🤖": "npc",
  "😂": "laugh", "😱": "scream", "🔥": "flame", "👏": "clap", "🆘": "sos",
  "🤝": "handshake", "🎉": "party", "🏳️": "whiteFlag",
};
export function glyphForIcon(icon: string): GlyphKind {
  return ICON_GLYPH[icon] ?? "pudding";
}
const ZONE_GLYPH: GlyphKind[] = ["disk", "memory", "balloon", "cpu", "swap", "cache", "dorm", "gate"];

export function drawGlyph(ctx: Ctx2D, kind: GlyphKind, x: number, y: number, size: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 48, size / 48);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 3.2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const line = (pts: [number, number][]) => {
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.stroke();
  };
  switch (kind) {
    case "disk":
      ctx.globalAlpha = 0.25; ctx.beginPath(); ctx.arc(0, 0, 17, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(0, 0, 17, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, 10, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, 3.4, 0, 7); ctx.fill();
      ctx.lineWidth = 4.4; ctx.beginPath(); ctx.arc(0, 0, 17, -1.7, -0.5); ctx.stroke();
      break;
    case "memory":
      ctx.globalAlpha = 0.25; rr(ctx, -18, -9, 36, 17, 3); ctx.fill(); ctx.globalAlpha = 1;
      rr(ctx, -18, -9, 36, 17, 3); ctx.stroke();
      line([[-11, 8], [-11, 16]]); line([[0, 8], [0, 16]]); line([[11, 8], [11, 16]]);
      line([[-12, -3], [-5, -3]]); line([[-1, -3], [6, -3]]); line([[10, -3], [14, -3]]);
      break;
    case "balloon":
      ctx.globalAlpha = 0.35; ctx.beginPath(); ctx.ellipse(0, -5, 13, 16, 0, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.ellipse(0, -5, 13, 16, 0, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-5, -14); ctx.quadraticCurveTo(-9, -8, -8, 0); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-3, 11); ctx.lineTo(3, 11); ctx.lineTo(0, 15); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(0, 15); ctx.quadraticCurveTo(-4, 18, 0, 21); ctx.stroke();
      break;
    case "cpu":
      ctx.globalAlpha = 0.25; rr(ctx, -10, -10, 20, 20, 3); ctx.fill(); ctx.globalAlpha = 1;
      rr(ctx, -10, -10, 20, 20, 3); ctx.stroke();
      ctx.globalAlpha = 0.6; rr(ctx, -4, -4, 8, 8, 1); ctx.fill(); ctx.globalAlpha = 1;
      for (const p of [-5, 5]) {
        line([[p, -10], [p, -17]]); line([[p, 17], [p, 10]]);
        line([[-17, p], [-10, p]]); line([[10, p], [17, p]]);
      }
      break;
    case "swap":
    case "refresh":
      ctx.beginPath(); ctx.arc(0, 0, 14, -0.4, 3.6); ctx.stroke();
      line([[13, -13], [14, -4], [5, -6]]);
      ctx.beginPath(); ctx.arc(0, 0, 14, 2.7, 6.7); ctx.stroke();
      line([[-13, 13], [-14, 4], [-5, 6]]);
      break;
    case "cache":
    case "bolt":
      ctx.beginPath();
      ctx.moveTo(3, -21); ctx.lineTo(-14, 3); ctx.lineTo(-2, 3); ctx.lineTo(-6, 21);
      ctx.lineTo(15, -5); ctx.lineTo(3, -5); ctx.closePath();
      ctx.globalAlpha = 0.85; ctx.fill(); ctx.globalAlpha = 1;
      break;
    case "dorm":
    case "human":
      ctx.globalAlpha = 0.35; ctx.beginPath(); ctx.arc(-6, -7, 7, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.moveTo(-19, 17); ctx.quadraticCurveTo(-17, 5, -6, 5); ctx.quadraticCurveTo(5, 5, 7, 17); ctx.stroke();
      if (kind === "dorm") {
        ctx.globalAlpha = 0.25; ctx.beginPath(); ctx.arc(11, -5, 6, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
        ctx.beginPath(); ctx.moveTo(6, 7); ctx.quadraticCurveTo(17, 4, 19, 16); ctx.stroke();
      }
      break;
    case "gate":
      ctx.globalAlpha = 0.18; rr(ctx, -11, -19, 22, 38, 3); ctx.fill(); ctx.globalAlpha = 1;
      rr(ctx, -11, -19, 22, 38, 3); ctx.stroke();
      rr(ctx, -6, -12, 12, 10, 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(6, 5, 2, 0, 7); ctx.fill();
      line([[-17, 19], [17, 19]]);
      break;
    case "pudding":
      ctx.globalAlpha = 0.3;
      ctx.beginPath();
      ctx.moveTo(-14, 14); ctx.lineTo(-10, -6); ctx.quadraticCurveTo(-9, -13, -3, -13);
      ctx.lineTo(3, -13); ctx.quadraticCurveTo(9, -13, 10, -6); ctx.lineTo(14, 14);
      ctx.quadraticCurveTo(14, 17, 11, 17); ctx.lineTo(-11, 17); ctx.quadraticCurveTo(-14, 17, -14, 14);
      ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1; ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-10, -13); ctx.lineTo(10, -13); ctx.quadraticCurveTo(10, -5, 6, -7);
      ctx.quadraticCurveTo(3, -1, 0, -7); ctx.quadraticCurveTo(-4, -1, -6, -7);
      ctx.quadraticCurveTo(-10, -4, -10, -13); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.arc(-5, 5, 1.8, 0, 7); ctx.arc(5, 5, 1.8, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(0, 9, 4.5, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
      break;
    case "agent":
    case "npc":
      line([[0, -12], [0, -18]]);
      ctx.beginPath(); ctx.arc(0, -20, 2.4, 0, 7); ctx.fill();
      ctx.globalAlpha = 0.22; rr(ctx, -14, -11, 28, 24, 6); ctx.fill(); ctx.globalAlpha = 1;
      rr(ctx, -14, -11, 28, 24, 6); ctx.stroke();
      ctx.beginPath(); ctx.arc(-6, 0, 2.2, 0, 7); ctx.arc(6, 0, 2.2, 0, 7); ctx.fill();
      line([[-6, 7], [6, 7]]); line([[-18, 0], [-14, 0]]); line([[14, 0], [18, 0]]);
      break;
    case "flag":
      ctx.lineWidth = 4.2;
      line([[-11, 20], [-11, -19]]);
      ctx.lineWidth = 3.2;
      ctx.globalAlpha = 0.3;
      ctx.fillRect(-11, -17, 27, 15);
      ctx.globalAlpha = 1;
      ctx.strokeRect(-11, -17, 27, 15);
      ctx.fillRect(-11, -17, 6.75, 7.5); ctx.fillRect(2.5, -17, 6.75, 7.5);
      ctx.fillRect(-4.25, -9.5, 6.75, 7.5); ctx.fillRect(9.25, -9.5, 6.75, 7.5);
      break;
    case "whiteFlag":
      line([[-10, 20], [-10, -19]]);
      ctx.globalAlpha = 0.8;
      ctx.beginPath(); ctx.moveTo(-10, -17); ctx.quadraticCurveTo(1, -21, 13, -16);
      ctx.quadraticCurveTo(7, -10, 13, -4); ctx.quadraticCurveTo(1, -8, -10, -4); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1;
      break;
    case "star":
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 19 : 8;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath(); ctx.fill();
      break;
    case "crown":
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.moveTo(-17, 12); ctx.lineTo(-19, -9); ctx.lineTo(-7, 0); ctx.lineTo(0, -15);
      ctx.lineTo(7, 0); ctx.lineTo(19, -9); ctx.lineTo(17, 12); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1; ctx.stroke();
      line([[-15, 17], [15, 17]]);
      break;
    case "sign":
      ctx.lineWidth = 4.4; line([[0, 19], [0, 0]]); ctx.lineWidth = 3.2;
      ctx.globalAlpha = 0.55;
      ctx.beginPath(); ctx.moveTo(-15, -15); ctx.lineTo(11, -15); ctx.lineTo(18, -8); ctx.lineTo(11, -1); ctx.lineTo(-15, -1); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1; ctx.stroke();
      line([[-8, -8], [7, -8]]); line([[3, -12], [8, -8], [3, -4]]);
      break;
    case "lock":
      ctx.globalAlpha = 0.35; rr(ctx, -12, -3, 24, 20, 4); ctx.fill(); ctx.globalAlpha = 1;
      rr(ctx, -12, -3, 24, 20, 4); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-7, -3); ctx.lineTo(-7, -9); ctx.quadraticCurveTo(-7, -17, 0, -17);
      ctx.quadraticCurveTo(7, -17, 7, -9); ctx.lineTo(7, -3); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 6, 3, 0, 7); ctx.fill();
      break;
    case "eye":
      ctx.globalAlpha = 0.18;
      ctx.beginPath(); ctx.moveTo(-20, 0); ctx.quadraticCurveTo(-10, -14, 0, -14);
      ctx.quadraticCurveTo(10, -14, 20, 0); ctx.quadraticCurveTo(10, 14, 0, 14);
      ctx.quadraticCurveTo(-10, 14, -20, 0); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1; ctx.stroke();
      ctx.globalAlpha = 0.6; ctx.beginPath(); ctx.arc(0, 0, 7, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(0, 0, 2.6, 0, 7); ctx.fill();
      break;
    case "shield":
      ctx.globalAlpha = 0.28;
      ctx.beginPath(); ctx.moveTo(0, -19); ctx.lineTo(15, -13); ctx.lineTo(15, 0);
      ctx.quadraticCurveTo(15, 13, 0, 20); ctx.quadraticCurveTo(-15, 13, -15, 0);
      ctx.lineTo(-15, -13); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1; ctx.stroke();
      line([[-7, 0], [-2, 5], [8, -6]]);
      break;
    case "heart":
      ctx.globalAlpha = 0.7;
      ctx.beginPath(); ctx.moveTo(0, 18); ctx.quadraticCurveTo(-17, 7, -17, -6);
      ctx.quadraticCurveTo(-17, -16, -8, -16); ctx.quadraticCurveTo(-2, -16, 0, -10);
      ctx.quadraticCurveTo(2, -16, 8, -16); ctx.quadraticCurveTo(17, -16, 17, -6);
      ctx.quadraticCurveTo(17, 7, 0, 18); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1;
      break;
    case "wind":
      ctx.beginPath(); ctx.moveTo(-18, -6); ctx.lineTo(5, -6); ctx.quadraticCurveTo(13, -6, 11, -13);
      ctx.quadraticCurveTo(9, -19, 3, -16); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-20, 3); ctx.lineTo(13, 3); ctx.quadraticCurveTo(21, 3, 18, 11);
      ctx.quadraticCurveTo(15, 17, 9, 13); ctx.stroke();
      line([[-16, 12], [0, 12]]);
      break;
    case "clock":
      ctx.globalAlpha = 0.16; ctx.beginPath(); ctx.arc(0, 0, 17, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(0, 0, 17, 0, 7); ctx.stroke();
      line([[0, -10], [0, 1], [8, 5]]);
      break;
    case "warning":
      ctx.globalAlpha = 0.3;
      ctx.beginPath(); ctx.moveTo(0, -18); ctx.lineTo(20, 17); ctx.lineTo(-20, 17); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1; ctx.stroke();
      ctx.lineWidth = 4.4; line([[0, -6], [0, 6]]); ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.arc(0, 12, 2, 0, 7); ctx.fill();
      break;
    case "check":
      ctx.lineWidth = 5; line([[-16, 1], [-5, 12], [17, -12]]);
      break;
    case "arrowLeft":
      ctx.lineWidth = 5; line([[18, 0], [-14, 0]]); line([[-3, -12], [-16, 0], [-3, 12]]);
      break;
    case "arrowRight":
      ctx.lineWidth = 5; line([[-18, 0], [14, 0]]); line([[3, -12], [16, 0], [3, 12]]);
      break;
    case "arrowUp":
      ctx.lineWidth = 5; line([[0, 18], [0, -14]]); line([[-12, -3], [0, -16], [12, -3]]);
      break;
    case "hand":
      ctx.globalAlpha = 0.3;
      ctx.beginPath();
      ctx.moveTo(-7, 19); ctx.lineTo(-7, -3); ctx.quadraticCurveTo(-7, -8, -3, -7);
      ctx.lineTo(-3, -12); ctx.quadraticCurveTo(-3, -16, 1, -15); ctx.quadraticCurveTo(4, -14, 4, -10);
      ctx.lineTo(4, -13); ctx.quadraticCurveTo(4, -17, 8, -16); ctx.quadraticCurveTo(11, -15, 11, -11);
      ctx.lineTo(11, 1); ctx.quadraticCurveTo(16, -2, 17, 3); ctx.quadraticCurveTo(18, 15, 7, 19);
      ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1; ctx.stroke();
      break;
    case "laugh":
      ctx.globalAlpha = 0.24; ctx.beginPath(); ctx.arc(0, 0, 17, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(0, 0, 17, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-10, -4); ctx.quadraticCurveTo(-7, -8, -4, -4); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(4, -4); ctx.quadraticCurveTo(7, -8, 10, -4); ctx.stroke();
      ctx.globalAlpha = 0.6;
      ctx.beginPath(); ctx.moveTo(-9, 4); ctx.quadraticCurveTo(0, 15, 9, 4);
      ctx.quadraticCurveTo(5, 10, 0, 10); ctx.quadraticCurveTo(-5, 10, -9, 4); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1;
      break;
    case "scream":
      ctx.globalAlpha = 0.22; ctx.beginPath(); ctx.arc(0, 0, 17, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(0, 0, 17, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.arc(-7, -4, 2.4, 0, 7); ctx.arc(7, -4, 2.4, 0, 7); ctx.fill();
      ctx.globalAlpha = 0.7; ctx.beginPath(); ctx.ellipse(0, 8, 5, 7, 0, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
      line([[-12, -11], [-6, -8]]); line([[12, -11], [6, -8]]);
      break;
    case "flame":
      ctx.globalAlpha = 0.75;
      ctx.beginPath(); ctx.moveTo(0, -20); ctx.quadraticCurveTo(5, -10, 12, -4);
      ctx.quadraticCurveTo(18, 3, 14, 12); ctx.quadraticCurveTo(10, 20, 0, 20);
      ctx.quadraticCurveTo(-11, 20, -14, 10); ctx.quadraticCurveTo(-16, 1, -8, -7);
      ctx.quadraticCurveTo(-8, 1, -3, 3); ctx.quadraticCurveTo(-6, -9, 0, -20);
      ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1;
      break;
    case "clap":
      ctx.globalAlpha = 0.4;
      ctx.beginPath(); ctx.moveTo(-9, 18); ctx.quadraticCurveTo(-15, 6, -10, -6); ctx.lineTo(-2, 3); ctx.lineTo(-4, 18); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 0.65;
      ctx.beginPath(); ctx.moveTo(9, 18); ctx.quadraticCurveTo(15, 6, 10, -6); ctx.lineTo(2, 3); ctx.lineTo(4, 18); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1;
      line([[0, -19], [0, -12]]); line([[-12, -15], [-8, -9]]); line([[12, -15], [8, -9]]);
      break;
    case "sos":
      ctx.globalAlpha = 0.2; ctx.beginPath(); ctx.arc(0, 0, 18, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(0, 0, 18, 0, 7); ctx.stroke();
      ctx.font = "900 13px ui-monospace, monospace";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("SOS", 0, 1);
      break;
    case "handshake":
      ctx.globalAlpha = 0.32;
      ctx.beginPath(); ctx.moveTo(-17, -7); ctx.lineTo(-7, -14); ctx.lineTo(0, -7); ctx.lineTo(7, -14);
      ctx.lineTo(17, -7); ctx.lineTo(10, 3); ctx.lineTo(4, -2); ctx.lineTo(-3, 7);
      ctx.quadraticCurveTo(-7, 11, -11, 7); ctx.lineTo(-16, 1); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1; ctx.stroke();
      line([[-7, 5], [-3, 10]]); line([[-2, 3], [2, 8]]); line([[4, 0], [8, 4]]);
      break;
    case "party":
      ctx.globalAlpha = 0.45;
      ctx.beginPath(); ctx.moveTo(-11, 17); ctx.lineTo(0, -11); ctx.lineTo(11, 17); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1; ctx.stroke();
      line([[-6, 6], [6, 6]]);
      ctx.beginPath(); ctx.moveTo(0, -11); ctx.quadraticCurveTo(0, -18, 7, -17); ctx.stroke();
      ctx.lineWidth = 4.6;
      line([[-16, -12], [-15.9, -12]]); line([[16, -14], [16.1, -14]]);
      line([[-17, 2], [-16.9, 2]]); line([[18, 1], [18.1, 1]]);
      break;
  }
  ctx.restore();
}

// ---- characters: detailed pudding bodies that stand in the scene ----
interface CharacterOpts {
  x: number;
  y: number; // feet
  size: number; // body width
  color: string;
  icon: string;
  faction: "escape" | "guard";
  kind: "human" | "agent" | "spectator" | "npc";
  isNpc: boolean;
  tilt: number;
  squash: number;
  alpha: number;
  speedF: number;
  nowMs: number;
  seed: number;
  caged: boolean;
  madness: number;
  balloonScale: number; // 0 = no balloon
  detailed: boolean;
}

function drawBalloonProp(ctx: Ctx2D, x: number, y: number, r: number, nowMs: number, seed: number) {
  const wob = Math.sin(nowMs / 420 + seed) * r * 0.05;
  ctx.save();
  ctx.translate(x + wob, y);
  ctx.rotate(Math.sin(nowMs / 520 + seed) * 0.06);
  const g = ctx.createRadialGradient(-r * 0.35, -r * 0.45, r * 0.1, 0, 0, r * 1.25);
  g.addColorStop(0, "#fecdd3");
  g.addColorStop(0.42, "#fb7185");
  g.addColorStop(1, "#9f1239");
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.82, r, 0, 0, 7);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = "rgba(76,5,25,.55)";
  ctx.lineWidth = Math.max(1, r * 0.045);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(-r * 0.34, -r * 0.42, r * 0.2, r * 0.38, -0.45, 0, 7);
  ctx.fillStyle = "rgba(255,255,255,.38)";
  ctx.fill();
  // grumpy guard face
  ctx.strokeStyle = "#4c0519";
  ctx.lineWidth = Math.max(1.2, r * 0.09);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-r * 0.42, -r * 0.18);
  ctx.lineTo(-r * 0.14, -r * 0.06);
  ctx.moveTo(r * 0.42, -r * 0.18);
  ctx.lineTo(r * 0.14, -r * 0.06);
  ctx.stroke();
  ctx.fillStyle = "#4c0519";
  ctx.beginPath();
  ctx.arc(-r * 0.24, r * 0.08, Math.max(1, r * 0.07), 0, 7);
  ctx.arc(r * 0.24, r * 0.08, Math.max(1, r * 0.07), 0, 7);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, r * 0.48, r * 0.22, Math.PI * 1.15, Math.PI * 1.85);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-r * 0.14, r * 0.96);
  ctx.lineTo(r * 0.14, r * 0.96);
  ctx.lineTo(0, r * 1.14);
  ctx.closePath();
  ctx.fillStyle = "#881337";
  ctx.fill();
  ctx.restore();
}

function drawCharacter(ctx: Ctx2D, o: CharacterOpts) {
  const s = o.size;
  const h = s * 0.94;
  ctx.save();
  ctx.globalAlpha = o.alpha;
  // shadow + floor reflection (stands on the floor, not floating)
  ctx.beginPath();
  ctx.ellipse(o.x, o.y + s * 0.03, s * 0.52, s * 0.11, 0, 0, 7);
  ctx.fillStyle = "rgba(0,0,0,.55)";
  ctx.fill();
  if (o.detailed) {
    const rg = ctx.createLinearGradient(0, o.y, 0, o.y + s * 0.42);
    rg.addColorStop(0, rgba(o.color, 0.30));
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.ellipse(o.x, o.y + s * 0.2, s * 0.42, s * 0.17, 0, 0, 7);
    ctx.fill();
  }
  // balloon tether behind the body
  if (o.balloonScale > 0) {
    const bx = o.x + s * 0.78;
    const by = o.y - h - s * 0.52 * o.balloonScale;
    const br = s * 0.34 * o.balloonScale;
    ctx.strokeStyle = "rgba(255,150,185,.85)";
    ctx.lineWidth = Math.max(1, s * 0.018);
    ctx.beginPath();
    ctx.moveTo(o.x + s * 0.34, o.y - h * 0.42);
    ctx.quadraticCurveTo(o.x + s * 0.72, o.y - h * 0.78, bx, by + br * 1.12);
    ctx.stroke();
    drawBalloonProp(ctx, bx, by, br, o.nowMs, o.seed);
  }
  ctx.translate(o.x, o.y);
  ctx.rotate(o.tilt);
  ctx.scale(1 + o.squash, 1 - o.squash);
  const runPhase = o.nowMs / (o.speedF > 0.55 ? 72 : 118) + o.seed * 7;
  const step = Math.sin(runPhase) * s * (0.03 + o.speedF * 0.075);
  const swing = Math.sin(runPhase) * s * (0.05 + o.speedF * 0.11);
  const swept = o.speedF * s * 0.12;
  if (o.detailed) {
    // escape scarf streaming behind / guard cape
    ctx.fillStyle = o.faction === "escape" ? "rgba(45,212,191,.85)" : "rgba(159,18,57,.8)";
    ctx.beginPath();
    ctx.moveTo(-s * 0.3, -h * 0.62);
    ctx.quadraticCurveTo(-s * (0.72 + o.speedF * 0.3), -h * 0.52 + Math.sin(runPhase * 0.7) * s * 0.05, -s * (0.62 + o.speedF * 0.34), -h * 0.3);
    ctx.quadraticCurveTo(-s * 0.42, -h * 0.34, -s * 0.28, -h * 0.44);
    ctx.closePath();
    ctx.fill();
    // feet
    ctx.fillStyle = "#7c2d12";
    ctx.beginPath();
    ctx.ellipse(-s * 0.2, -s * 0.025 - Math.max(0, step), s * 0.16, s * 0.065, 0, 0, 7);
    ctx.ellipse(s * 0.2, -s * 0.025 - Math.max(0, -step), s * 0.16, s * 0.065, 0, 0, 7);
    ctx.fill();
    // arms
    ctx.strokeStyle = shade(o.color, -32);
    ctx.lineWidth = s * 0.11;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-s * 0.4, -h * 0.52);
    ctx.quadraticCurveTo(-s * 0.58, -h * 0.4 + swing + swept, -s * 0.54, -h * 0.2 + swing + swept);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.4, -h * 0.52);
    ctx.quadraticCurveTo(s * 0.58, -h * 0.4 - swing + swept, s * 0.54, -h * 0.2 - swing + swept);
    ctx.stroke();
  }
  // body
  const bodyG = ctx.createLinearGradient(0, -h, 0, 0);
  bodyG.addColorStop(0, shade(o.color, 38));
  bodyG.addColorStop(0.45, o.color);
  bodyG.addColorStop(1, shade(o.color, -34));
  ctx.beginPath();
  ctx.moveTo(-s * 0.46, -s * 0.04);
  ctx.lineTo(-s * 0.34, -h * 0.86);
  ctx.quadraticCurveTo(-s * 0.32, -h * 0.99, -s * 0.18, -h);
  ctx.lineTo(s * 0.18, -h);
  ctx.quadraticCurveTo(s * 0.32, -h * 0.99, s * 0.34, -h * 0.86);
  ctx.lineTo(s * 0.46, -s * 0.04);
  ctx.quadraticCurveTo(s * 0.46, s * 0.02, s * 0.36, s * 0.02);
  ctx.lineTo(-s * 0.36, s * 0.02);
  ctx.quadraticCurveTo(-s * 0.46, s * 0.02, -s * 0.46, -s * 0.04);
  ctx.closePath();
  ctx.fillStyle = bodyG;
  ctx.fill();
  ctx.strokeStyle = "rgba(70,32,4,.55)";
  ctx.lineWidth = Math.max(1, s * 0.022);
  ctx.stroke();
  // side shading for volume
  ctx.fillStyle = "rgba(255,255,255,.16)";
  ctx.beginPath();
  ctx.ellipse(-s * 0.24, -h * 0.58, s * 0.1, h * 0.3, 0.18, 0, 7);
  ctx.fill();
  // caramel drip
  ctx.beginPath();
  ctx.moveTo(-s * 0.33, -h);
  ctx.lineTo(s * 0.33, -h);
  ctx.quadraticCurveTo(s * 0.32, -h * 0.76, s * 0.24, -h * 0.82);
  ctx.quadraticCurveTo(s * 0.18, -h * 0.62, s * 0.11, -h * 0.81);
  ctx.quadraticCurveTo(s * 0.04, -h * 0.68, -s * 0.02, -h * 0.82);
  ctx.quadraticCurveTo(-s * 0.09, -h * 0.64, -s * 0.16, -h * 0.81);
  ctx.quadraticCurveTo(-s * 0.25, -h * 0.72, -s * 0.33, -h);
  ctx.closePath();
  ctx.fillStyle = "#92400e";
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(-s * 0.17, -h * 0.92, s * 0.1, s * 0.035, -0.3, 0, 7);
  ctx.fillStyle = "rgba(255,255,255,.38)";
  ctx.fill();
  // profile-icon features (ears / horn / antenna…) instead of an emoji badge
  ctx.fillStyle = shade(o.color, -18);
  ctx.strokeStyle = shade(o.color, -42);
  ctx.lineWidth = Math.max(1, s * 0.025);
  if (o.icon === "🐱" || o.icon === "🦊") {
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * s * 0.3, -h * 0.94);
      ctx.lineTo(side * s * 0.42, -h * 1.22);
      ctx.lineTo(side * s * 0.12, -h * 1.04);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  } else if (o.icon === "🐶") {
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * s * 0.42, -h * 0.72, s * 0.11, h * 0.24, side * 0.25, 0, 7);
      ctx.fill();
    }
  } else if (o.icon === "🐰") {
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * s * 0.17, -h * 1.2, s * 0.09, h * 0.27, side * 0.16, 0, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "rgba(249,168,212,.8)";
      ctx.beginPath();
      ctx.ellipse(side * s * 0.17, -h * 1.2, s * 0.04, h * 0.17, side * 0.16, 0, 7);
      ctx.fill();
      ctx.fillStyle = shade(o.color, -18);
    }
  } else if (o.icon === "🐼") {
    ctx.fillStyle = "#1f2937";
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(side * s * 0.3, -h * 0.98, s * 0.13, 0, 7);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(side * s * 0.17, -h * 0.5, s * 0.1, h * 0.11, side * -0.3, 0, 7);
      ctx.fill();
    }
  } else if (o.icon === "🐸") {
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(side * s * 0.22, -h * 1.02, s * 0.11, 0, 7);
      ctx.fill();
      ctx.stroke();
    }
  } else if (o.icon === "🦄") {
    ctx.fillStyle = "#fde68a";
    ctx.beginPath();
    ctx.moveTo(-s * 0.07, -h * 0.98);
    ctx.lineTo(0, -h * 1.34);
    ctx.lineTo(s * 0.07, -h * 0.98);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "rgba(249,168,212,.85)";
    ctx.beginPath();
    ctx.ellipse(-s * 0.36, -h * 0.78, s * 0.09, h * 0.26, 0.3, 0, 7);
    ctx.fill();
  } else if (o.icon === "🐙") {
    ctx.strokeStyle = shade(o.color, -25);
    ctx.lineWidth = s * 0.09;
    ctx.lineCap = "round";
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(i * s * 0.16, -s * 0.02);
      ctx.quadraticCurveTo(i * s * 0.2, s * 0.1, i * s * 0.16 + Math.sin(runPhase + i) * s * 0.04, s * 0.16);
      ctx.stroke();
    }
  } else if (o.icon === "🤖" || o.kind === "agent") {
    ctx.strokeStyle = "#67e8f9";
    ctx.lineWidth = Math.max(1.2, s * 0.03);
    ctx.beginPath();
    ctx.moveTo(0, -h);
    ctx.lineTo(0, -h * 1.18);
    ctx.stroke();
    ctx.fillStyle = Math.sin(o.nowMs / 240 + o.seed) > 0 ? "#67e8f9" : "#155e75";
    ctx.beginPath();
    ctx.arc(0, -h * 1.22, s * 0.055, 0, 7);
    ctx.fill();
  }
  // mad crown / rebellious hair
  if (o.madness >= 68) {
    ctx.beginPath();
    ctx.moveTo(-s * 0.22, -h * 1.0);
    ctx.lineTo(-s * 0.17, -h * 1.24);
    ctx.lineTo(-s * 0.07, -h * 1.08);
    ctx.lineTo(0, -h * 1.3);
    ctx.lineTo(s * 0.07, -h * 1.08);
    ctx.lineTo(s * 0.17, -h * 1.24);
    ctx.lineTo(s * 0.22, -h * 1.0);
    ctx.quadraticCurveTo(0, -h * 0.94, -s * 0.22, -h * 1.0);
    ctx.closePath();
    ctx.fillStyle = "#fbbf24";
    ctx.fill();
    ctx.strokeStyle = "#b45309";
    ctx.lineWidth = Math.max(1, s * 0.02);
    ctx.stroke();
    ctx.fillStyle = "#e11d48";
    ctx.beginPath();
    ctx.arc(0, -h * 1.06, s * 0.035, 0, 7);
    ctx.fill();
  }
  // face
  const eyeY = -h * 0.5;
  ctx.strokeStyle = "#7c2d12";
  ctx.lineWidth = Math.max(1.2, s * 0.038);
  ctx.lineCap = "round";
  const browDrop = o.faction === "guard" || o.speedF > 0.7 ? s * 0.035 : s * 0.015;
  ctx.beginPath();
  ctx.moveTo(-s * 0.27, eyeY - s * 0.11);
  ctx.lineTo(-s * 0.1, eyeY - s * 0.11 + browDrop);
  ctx.moveTo(s * 0.27, eyeY - s * 0.11);
  ctx.lineTo(s * 0.1, eyeY - s * 0.11 + browDrop);
  ctx.stroke();
  ctx.fillStyle = "#1f2937";
  ctx.beginPath();
  ctx.arc(-s * 0.17, eyeY, Math.max(1.4, s * 0.045), 0, 7);
  ctx.arc(s * 0.17, eyeY, Math.max(1.4, s * 0.045), 0, 7);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(-s * 0.155, eyeY - s * 0.018, Math.max(0.7, s * 0.016), 0, 7);
  ctx.arc(s * 0.185, eyeY - s * 0.018, Math.max(0.7, s * 0.016), 0, 7);
  ctx.fill();
  ctx.strokeStyle = "#7c2d12";
  ctx.lineWidth = Math.max(1.2, s * 0.04);
  if (o.caged) {
    ctx.beginPath();
    ctx.arc(0, -h * 0.2, s * 0.13, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  } else if (o.speedF > 0.78) {
    ctx.fillStyle = "#7c2d12";
    ctx.beginPath();
    ctx.ellipse(s * 0.02, -h * 0.3, s * 0.11, s * 0.075, 0, 0, 7);
    ctx.fill();
    ctx.fillStyle = "#fb7185";
    ctx.beginPath();
    ctx.ellipse(s * 0.02, -h * 0.27, s * 0.07, s * 0.035, 0, 0, 7);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(s * 0.01, -h * 0.36, s * 0.15, 0.12 * Math.PI, 0.82 * Math.PI);
    ctx.stroke();
  }
  ctx.fillStyle = "rgba(251,113,133,.5)";
  ctx.beginPath();
  ctx.arc(-s * 0.31, -h * 0.36, s * 0.06, 0, 7);
  ctx.arc(s * 0.32, -h * 0.36, s * 0.06, 0, 7);
  ctx.fill();
  // faction / kind badge plate on the body
  if (o.detailed) {
    const bx = s * 0.3;
    const by = -h * 0.16;
    const bw = s * 0.24;
    rr(ctx, bx - bw / 2, by - bw / 2, bw, bw, bw * 0.28);
    ctx.fillStyle = "rgba(4,13,18,.88)";
    ctx.fill();
    ctx.strokeStyle = o.faction === "guard" ? "#fb7185" : "#2dd4bf";
    ctx.lineWidth = Math.max(1, s * 0.018);
    ctx.stroke();
    drawGlyph(ctx, o.isNpc ? "npc" : o.kind === "agent" ? "agent" : o.faction === "guard" ? "shield" : "wind", bx, by, bw * 0.78, o.faction === "guard" ? "#fda4af" : "#5eead4");
  }
  ctx.restore();
  // cage bars in the scene around a captured player
  if (o.caged) {
    ctx.save();
    ctx.globalAlpha = o.alpha;
    const cw = s * 1.24;
    const ch = h * 1.34;
    const topY = o.y - ch;
    ctx.fillStyle = "rgba(20,4,14,.28)";
    ctx.fillRect(o.x - cw / 2, topY, cw, ch);
    ctx.strokeStyle = "rgba(203,213,225,.92)";
    ctx.lineWidth = Math.max(2, s * 0.045);
    ctx.lineCap = "round";
    for (let i = 0; i <= 4; i++) {
      const bx = o.x - cw / 2 + (cw / 4) * i;
      ctx.beginPath();
      ctx.moveTo(bx, topY);
      ctx.lineTo(bx, o.y + s * 0.04);
      ctx.stroke();
    }
    for (const fy of [0, 0.38, 0.72, 1]) {
      ctx.beginPath();
      ctx.moveTo(o.x - cw / 2, topY + ch * fy);
      ctx.lineTo(o.x + cw / 2, topY + ch * fy);
      ctx.stroke();
    }
    // top frame depth
    ctx.strokeStyle = "rgba(148,163,184,.75)";
    ctx.beginPath();
    ctx.moveTo(o.x - cw / 2, topY);
    ctx.lineTo(o.x - cw * 0.38, topY - s * 0.14);
    ctx.lineTo(o.x + cw * 0.38, topY - s * 0.14);
    ctx.lineTo(o.x + cw / 2, topY);
    ctx.stroke();
    drawGlyph(ctx, "lock", o.x, topY + ch * 0.38, s * 0.34, "#fda4af");
    ctx.restore();
  }
}

function drawNameplate(ctx: Ctx2D, p: ScenePlayer, x: number, y: number, size: number, serverNow: number, u: number) {
  const fontPx = clamp(size * 0.24, 10 * u, 15 * u);
  ctx.save();
  ctx.font = `800 ${fontPx}px system-ui, sans-serif`;
  const nameW = ctx.measureText(p.name).width;
  const iconW = fontPx * 1.05;
  const caged = p.cagedUntil !== null && p.cagedUntil > serverNow;
  const w = Math.min(nameW + iconW * (caged ? 3.1 : 2.1) + 14 * u, 168 * u);
  const h = fontPx * 1.55;
  const x0 = clamp(x - w / 2, 4 * u, Math.max(4 * u, ctx.canvas.width - w - 4 * u));
  const y0 = y - h;
  rr(ctx, x0, y0, w, h, h * 0.42);
  ctx.fillStyle = "rgba(4,13,18,.82)";
  ctx.fill();
  ctx.strokeStyle = p.faction === "guard" ? "rgba(251,113,133,.9)" : "rgba(45,212,191,.9)";
  ctx.lineWidth = Math.max(1, 1.2 * u);
  ctx.stroke();
  // faction dot + kind glyph, refined markers instead of emoji
  ctx.fillStyle = p.color;
  ctx.beginPath();
  ctx.arc(x0 + h * 0.42, y0 + h / 2, h * 0.24, 0, 7);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,.75)";
  ctx.lineWidth = Math.max(1, u);
  ctx.stroke();
  drawGlyph(
    ctx,
    p.isNpc ? "npc" : p.kind === "agent" ? "agent" : p.faction === "guard" ? "balloon" : "pudding",
    x0 + h * 0.42 + iconW * 0.72,
    y0 + h / 2,
    iconW * 0.92,
    p.faction === "guard" ? "#fda4af" : "#fcd34d",
  );
  ctx.fillStyle = "#eef2ff";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const textX = x0 + h * 0.42 + iconW * 1.35;
  ctx.fillText(p.name, textX, y0 + h / 2 + 0.5, Math.max(10, x0 + w - textX - (caged ? iconW : 6 * u)));
  if (caged) drawGlyph(ctx, "lock", x0 + w - iconW * 0.55, y0 + h / 2, iconW * 0.9, "#fda4af");
  ctx.restore();
}

function drawEmoteBubble(ctx: Ctx2D, emote: string, x: number, y: number, size: number, u: number) {
  ctx.save();
  const w = size * 1.18;
  const h = size;
  rr(ctx, x - w / 2, y - h / 2, w, h, h * 0.38);
  ctx.fillStyle = "rgba(248,250,252,.94)";
  ctx.fill();
  ctx.strokeStyle = "rgba(15,23,42,.35)";
  ctx.lineWidth = Math.max(1, u);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - size * 0.12, y + h / 2 - 1);
  ctx.lineTo(x + size * 0.04, y + h / 2 + size * 0.28);
  ctx.lineTo(x + size * 0.22, y + h / 2 - 1);
  ctx.closePath();
  ctx.fillStyle = "rgba(248,250,252,.94)";
  ctx.fill();
  drawGlyph(ctx, glyphForIcon(emote), x, y, size * 0.78, "#b45309");
  ctx.restore();
}

// ---- scene geometry + themed objects ----
interface Proj {
  cx: number;
  floorY: number;
  ceilY: number;
  halfW: number;
  roadHalf: number;
  sf: number;
  x: number;
  y: number;
}
interface Geom {
  W: number;
  H: number;
  u: number;
  quality: 0 | 1 | 2;
  nowMs: number;
  speedF: number;
  project: (z: number, lane: number, height?: number) => Proj;
}

function drawLabelPlate(ctx: Ctx2D, text: string, x: number, y: number, size: number, color: string, u: number) {
  ctx.save();
  let fontPx = Math.max(10 * u, size);
  ctx.font = `800 ${fontPx}px ui-monospace, Menlo, monospace`;
  const maxW = ctx.canvas.width - 24 * u;
  let tw = ctx.measureText(text).width;
  if (tw + 22 * u > maxW) {
    fontPx = Math.max(9 * u, fontPx * ((maxW - 22 * u) / tw));
    ctx.font = `800 ${fontPx}px ui-monospace, Menlo, monospace`;
    tw = ctx.measureText(text).width;
  }
  const w = tw + 22 * u;
  const h = fontPx * 1.55;
  rr(ctx, x - w / 2, y - h / 2, w, h, 7 * u);
  ctx.fillStyle = "rgba(4,13,18,.86)";
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, 1.3 * u);
  ctx.stroke();
  ctx.fillStyle = "#ecfeff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

function drawFan(ctx: Ctx2D, x: number, y: number, r: number, nowMs: number, seed: number, color: string) {
  if (r < 4) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, 7);
  ctx.fillStyle = "rgba(4,13,18,.72)";
  ctx.fill();
  ctx.strokeStyle = rgba(color, 0.55);
  ctx.lineWidth = Math.max(1, r * 0.07);
  ctx.stroke();
  ctx.rotate(nowMs / 95 + seed);
  ctx.fillStyle = "rgba(165,243,252,.48)";
  for (let i = 0; i < 5; i++) {
    ctx.rotate((Math.PI * 2) / 5);
    ctx.beginPath();
    ctx.ellipse(r * 0.52, 0, r * 0.48, r * 0.2, 0.6, 0, 7);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.18, 0, 7);
  ctx.fillStyle = "rgba(207,250,254,.8)";
  ctx.fill();
  ctx.restore();
}

function drawSideProp(ctx: Ctx2D, zoneIdx: number, side: number, pos: Proj, seed: number, geom: Geom) {
  const zone = ZONES[zoneIdx] ?? ZONES[0]!;
  const s = geom.W * 0.17 * pos.sf;
  if (s < 7) return;
  const x = pos.x;
  const base = pos.y;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(x, base + s * 0.03, s * 0.52, s * 0.1, 0, 0, 7);
  ctx.fillStyle = "rgba(0,0,0,.5)";
  ctx.fill();
  const body = (w: number, h: number, fill: string) => {
    const depth = w * 0.18 * side;
    quad(ctx, [[x - w / 2, base - h], [x + w / 2, base - h], [x + w / 2, base], [x - w / 2, base]], fill);
    quad(ctx, [[x + w / 2, base - h], [x + w / 2 + depth, base - h - h * 0.06], [x + w / 2 + depth, base - h * 0.06], [x + w / 2, base]], shade(fill.startsWith("#") ? fill : "#12303c", -28));
    quad(ctx, [[x - w / 2, base - h], [x - w / 2 + depth, base - h - h * 0.06], [x + w / 2 + depth, base - h - h * 0.06], [x + w / 2, base - h]], shade(fill.startsWith("#") ? fill : "#12303c", 18));
    ctx.strokeStyle = rgba(zone.hue, 0.5);
    ctx.lineWidth = Math.max(1, s * 0.016);
    ctx.strokeRect(x - w / 2, base - h, w, h);
  };
  switch (zoneIdx) {
    case 0: { // disk warehouse: platters leaning in a crate
      body(s * 1.02, s * 0.5, "#14384a");
      for (const side2 of [-1, 1]) {
        const px = x + side2 * s * 0.27;
        const py = base - s * 0.78;
        const r = s * 0.36;
        const g = ctx.createRadialGradient(px - r * 0.3, py - r * 0.3, 2, px, py, r);
        g.addColorStop(0, "#e2e8f0");
        g.addColorStop(0.55, "#94a3b8");
        g.addColorStop(1, "#334155");
        ctx.beginPath();
        ctx.arc(px, py, r, 0, 7);
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = "rgba(15,23,42,.65)";
        ctx.lineWidth = Math.max(1, s * 0.02);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px, py, r * 0.66, 0, 7);
        ctx.strokeStyle = "rgba(71,85,105,.55)";
        ctx.stroke();
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(geom.nowMs / 280 + seed + side2);
        ctx.fillStyle = "rgba(45,212,191,.72)";
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, r * 0.92, -0.18, 0.18);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        ctx.beginPath();
        ctx.arc(px, py, r * 0.17, 0, 7);
        ctx.fillStyle = "#1e293b";
        ctx.fill();
      }
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = Math.max(1.6, s * 0.045);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x + s * 0.52, base - s * 0.18);
      ctx.lineTo(x + s * 0.2, base - s * 0.78);
      ctx.stroke();
      break;
    }
    case 1: { // memory corridor: leaning RAM stick
      ctx.save();
      ctx.translate(x, base);
      ctx.rotate(side * -0.1);
      rr(ctx, -s * 0.28, -s * 1.55, s * 0.56, s * 1.5, s * 0.06);
      ctx.fillStyle = "#14532d";
      ctx.fill();
      ctx.strokeStyle = "#4ade80";
      ctx.lineWidth = Math.max(1, s * 0.025);
      ctx.stroke();
      for (let i = 0; i < 4; i++) {
        rr(ctx, -s * 0.19, -s * (1.42 - i * 0.34), s * 0.38, s * 0.24, s * 0.03);
        ctx.fillStyle = "#0f172a";
        ctx.fill();
        ctx.strokeStyle = "rgba(134,239,172,.6)";
        ctx.stroke();
      }
      ctx.fillStyle = "#fbbf24";
      for (let i = 0; i < 5; i++) ctx.fillRect(-s * 0.24 + i * s * 0.11, -s * 0.08, s * 0.07, s * 0.08);
      const pulseY = -s * 1.5 + ((geom.nowMs / 9 + seed * 40) % (s * 1.4));
      ctx.beginPath();
      ctx.arc(0, pulseY, Math.max(1.5, s * 0.045), 0, 7);
      ctx.fillStyle = "#67e8f9";
      ctx.fill();
      ctx.restore();
      break;
    }
    case 2: { // balloon room: pressure tank + membrane bulge
      body(s * 0.62, s * 1.05, "#381528");
      ctx.beginPath();
      ctx.ellipse(x - side * s * 0.34, base - s * 0.72, s * 0.3, s * 0.52, side * 0.18, 0, 7);
      const g = ctx.createRadialGradient(x - side * s * 0.45, base - s * 0.95, 2, x - side * s * 0.34, base - s * 0.72, s * 0.55);
      g.addColorStop(0, "#fecdd3");
      g.addColorStop(0.45, "#fb7185");
      g.addColorStop(1, "#9f1239");
      ctx.fillStyle = g;
      ctx.fill();
      drawFan(ctx, x + side * s * 0.08, base - s * 0.62, s * 0.2, geom.nowMs, seed, zone.hue);
      ctx.strokeStyle = "#fda4af";
      ctx.lineWidth = Math.max(1.4, s * 0.035);
      ctx.beginPath();
      ctx.moveTo(x, base - s * 1.05);
      ctx.quadraticCurveTo(x + side * s * 0.42, base - s * 1.34, x + side * s * 0.2, base - s * 1.58);
      ctx.stroke();
      break;
    }
    case 3: { // CPU furnace: hot tower + fan + heat
      body(s * 0.78, s * 1.42, "#3a2010");
      const core = ctx.createRadialGradient(x, base - s * 0.92, 2, x, base - s * 0.92, s * 0.42);
      core.addColorStop(0, "#fef08a");
      core.addColorStop(0.55, "#f97316");
      core.addColorStop(1, "rgba(153,27,27,0)");
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(x, base - s * 0.92, s * 0.42, 0, 7);
      ctx.fill();
      drawFan(ctx, x, base - s * 0.92, s * 0.3, geom.nowMs, seed, "#fb923c");
      ctx.strokeStyle = "rgba(253,186,116,.75)";
      ctx.lineWidth = Math.max(1.2, s * 0.03);
      for (const ox of [-0.22, 0, 0.22]) {
        ctx.beginPath();
        for (let i = 0; i <= 8; i++) {
          const yy = base - s * 1.48 - i * s * 0.07;
          const xx = x + ox * s + Math.sin(i * 1.1 + geom.nowMs / 130 + seed) * s * 0.045;
          if (i === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
        }
        ctx.stroke();
      }
      break;
    }
    case 4: { // swap swamp: pool, bubbles, half-sunk stick
      const pg = ctx.createRadialGradient(x, base - s * 0.08, 2, x, base - s * 0.08, s * 0.72);
      pg.addColorStop(0, "rgba(190,242,100,.85)");
      pg.addColorStop(0.55, "rgba(77,124,15,.75)");
      pg.addColorStop(1, "rgba(26,46,5,.25)");
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.ellipse(x, base - s * 0.06, s * 0.72, s * 0.2, 0, 0, 7);
      ctx.fill();
      for (let i = 0; i < 6; i++) {
        const bx = x + Math.sin(seed * 9 + i * 2.4) * s * 0.48;
        const by = base - s * 0.08 + Math.cos(seed * 7 + i * 1.8) * s * 0.09;
        const br = Math.max(1.5, s * (0.045 + seeded(seed + i) * 0.06) + Math.sin(geom.nowMs / 300 + i) * s * 0.012);
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, 7);
        ctx.fillStyle = "rgba(236,252,203,.42)";
        ctx.fill();
        ctx.strokeStyle = "rgba(217,249,157,.7)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.save();
      ctx.translate(x - side * s * 0.18, base - s * 0.22);
      ctx.rotate(side * 0.48);
      rr(ctx, -s * 0.42, -s * 0.11, s * 0.84, s * 0.22, s * 0.04);
      ctx.fillStyle = "#14532d";
      ctx.fill();
      ctx.strokeStyle = "#84cc16";
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = "rgba(163,230,53,.8)";
      ctx.lineWidth = Math.max(1.2, s * 0.028);
      for (const ox of [-0.5, 0.46]) {
        ctx.beginPath();
        ctx.moveTo(x + ox * s, base - s * 0.08);
        ctx.quadraticCurveTo(x + ox * s * 1.12, base - s * 0.55, x + ox * s * 0.9, base - s * 0.82);
        ctx.stroke();
      }
      break;
    }
    case 5: { // cache maze: lit grid block
      body(s * 0.9, s * 1.18, "#2c2209");
      const cell = s * 0.24;
      for (let gy = 0; gy < 4; gy++) {
        for (let gx = 0; gx < 3; gx++) {
          const lit = seeded(seed * 13 + gx * 7 + gy * 17 + Math.floor(geom.nowMs / 620)) > 0.45;
          const cx = x - cell + gx * cell;
          const cy = base - s * 1.06 + gy * cell;
          rr(ctx, cx - cell * 0.42, cy - cell * 0.42, cell * 0.84, cell * 0.84, s * 0.035);
          ctx.fillStyle = lit ? "rgba(250,204,21,.34)" : "rgba(15,35,45,.9)";
          ctx.fill();
          ctx.strokeStyle = lit ? "#facc15" : "rgba(103,232,249,.42)";
          ctx.lineWidth = Math.max(1, s * 0.018);
          ctx.stroke();
        }
      }
      drawGlyph(ctx, "bolt", x + side * s * 0.52, base - s * 1.34, s * 0.42, "#facc15");
      break;
    }
    case 6: { // dorm: neighbour door with lit window
      body(s * 0.72, s * 1.5, "#221236");
      const cols = ["#38bdf8", "#facc15", "#f9a8d4"];
      const col = cols[Math.abs(Math.floor(seed)) % 3] ?? "#38bdf8";
      rr(ctx, x - s * 0.22, base - s * 1.34, s * 0.44, s * 0.52, s * 0.06);
      const wg = ctx.createLinearGradient(0, base - s * 1.34, 0, base - s * 0.82);
      wg.addColorStop(0, rgba(col, 0.85));
      wg.addColorStop(1, "#0b1f29");
      ctx.fillStyle = wg;
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(1.2, s * 0.028);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, base - s * 1.05, s * 0.14, 0, 7);
      ctx.fillStyle = "#fef3c7";
      ctx.fill();
      ctx.fillStyle = "#1f2937";
      ctx.beginPath();
      ctx.arc(x - s * 0.05, base - s * 1.08, Math.max(1, s * 0.022), 0, 7);
      ctx.arc(x + s * 0.05, base - s * 1.08, Math.max(1, s * 0.022), 0, 7);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x + side * s * 0.26, base - s * 0.62, Math.max(2, s * 0.045), 0, 7);
      ctx.fillStyle = "#fbbf24";
      ctx.fill();
      const kr = ((geom.nowMs / 1600 + seeded(seed)) % 1);
      ctx.beginPath();
      ctx.arc(x, base - s * 1.05, s * (0.2 + kr * 0.3), 0, 7);
      ctx.strokeStyle = rgba(col, 0.65 * (1 - kr));
      ctx.lineWidth = Math.max(1, s * 0.025);
      ctx.stroke();
      break;
    }
    default: { // hypervisor: pillar + watching camera
      body(s * 0.58, s * 1.58, "#2a1220");
      ctx.fillStyle = "#fbbf24";
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.arc(x - s * 0.18, base - s * (0.28 + i * 0.34), Math.max(1.4, s * 0.035), 0, 7);
        ctx.arc(x + s * 0.18, base - s * (0.28 + i * 0.34), Math.max(1.4, s * 0.035), 0, 7);
        ctx.fill();
      }
      const camX = x - side * s * 0.34;
      const camY = base - s * 1.72;
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = Math.max(2, s * 0.045);
      ctx.beginPath();
      ctx.moveTo(x, base - s * 1.58);
      ctx.lineTo(camX, camY);
      ctx.stroke();
      rr(ctx, camX - s * 0.24, camY - s * 0.15, s * 0.48, s * 0.3, s * 0.07);
      ctx.fillStyle = "#0b1220";
      ctx.fill();
      ctx.strokeStyle = "#fda4af";
      ctx.lineWidth = Math.max(1.2, s * 0.028);
      ctx.stroke();
      drawGlyph(ctx, "eye", camX, camY, s * 0.4, Math.sin(geom.nowMs / 300 + seed) > 0 ? "#fb7185" : "#fda4af");
      break;
    }
  }
  ctx.restore();
}

function drawLandmark(ctx: Ctx2D, zoneIdx: number, pos: Proj, geom: Geom, isFinish: boolean) {
  const zone = ZONES[zoneIdx] ?? ZONES[0]!;
  const cx = pos.x;
  const base = pos.floorY;
  const wallH = pos.floorY - pos.ceilY;
  const w = pos.halfW * 2.02;
  const h = wallH * 0.86;
  const top = base - h;
  if (w < 26) return;
  ctx.save();
  // halo behind the arch
  if (glowSprite) {
    ctx.globalAlpha = 0.32;
    ctx.drawImage(glowSprite, cx - w * 0.75, top - h * 0.18, w * 1.5, h * 1.25);
    ctx.globalAlpha = 1;
  }
  if (isFinish) {
    // checkered finish banner between two towers
    for (const side of [-1, 1]) {
      const tx = cx + side * w * 0.46;
      quad(ctx, [[tx - w * 0.055, base], [tx + w * 0.055, base], [tx + w * 0.045, top], [tx - w * 0.045, top]], "#16204a");
      ctx.strokeStyle = "#ffe14d";
      ctx.lineWidth = Math.max(1.4, w * 0.008);
      ctx.strokeRect(tx - w * 0.05, top, w * 0.1, h);
      drawGlyph(ctx, "flag", tx, top - h * 0.08, Math.min(54 * geom.u, w * 0.16), "#ffe14d");
    }
    const bw = w * 0.92;
    const bh = h * 0.16;
    const cols = 12;
    const rows = 3;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? "#f8fafc" : "#0f172a";
        ctx.fillRect(cx - bw / 2 + (bw / cols) * c, top + (bh / rows) * r, bw / cols + 1, bh / rows + 1);
      }
    }
    ctx.strokeStyle = "#ffe14d";
    ctx.lineWidth = Math.max(1.4, w * 0.008);
    ctx.strokeRect(cx - bw / 2, top, bw, bh);
    drawLabelPlate(ctx, "HYPERVISOR · EXIT", cx, top + bh + 18 * geom.u, Math.min(17 * geom.u, w * 0.045), "#ffe14d", geom.u);
    ctx.restore();
    return;
  }
  switch (zoneIdx) {
    case 0: { // giant platters flanking the route + read arm
      for (const side of [-1, 1]) {
        const px = cx + side * w * 0.4;
        const py = base - h * 0.52;
        const r = Math.min(w * 0.3, h * 0.42);
        const g = ctx.createRadialGradient(px - r * 0.3, py - r * 0.3, 4, px, py, r);
        g.addColorStop(0, "#e2e8f0");
        g.addColorStop(0.55, "#94a3b8");
        g.addColorStop(1, "#334155");
        ctx.beginPath();
        ctx.arc(px, py, r, 0, 7);
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = "rgba(15,23,42,.7)";
        ctx.lineWidth = Math.max(1.4, r * 0.03);
        ctx.stroke();
        for (let ring = 1; ring <= 3; ring++) {
          ctx.beginPath();
          ctx.arc(px, py, (r * ring) / 3.7, 0, 7);
          ctx.strokeStyle = "rgba(71,85,105,.55)";
          ctx.lineWidth = Math.max(1, r * 0.018);
          ctx.stroke();
        }
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate((geom.nowMs / 300) * (side > 0 ? -1 : 1));
        ctx.fillStyle = "rgba(45,212,191,.72)";
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, r * 0.94, -0.16, 0.16);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        ctx.beginPath();
        ctx.arc(px, py, r * 0.17, 0, 7);
        ctx.fillStyle = "#1e293b";
        ctx.fill();
      }
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = Math.max(2, w * 0.014);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(cx + w * 0.44, base - h * 0.06);
      ctx.lineTo(cx + w * 0.16, base - h * 0.5);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + w * 0.44, base - h * 0.06, w * 0.035, 0, 7);
      ctx.fillStyle = "#475569";
      ctx.fill();
      break;
    }
    case 1: { // RAM bridge overhead
      for (let row = 0; row < 2; row++) {
        const y = top + h * (0.08 + row * 0.2);
        rr(ctx, cx - w * 0.48, y, w * 0.96, h * 0.15, h * 0.025);
        ctx.fillStyle = row === 0 ? "#14532d" : "#052e22";
        ctx.fill();
        ctx.strokeStyle = "#22c55e";
        ctx.lineWidth = Math.max(1.2, w * 0.006);
        ctx.stroke();
        for (let c = 0; c < 8; c++) {
          rr(ctx, cx - w * 0.43 + c * w * 0.11, y + h * 0.028, w * 0.082, h * 0.09, 3);
          ctx.fillStyle = "#0f172a";
          ctx.fill();
          ctx.strokeStyle = "rgba(134,239,172,.6)";
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        ctx.fillStyle = "#fbbf24";
        for (let p = 0; p < 14; p++) ctx.fillRect(cx - w * 0.44 + p * w * 0.066, y + h * 0.128, w * 0.035, h * 0.022);
        const lx = cx - w * 0.44 + ((geom.nowMs / 7 + row * w * 0.3) % (w * 0.88));
        ctx.beginPath();
        ctx.arc(lx, y + h * 0.02, Math.max(1.6, w * 0.009), 0, 7);
        ctx.fillStyle = "#67e8f9";
        ctx.fill();
      }
      const kr = (geom.nowMs % 1600) / 1600;
      ctx.beginPath();
      ctx.arc(cx + w * 0.5, top + h * 0.34, w * (0.04 + kr * 0.12), 0, 7);
      ctx.strokeStyle = `rgba(103,232,249,${0.75 * (1 - kr)})`;
      ctx.lineWidth = Math.max(1.4, w * 0.008);
      ctx.stroke();
      break;
    }
    case 2: { // balloon monster squeezing the arch
      const bs = 0.9 + Math.sin(geom.nowMs / 480) * 0.025;
      ctx.save();
      ctx.translate(cx, base - h * 0.54);
      ctx.scale(bs, bs);
      ctx.strokeStyle = "#be123c";
      ctx.lineWidth = Math.max(4, w * 0.035);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-w * 0.3, 0);
      ctx.quadraticCurveTo(-w * 0.52, -h * 0.08, -w * 0.58, h * 0.18);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(w * 0.3, 0);
      ctx.quadraticCurveTo(w * 0.52, -h * 0.08, w * 0.58, h * 0.18);
      ctx.stroke();
      const g = ctx.createRadialGradient(-w * 0.14, -h * 0.24, 8, 0, 0, w * 0.48);
      g.addColorStop(0, "rgba(254,205,211,.92)");
      g.addColorStop(0.42, "rgba(251,113,133,.88)");
      g.addColorStop(1, "rgba(159,18,57,.9)");
      ctx.beginPath();
      ctx.ellipse(0, 0, w * 0.34, h * 0.46, 0, 0, 7);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(-w * 0.15, -h * 0.24, w * 0.09, h * 0.16, -0.45, 0, 7);
      ctx.fillStyle = "rgba(255,255,255,.34)";
      ctx.fill();
      ctx.strokeStyle = "#4c0519";
      ctx.lineWidth = Math.max(2, w * 0.014);
      ctx.beginPath();
      ctx.moveTo(-w * 0.18, -h * 0.14);
      ctx.lineTo(-w * 0.06, -h * 0.07);
      ctx.moveTo(w * 0.18, -h * 0.14);
      ctx.lineTo(w * 0.06, -h * 0.07);
      ctx.stroke();
      ctx.fillStyle = "#4c0519";
      ctx.beginPath();
      ctx.arc(-w * 0.11, h * 0.02, Math.max(2, w * 0.018), 0, 7);
      ctx.arc(w * 0.11, h * 0.02, Math.max(2, w * 0.018), 0, 7);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, h * 0.24, w * 0.09, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 3: { // CPU chip arch + glowing core
      const cw = Math.min(w * 0.72, h * 0.86);
      const cy = base - h * 0.56;
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = Math.max(2, cw * 0.022);
      ctx.lineCap = "round";
      for (let pin = -3; pin <= 3; pin++) {
        const off = pin * cw * 0.14;
        ctx.beginPath(); ctx.moveTo(cx + off, cy - cw / 2); ctx.lineTo(cx + off, cy - cw / 2 - cw * 0.14); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx + off, cy + cw / 2); ctx.lineTo(cx + off, cy + cw / 2 + cw * 0.14); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx - cw / 2, cy + off); ctx.lineTo(cx - cw / 2 - cw * 0.14, cy + off); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx + cw / 2, cy + off); ctx.lineTo(cx + cw / 2 + cw * 0.14, cy + off); ctx.stroke();
      }
      rr(ctx, cx - cw / 2, cy - cw / 2, cw, cw, cw * 0.07);
      const cg = ctx.createLinearGradient(cx - cw / 2, cy - cw / 2, cx + cw / 2, cy + cw / 2);
      cg.addColorStop(0, "rgba(51,65,85,.94)");
      cg.addColorStop(0.55, "rgba(124,45,18,.94)");
      cg.addColorStop(1, "rgba(67,20,7,.94)");
      ctx.fillStyle = cg;
      ctx.fill();
      ctx.strokeStyle = "#fb923c";
      ctx.lineWidth = Math.max(1.6, cw * 0.016);
      ctx.stroke();
      // arch opening so the route stays readable
      rr(ctx, cx - cw * 0.2, cy + cw * 0.08, cw * 0.4, cw * 0.42, cw * 0.08);
      ctx.fillStyle = "rgba(4,10,16,.88)";
      ctx.fill();
      ctx.strokeStyle = "rgba(254,240,138,.8)";
      ctx.stroke();
      const core = ctx.createRadialGradient(cx, cy - cw * 0.16, 3, cx, cy - cw * 0.16, cw * 0.3);
      core.addColorStop(0, "#fef08a");
      core.addColorStop(0.55, "#f97316");
      core.addColorStop(1, "rgba(153,27,27,.15)");
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(cx, cy - cw * 0.16, cw * 0.3, 0, 7);
      ctx.fill();
      ctx.fillStyle = "#431407";
      ctx.font = `900 ${Math.max(11 * geom.u, cw * 0.13)}px ui-monospace, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("1.500", cx, cy - cw * 0.19);
      ctx.font = `800 ${Math.max(8 * geom.u, cw * 0.07)}px ui-monospace, monospace`;
      ctx.fillText("CORE", cx, cy - cw * 0.05);
      ctx.strokeStyle = "rgba(253,186,116,.8)";
      ctx.lineWidth = Math.max(1.4, cw * 0.016);
      for (const ox of [-0.28, 0, 0.28]) {
        ctx.beginPath();
        for (let i = 0; i <= 8; i++) {
          const yy = cy - cw * 0.66 - i * cw * 0.045;
          const xx = cx + ox * cw + Math.sin(i * 1.15 + geom.nowMs / 120) * cw * 0.03;
          if (i === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
        }
        ctx.stroke();
      }
      break;
    }
    case 4: { // swap sign + bubbling pools
      ctx.fillStyle = "#365314";
      ctx.fillRect(cx - w * 0.012, top + h * 0.22, w * 0.024, h * 0.78);
      rr(ctx, cx - w * 0.3, top + h * 0.04, w * 0.6, h * 0.2, h * 0.035);
      ctx.fillStyle = "#1a2e05";
      ctx.fill();
      ctx.strokeStyle = "#a3e635";
      ctx.lineWidth = Math.max(1.4, w * 0.008);
      ctx.stroke();
      ctx.fillStyle = "#d9f99d";
      ctx.font = `900 ${Math.max(12 * geom.u, h * 0.1)}px ui-monospace, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("SWAP 0.214", cx, top + h * 0.145);
      for (const side of [-1, 1]) {
        const px = cx + side * w * 0.34;
        const pg = ctx.createRadialGradient(px, base - h * 0.04, 3, px, base - h * 0.04, w * 0.3);
        pg.addColorStop(0, "rgba(190,242,100,.9)");
        pg.addColorStop(0.55, "rgba(77,124,15,.8)");
        pg.addColorStop(1, "rgba(26,46,5,.2)");
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.ellipse(px, base - h * 0.035, w * 0.3, h * 0.075, 0, 0, 7);
        ctx.fill();
        for (let i = 0; i < 7; i++) {
          const bx = px + Math.sin(i * 2.7 + side) * w * 0.2;
          const by = base - h * 0.04 + Math.cos(i * 1.9) * h * 0.032;
          const br = Math.max(1.6, w * 0.014 + Math.sin(geom.nowMs / 280 + i * 2) * w * 0.005);
          ctx.beginPath();
          ctx.arc(bx, by, br, 0, 7);
          ctx.fillStyle = "rgba(236,252,203,.45)";
          ctx.fill();
          ctx.strokeStyle = "rgba(217,249,157,.75)";
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
      break;
    }
    case 5: { // cache grid arch
      const cell = Math.min(w * 0.17, h * 0.24);
      for (let gy = 0; gy < 3; gy++) {
        for (let gx = 0; gx < 5; gx++) {
          if (gy === 2 && gx >= 1 && gx <= 3) continue; // route opening
          const lit = seeded(gx * 13 + gy * 29 + Math.floor(geom.nowMs / 640)) > 0.45;
          const x = cx + (gx - 2) * cell * 1.08;
          const y = top + h * 0.16 + gy * cell * 1.08;
          rr(ctx, x - cell / 2, y - cell / 2, cell, cell, cell * 0.12);
          ctx.fillStyle = lit ? "rgba(250,204,21,.3)" : "rgba(15,35,45,.92)";
          ctx.fill();
          ctx.strokeStyle = lit ? "#facc15" : "rgba(103,232,249,.45)";
          ctx.lineWidth = Math.max(1.2, cell * 0.035);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x + cell * 0.28, y, Math.max(1.6, cell * 0.07), 0, 7);
          ctx.fillStyle = lit ? "#fef08a" : "#33505c";
          ctx.fill();
        }
      }
      const sxp = cx + Math.sin(geom.nowMs / 520) * w * 0.34;
      drawGlyph(ctx, "bolt", sxp, base - h * 0.12, Math.min(58 * geom.u, w * 0.15), "#facc15");
      break;
    }
    case 6: { // three neighbour doors
      const cols = ["#38bdf8", "#facc15", "#f9a8d4"];
      const tags = ["冷", "閃", "奶"];
      for (let i = 0; i < 3; i++) {
        const dw = w * 0.27;
        const dx = cx + (i - 1) * w * 0.32 - dw / 2;
        const dy = top + h * 0.12;
        const dh = h * 0.88;
        rr(ctx, dx, dy, dw, dh, dw * 0.08);
        ctx.fillStyle = i === 1 ? "rgba(10,24,32,.72)" : "#12242f";
        ctx.fill();
        ctx.strokeStyle = cols[i] ?? "#38bdf8";
        ctx.lineWidth = Math.max(1.6, w * 0.009);
        ctx.stroke();
        rr(ctx, dx + dw * 0.18, dy + dh * 0.1, dw * 0.64, dh * 0.3, dw * 0.08);
        const wg = ctx.createLinearGradient(0, dy + dh * 0.1, 0, dy + dh * 0.4);
        wg.addColorStop(0, rgba(cols[i] ?? "#38bdf8", 0.82));
        wg.addColorStop(1, "#0b1f29");
        ctx.fillStyle = wg;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(dx + dw / 2, dy + dh * 0.26, dw * 0.19, 0, 7);
        ctx.fillStyle = "#fef3c7";
        ctx.fill();
        ctx.fillStyle = "#1f2937";
        ctx.beginPath();
        ctx.arc(dx + dw * 0.43, dy + dh * 0.24, Math.max(1.2, dw * 0.032), 0, 7);
        ctx.arc(dx + dw * 0.57, dy + dh * 0.24, Math.max(1.2, dw * 0.032), 0, 7);
        ctx.fill();
        ctx.fillStyle = cols[i] ?? "#38bdf8";
        ctx.font = `900 ${Math.max(13 * geom.u, dw * 0.34)}px system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(tags[i] ?? "VM", dx + dw / 2, dy + dh * 0.58);
        ctx.beginPath();
        ctx.arc(dx + dw * 0.82, dy + dh * 0.52, Math.max(2, dw * 0.055), 0, 7);
        ctx.fillStyle = "#fbbf24";
        ctx.fill();
        const kr = ((geom.nowMs / 1800 + i * 0.33) % 1);
        ctx.beginPath();
        ctx.arc(dx + dw / 2, dy + dh * 0.26, dw * (0.28 + kr * 0.34), 0, 7);
        ctx.strokeStyle = rgba(cols[i] ?? "#38bdf8", 0.6 * (1 - kr));
        ctx.lineWidth = Math.max(1.2, w * 0.007);
        ctx.stroke();
      }
      break;
    }
    default: { // hypervisor gate + monitor-eye keeper
      const gw = w * 0.68;
      const gx = cx - gw / 2 - w * 0.1;
      rr(ctx, gx, top, gw, h, w * 0.035);
      const gg = ctx.createLinearGradient(gx, 0, gx + gw, 0);
      gg.addColorStop(0, "#1f2937");
      gg.addColorStop(0.5, "#374151");
      gg.addColorStop(1, "#111827");
      ctx.fillStyle = gg;
      ctx.fill();
      ctx.strokeStyle = "#fda4af";
      ctx.lineWidth = Math.max(1.6, w * 0.009);
      ctx.stroke();
      ctx.strokeStyle = "#fef9c3";
      ctx.lineWidth = Math.max(2, w * 0.012);
      ctx.beginPath();
      ctx.moveTo(cx - w * 0.1, top);
      ctx.lineTo(cx - w * 0.1, base);
      ctx.stroke();
      // light leaking through the slit
      const leak = ctx.createLinearGradient(cx - w * 0.16, 0, cx - w * 0.04, 0);
      leak.addColorStop(0, "rgba(254,249,195,0)");
      leak.addColorStop(0.5, "rgba(254,249,195,.55)");
      leak.addColorStop(1, "rgba(254,249,195,0)");
      ctx.fillStyle = leak;
      ctx.fillRect(cx - w * 0.16, top, w * 0.12, h);
      ctx.fillStyle = "#9ca3af";
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.arc(gx + gw * 0.09, top + h * (0.1 + i * 0.16), Math.max(1.6, w * 0.012), 0, 7);
        ctx.arc(gx + gw * 0.91, top + h * (0.1 + i * 0.16), Math.max(1.6, w * 0.012), 0, 7);
        ctx.fill();
      }
      for (let i = 0; i < 3; i++) {
        const kx = gx + gw * (0.26 + i * 0.24);
        const ky = top + h * 0.18;
        ctx.beginPath();
        ctx.arc(kx, ky, w * 0.042, 0, 7);
        ctx.fillStyle = "rgba(15,23,42,.92)";
        ctx.fill();
        ctx.strokeStyle = "#fde68a";
        ctx.lineWidth = Math.max(1.2, w * 0.007);
        ctx.stroke();
        drawGlyph(ctx, "lock", kx, ky, w * 0.062, "#fde68a");
      }
      // keeper: suit + monitor head at the side
      const kx = cx + w * 0.42;
      const ky = base - h * 0.42;
      const ks = Math.min(w * 0.34, h * 0.52);
      ctx.fillStyle = "#111827";
      ctx.beginPath();
      ctx.moveTo(kx - ks * 0.34, base);
      ctx.lineTo(kx - ks * 0.26, ky + ks * 0.18);
      ctx.quadraticCurveTo(kx, ky + ks * 0.08, kx + ks * 0.26, ky + ks * 0.18);
      ctx.lineTo(kx + ks * 0.34, base);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#e5e7eb";
      ctx.beginPath();
      ctx.moveTo(kx - ks * 0.11, ky + ks * 0.16);
      ctx.lineTo(kx, ky + ks * 0.42);
      ctx.lineTo(kx + ks * 0.11, ky + ks * 0.16);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#b91c1c";
      ctx.beginPath();
      ctx.moveTo(kx - ks * 0.035, ky + ks * 0.18);
      ctx.lineTo(kx + ks * 0.035, ky + ks * 0.18);
      ctx.lineTo(kx + ks * 0.02, ky + ks * 0.52);
      ctx.lineTo(kx - ks * 0.02, ky + ks * 0.52);
      ctx.closePath();
      ctx.fill();
      rr(ctx, kx - ks * 0.36, ky - ks * 0.62, ks * 0.72, ks * 0.58, ks * 0.08);
      ctx.fillStyle = "#0b1220";
      ctx.fill();
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = Math.max(1.6, ks * 0.03);
      ctx.stroke();
      rr(ctx, kx - ks * 0.29, ky - ks * 0.55, ks * 0.58, ks * 0.44, ks * 0.05);
      const mg = ctx.createLinearGradient(0, ky - ks * 0.55, 0, ky - ks * 0.11);
      mg.addColorStop(0, "#082f3a");
      mg.addColorStop(1, "#04141c");
      ctx.fillStyle = mg;
      ctx.fill();
      const ex = Math.sin(geom.nowMs / 800) * ks * 0.09;
      ctx.beginPath();
      ctx.ellipse(kx + ex, ky - ks * 0.36, ks * 0.15, ks * 0.095, 0, 0, 7);
      ctx.fillStyle = "#ecfeff";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(kx + ex + Math.sin(geom.nowMs / 470) * ks * 0.035, ky - ks * 0.36, ks * 0.05, 0, 7);
      ctx.fillStyle = "#e11d48";
      ctx.fill();
      ctx.strokeStyle = "#34d399";
      ctx.lineWidth = Math.max(1.2, ks * 0.018);
      ctx.beginPath();
      for (let i = 0; i <= 20; i++) {
        const wx = kx - ks * 0.24 + i * ks * 0.024;
        const wy = ky - ks * 0.18 + Math.sin(i * 1.3 + geom.nowMs / 160) * ks * 0.03;
        if (i === 0) ctx.moveTo(wx, wy); else ctx.lineTo(wx, wy);
      }
      ctx.stroke();
      break;
    }
  }
  drawGlyph(ctx, ZONE_GLYPH[zoneIdx] ?? "gate", cx, top - 16 * geom.u, Math.min(42 * geom.u, w * 0.12), zone.hue);
  drawLabelPlate(ctx, `${zone.name} · ${zone.metric}`, cx, top - 42 * geom.u, Math.min(16 * geom.u, w * 0.042), zone.hue, geom.u);
  ctx.restore();
}

function drawGate(ctx: Ctx2D, gateAt: number, z: number, geom: Geom, eng: SceneEngine) {
  const isFinish = gateAt >= TRACK;
  const zoneIdx = isFinish ? 7 : Math.min(7, Math.floor(gateAt / ZONE_LEN));
  const center = routeCenter(gateAt);
  const pos = geom.project(z, center);
  if (z < 730) {
    ctx.save();
    ctx.globalAlpha = clamp((730 - z) / 210, 0, 1);
    drawLandmark(ctx, zoneIdx, pos, geom, isFinish);
    ctx.restore();
  }
  const left = geom.project(z, center - 0.62);
  const right = geom.project(z, center + 0.62);
  const postH = (pos.floorY - pos.ceilY) * 0.62;
  const col = isFinish ? "#ffe14d" : (ZONES[zoneIdx]?.hue ?? "#2ee6ff");
  ctx.save();
  for (const p of [left, right]) {
    const pw = Math.max(2.5, geom.W * 0.012 * p.sf);
    const g = ctx.createLinearGradient(p.x - pw, 0, p.x + pw, 0);
    g.addColorStop(0, "#0b1220");
    g.addColorStop(0.5, col);
    g.addColorStop(1, "#0b1220");
    ctx.fillStyle = g;
    ctx.fillRect(p.x - pw / 2, p.floorY - postH, pw, postH);
    ctx.beginPath();
    ctx.arc(p.x, p.floorY - postH, pw * 0.9, 0, 7);
    ctx.fillStyle = "#ecfeff";
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(p.x, p.floorY + pw * 0.4, pw * 2.4, pw * 0.55, 0, 0, 7);
    ctx.fillStyle = rgba(col, 0.28);
    ctx.fill();
  }
  ctx.strokeStyle = rgba(col, 0.9);
  ctx.lineWidth = Math.max(1.6, geom.W * 0.006 * pos.sf);
  ctx.beginPath();
  ctx.moveTo(left.x, left.floorY - postH);
  ctx.quadraticCurveTo(pos.x, pos.floorY - postH - (pos.floorY - pos.ceilY) * 0.1, right.x, right.floorY - postH);
  ctx.stroke();
  // checkpoint ring on the route
  ctx.beginPath();
  ctx.ellipse(pos.x, pos.floorY, pos.roadHalf, pos.roadHalf * 0.2, 0, 0, 7);
  ctx.strokeStyle = rgba(col, gateAt <= eng.progress ? 0.35 : 0.85);
  ctx.lineWidth = Math.max(1.6, geom.W * 0.007 * pos.sf);
  ctx.stroke();
  ctx.restore();
}

function drawNode(ctx: Ctx2D, node: SceneSnapshot["nodes"][number], z: number, geom: Geom) {
  const pos = geom.project(Math.max(0, z), routeCenter(node.at));
  const ownerCol = node.owner === "escape" ? "#ffb340" : node.owner === "guard" ? "#fb7185" : "#94a3b8";
  const r = Math.max(14 * geom.u, geom.W * 0.105 * pos.sf);
  const pulse = 1 + Math.sin(geom.nowMs / 360 + node.at) * 0.045;
  ctx.save();
  // capture ring + tug-of-war progress
  ctx.beginPath();
  ctx.ellipse(pos.x, pos.floorY, r * 1.25 * pulse, r * 0.36 * pulse, 0, 0, 7);
  ctx.fillStyle = rgba(ownerCol, 0.13);
  ctx.fill();
  ctx.strokeStyle = rgba(ownerCol, 0.9);
  ctx.lineWidth = Math.max(2, r * 0.07);
  ctx.stroke();
  const prog = clamp(node.progress / 100, -1, 1);
  if (Math.abs(prog) > 0.01) {
    ctx.beginPath();
    ctx.ellipse(pos.x, pos.floorY, r * 1.42, r * 0.42, 0, -Math.PI / 2, -Math.PI / 2 + Math.abs(prog) * Math.PI * 2, prog < 0);
    ctx.strokeStyle = prog > 0 ? "#ffb340" : "#fb7185";
    ctx.lineWidth = Math.max(2.4, r * 0.1);
    ctx.stroke();
  }
  // side pylons standing on the floor
  for (const side of [-1, 1]) {
    const px = pos.x + side * r * 1.05;
    const ph = r * 1.65;
    quad(ctx, [[px - r * 0.16, pos.floorY], [px + r * 0.16, pos.floorY], [px + r * 0.11, pos.floorY - ph], [px - r * 0.11, pos.floorY - ph]], "#0d1b2e");
    ctx.strokeStyle = rgba(ownerCol, 0.75);
    ctx.lineWidth = Math.max(1.2, r * 0.035);
    ctx.strokeRect(px - r * 0.13, pos.floorY - ph, r * 0.26, ph);
    for (let i = 0; i < 4; i++) {
      const on = Math.sin(geom.nowMs / 240 + i * 1.7 + side) > -0.2;
      ctx.fillStyle = on ? ownerCol : "#26335f";
      ctx.fillRect(px - r * 0.07, pos.floorY - ph + r * (0.18 + i * 0.34), r * 0.14, r * 0.11);
    }
    ctx.beginPath();
    ctx.ellipse(px, pos.floorY + r * 0.05, r * 0.3, r * 0.08, 0, 0, 7);
    ctx.fillStyle = "rgba(0,0,0,.5)";
    ctx.fill();
  }
  // hologram core above the ring
  const coreY = pos.floorY - r * 1.55 + Math.sin(geom.nowMs / 430 + node.at) * r * 0.07;
  if (glowSprite) {
    ctx.globalAlpha = 0.5;
    ctx.drawImage(glowSprite, pos.x - r * 1.25, coreY - r * 1.25, r * 2.5, r * 2.5);
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = rgba(ownerCol, 0.55);
  ctx.lineWidth = Math.max(1.2, r * 0.035);
  ctx.beginPath();
  ctx.moveTo(pos.x - r * 0.55, pos.floorY - r * 0.1);
  ctx.lineTo(pos.x, coreY + r * 0.42);
  ctx.lineTo(pos.x + r * 0.55, pos.floorY - r * 0.1);
  ctx.stroke();
  ctx.save();
  ctx.translate(pos.x, coreY);
  ctx.rotate(Math.sin(geom.nowMs / 700 + node.at) * 0.08);
  rr(ctx, -r * 0.52, -r * 0.52, r * 1.04, r * 1.04, r * 0.18);
  ctx.fillStyle = "rgba(4,13,18,.82)";
  ctx.fill();
  ctx.strokeStyle = ownerCol;
  ctx.lineWidth = Math.max(1.6, r * 0.055);
  ctx.stroke();
  drawGlyph(ctx, glyphForIcon(node.icon), 0, 0, r * 0.82, ownerCol);
  ctx.restore();
  // owner banner
  if (node.owner) {
    drawGlyph(ctx, node.owner === "escape" ? "pudding" : "balloon", pos.x, coreY - r * 0.92, r * 0.62, ownerCol);
  }
  ctx.restore();
}

function drawTrap(ctx: Ctx2D, trap: SceneSnapshot["traps"][number], z: number, geom: Geom) {
  const pos = geom.project(Math.max(0, z), trap.lane);
  const s = Math.max(16 * geom.u, geom.W * 0.13 * pos.sf);
  const dir = trap.lane >= routeCenter(trap.progress) ? 1 : -1;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(pos.x, pos.floorY + s * 0.03, s * 0.42, s * 0.09, 0, 0, 7);
  ctx.fillStyle = "rgba(0,0,0,.52)";
  ctx.fill();
  // planted post with depth
  quad(ctx, [[pos.x - s * 0.05, pos.floorY], [pos.x + s * 0.05, pos.floorY], [pos.x + s * 0.04, pos.floorY - s * 0.92], [pos.x - s * 0.04, pos.floorY - s * 0.92]], "#6b4423");
  quad(ctx, [[pos.x + s * 0.05, pos.floorY], [pos.x + s * 0.11, pos.floorY - s * 0.05], [pos.x + s * 0.1, pos.floorY - s * 0.97], [pos.x + s * 0.04, pos.floorY - s * 0.92]], "#4a2c14");
  // board, tilted like a hasty fake
  ctx.save();
  ctx.translate(pos.x, pos.floorY - s * 1.08);
  ctx.rotate(dir * 0.06 + Math.sin(geom.nowMs / 620 + trap.progress) * 0.018);
  const bw = s * 1.18;
  const bh = s * 0.58;
  quad(ctx, [[-bw / 2, -bh / 2], [bw / 2, -bh / 2], [bw / 2, bh / 2], [-bw / 2, bh / 2]], "#facc15");
  quad(ctx, [[bw / 2, -bh / 2], [bw / 2 + s * 0.08, -bh / 2 - s * 0.05], [bw / 2 + s * 0.08, bh / 2 - s * 0.05], [bw / 2, bh / 2]], "#a16207");
  ctx.strokeStyle = "#713f12";
  ctx.lineWidth = Math.max(1.4, s * 0.035);
  ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
  // cracked paint + fake arrow
  ctx.strokeStyle = "rgba(113,63,18,.65)";
  ctx.lineWidth = Math.max(1, s * 0.02);
  ctx.beginPath();
  ctx.moveTo(-bw * 0.42, -bh * 0.3);
  ctx.lineTo(-bw * 0.2, -bh * 0.05);
  ctx.lineTo(-bw * 0.34, bh * 0.28);
  ctx.stroke();
  drawGlyph(ctx, dir > 0 ? "arrowRight" : "arrowLeft", 0, 0, s * 0.72, "#713f12");
  ctx.restore();
  // blinking lure light
  if (Math.sin(geom.nowMs / 210 + trap.progress) > 0.25) {
    ctx.beginPath();
    ctx.arc(pos.x + s * 0.34, pos.floorY - s * 1.42, Math.max(2, s * 0.055), 0, 7);
    ctx.fillStyle = "#fb7185";
    ctx.fill();
    if (glowSprite) {
      ctx.globalAlpha = 0.55;
      ctx.drawImage(glowSprite, pos.x + s * 0.34 - s * 0.3, pos.floorY - s * 1.42 - s * 0.3, s * 0.6, s * 0.6);
      ctx.globalAlpha = 1;
    }
  }
  ctx.restore();
}

// ---- main scene renderer ----
const fogByZone = new Map<string, HTMLCanvasElement>();
function fogSpriteFor(zone: ZoneTheme): HTMLCanvasElement {
  let sprite = fogByZone.get(zone.id);
  if (!sprite) {
    sprite = makeRadialSprite(256, 128, [
      [0, `rgba(${zone.fog},.36)`],
      [0.55, `rgba(${zone.fog},.17)`],
      [1, `rgba(${zone.fog},0)`],
    ]);
    fogByZone.set(zone.id, sprite);
  }
  return sprite;
}

let overlayCache: { w: number; h: number; noise: boolean; canvas: HTMLCanvasElement } | null = null;
function getMonitorOverlay(W: number, H: number, noise: boolean): HTMLCanvasElement | null {
  if (overlayCache && overlayCache.w === W && overlayCache.h === H && overlayCache.noise === noise) {
    return overlayCache.canvas;
  }
  const c = document.createElement("canvas");
  c.width = Math.max(2, Math.round(W));
  c.height = Math.max(2, Math.round(H));
  const g = c.getContext("2d");
  if (!g) return null;
  if (noise) {
    ensureSprites(g);
    if (noisePattern) {
      g.globalAlpha = 0.5;
      g.fillStyle = noisePattern;
      g.fillRect(0, 0, W, H);
      g.globalAlpha = 1;
    }
    g.fillStyle = "rgba(255,255,255,.016)";
    for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1);
  }
  const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.36, W / 2, H / 2, Math.max(W, H) * 0.72);
  vg.addColorStop(0, "rgba(0,0,0,0)");
  vg.addColorStop(1, "rgba(0,0,0,.52)");
  g.fillStyle = vg;
  g.fillRect(0, 0, W, H);
  overlayCache = { w: W, h: H, noise, canvas: c };
  return c;
}

// Decorative background layer (corridor, LED sea, vents, fans, cables,
// glass, back fog, side props) re-rendered every other frame into an
// offscreen canvas and composited each frame with a small forward-motion
// scale/offset so it still glides. Gameplay surfaces (route band, gates,
// nodes, traps, racers, HUD) draw every frame on top, unchanged.
let decorCanvas: HTMLCanvasElement | null = null;
let decorCtx: Ctx2D | null = null;
let decorFrame = 0;
let decorW = 0;
let decorH = 0;
let decorQuality = -1;
let decorZone = -1;
let decorProgress = -1e9;
let decorCamLane = 0;
let decorHorizon = 0;
const ledBatchPool = new Map<string, number[]>();
const ventSegPool: number[] = [];
const streakPool: number[] = [];
const streakColPool: string[] = [];

export function drawRaceScene(
  ctx: Ctx2D,
  canvas: HTMLCanvasElement,
  eng: SceneEngine,
  cur: SceneSnapshot | null,
  nowMs: number,
  toStart: number,
  serverNow: number,
  raceStart: number,
  view: SceneView,
) {
  ensureSprites(ctx);
  const W = canvas.width;
  const H = canvas.height;
  const cssW = canvas.clientWidth || W;
  const u = W / Math.max(1, cssW);
  const zone = ZONES[eng.zone] ?? ZONES[0]!;
  const speedF = clamp(eng.speed / Math.max(168, eng.maxSpeed), 0, 1.15);
  const dtDraw = eng.lastDrawAt > 0 ? clamp((nowMs - eng.lastDrawAt) / 1000, 0, 0.05) : 0;
  eng.lastDrawAt = nowMs;
  const targetCam = eng.lane * 0.82 + routeCenter(eng.progress + 110) * 0.18;
  if (dtDraw === 0) eng.camLane = targetCam;
  else eng.camLane += (targetCam - eng.camLane) * (1 - Math.exp(-dtDraw * 3.4));
  eng.fogPhase += dtDraw * (13 + speedF * 74);
  eng.speedPhase += dtDraw * (0.85 + speedF * 2.7);

  const offDiff = eng.lane - routeCenter(eng.progress);
  const offRoute = Math.abs(offDiff) > 0.62;
  const shakeAmp = view.reducedMotion ? 0 : (0.7 + speedF * 2.1 + (offRoute ? 1.6 : 0)) * u;
  const shakeX = Math.sin(nowMs / 310) * shakeAmp + Math.sin(nowMs / 97) * shakeAmp * 0.35;
  const shakeY = Math.cos(nowMs / 390) * shakeAmp * 0.7;
  const horizon = H * (0.335 - speedF * 0.022) + shakeY;
  const fov = 1 + speedF * 0.17;

  const project = (z: number, lane: number, height = 0): Proj => {
    const zz = clamp(z, -45, 1150);
    const sf = zz < 0 ? 1 + (-zz / 310) * 0.35 : 310 / (310 + zz);
    const floorY = horizon + (H * 1.045 - horizon) * Math.pow(sf, 0.72);
    const ceilY = horizon - (horizon + H * 0.19) * Math.pow(sf, 0.8);
    const halfW = W * (0.105 + 0.675 * Math.pow(sf, 0.9)) * fov;
    const cx = W / 2 + shakeX;
    const x = cx + (lane - eng.camLane) * halfW * 0.78;
    return {
      cx,
      floorY,
      ceilY,
      halfW,
      roadHalf: halfW * 0.485,
      sf,
      x,
      y: floorY - height * (floorY - ceilY),
    };
  };
  const geom: Geom = { W, H, u, quality: view.quality, nowMs, speedF, project };
  const drawDist = view.quality === 0 ? 900 : 1050;

  const segLen = 56;
  const startK = Math.floor(eng.progress / segLen);
  const endK = Math.ceil((eng.progress + drawDist) / segLen);
  if (!decorCanvas) {
    decorCanvas = document.createElement("canvas");
    decorCtx = decorCanvas.getContext("2d");
  }
  if (decorCanvas.width !== W || decorCanvas.height !== H) {
    decorCanvas.width = W;
    decorCanvas.height = H;
    decorW = 0; // force redraw below
  }
  decorFrame += 1;
  const redrawDecor = !decorCtx
    || decorFrame % 2 === 0
    || decorW !== W || decorH !== H
    || decorQuality !== view.quality
    || decorZone !== eng.zone
    || Math.abs(eng.progress - decorProgress) > 40;
  if (redrawDecor) {
    const g: Ctx2D = decorCtx ?? ctx;
    // background + far end wall glow
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#03070d");
    bg.addColorStop(0.42, zone.deep);
    bg.addColorStop(1, "#04090f");
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    const farC = project(drawDist, routeCenter(eng.progress + drawDist));
    quad(g, [
      [farC.x - farC.halfW, farC.ceilY],
      [farC.x + farC.halfW, farC.ceilY],
      [farC.x + farC.halfW, farC.floorY],
      [farC.x - farC.halfW, farC.floorY],
    ], shade(zone.wall, -18));
    const farGlow = g.createRadialGradient(farC.x, (farC.ceilY + farC.floorY) / 2, 4, farC.x, (farC.ceilY + farC.floorY) / 2, farC.halfW * 1.9);
    farGlow.addColorStop(0, rgba(zone.hue, 0.34));
    farGlow.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = farGlow;
    g.fillRect(farC.x - farC.halfW * 2, farC.ceilY - H * 0.08, farC.halfW * 4, farC.floorY - farC.ceilY + H * 0.16);

    const ledBatches = ledBatchPool;
    for (const arr of ledBatches.values()) arr.length = 0;
    const ventSegs = ventSegPool;
    ventSegs.length = 0;
    const streaks = streakPool;
    streaks.length = 0;
    streakColPool.length = 0;
    const blink = Math.floor(nowMs / 480);

    for (let k = endK; k >= startK; k--) {
      const pNear = k * segLen;
      const pFar = (k + 1) * segLen;
      const zNear = pNear - eng.progress;
      const zFar = pFar - eng.progress;
      const zoneIdx = clamp(Math.floor(Math.max(0, pNear) / ZONE_LEN), 0, 7);
      const theme = ZONES[zoneIdx] ?? zone;
      const nearC = project(zNear, routeCenter(pNear));
      const farSegC = project(zFar, routeCenter(pFar));
      const nL = nearC.x - nearC.halfW;
      const nR = nearC.x + nearC.halfW;
      const fL = farSegC.x - farSegC.halfW;
      const fR = farSegC.x + farSegC.halfW;
      // ceiling + floor
      quad(g, [[nL, nearC.ceilY], [nR, nearC.ceilY], [fR, farSegC.ceilY], [fL, farSegC.ceilY]], shade(theme.wall, k % 2 === 0 ? -42 : -34));
      quad(g, [[nL, nearC.floorY], [nR, nearC.floorY], [fR, farSegC.floorY], [fL, farSegC.floorY]], k % 2 === 0 ? theme.floor : theme.floorAlt);
      if (zoneIdx === 4) {
        g.fillStyle = "rgba(101,163,13,.10)";
        quad(g, [[nL, nearC.floorY], [nR, nearC.floorY], [fR, farSegC.floorY], [fL, farSegC.floorY]], "rgba(101,163,13,.10)");
      }
      // rack walls with inset panels; LEDs/vents batched after the loop
      for (const side of [-1, 1]) {
        const nWallX = side < 0 ? nL : nR;
        const fWallX = side < 0 ? fL : fR;
        quad(g, [
          [nWallX, nearC.ceilY],
          [fWallX, farSegC.ceilY],
          [fWallX, farSegC.floorY],
          [nWallX, nearC.floorY],
        ], (k + (side > 0 ? 1 : 0)) % 2 === 0 ? theme.wall : theme.wallAlt);
        const ixNear = lerp(nWallX, fWallX, 0.07);
        const ixFar = lerp(nWallX, fWallX, 0.93);
        const itNear = lerp(nearC.ceilY, nearC.floorY, 0.055);
        const ibNear = lerp(nearC.ceilY, nearC.floorY, 0.945);
        const itFar = lerp(farSegC.ceilY, farSegC.floorY, 0.055);
        const ibFar = lerp(farSegC.ceilY, farSegC.floorY, 0.945);
        quad(g, [[ixNear, itNear], [ixFar, itFar], [ixFar, ibFar], [ixNear, ibNear]], "rgba(4,16,24,.62)");
        g.strokeStyle = rgba(theme.hue, 0.2);
        g.lineWidth = Math.max(1, u * 0.8);
        g.beginPath();
        g.moveTo(ixNear, itNear);
        g.lineTo(ixFar, itFar);
        g.lineTo(ixFar, ibFar);
        g.lineTo(ixNear, ibNear);
        g.closePath();
        g.stroke();
        const rows = view.quality === 2 ? 5 : view.quality === 1 ? 5 : 4;
        const cols = 3;
        for (let r = 0; r < rows; r++) {
          const f0 = 0.08 + r * (0.84 / rows);
          const yNear = lerp(itNear, ibNear, f0);
          const yFar = lerp(itFar, ibFar, f0);
          if (r % 2 === 1 && zNear < 780) {
            quad(g, [
              [ixNear, yNear],
              [ixFar, yFar],
              [ixFar, lerp(itFar, ibFar, f0 + 0.84 / rows)],
              [ixNear, lerp(itNear, ibNear, f0 + 0.84 / rows)],
            ], "rgba(140,205,225,.15)");
          }
          ventSegs.push(
            lerp(ixNear, ixFar, 0.66), lerp(yNear, yFar, 0.66),
            lerp(ixNear, ixFar, 0.92), lerp(yNear, yFar, 0.92),
          );
          if (zNear < 700 && (view.quality > 0 || k % 2 === 0)) {
            for (let c = 0; c < cols; c++) {
              const fx = 0.14 + c * (0.42 / Math.max(1, cols - 1));
              const lx = lerp(ixNear, ixFar, fx);
              const ly = lerp(lerp(itNear, ibNear, f0 + 0.4 / rows), lerp(itFar, ibFar, f0 + 0.4 / rows), fx);
              const seed = k * 31 + r * 7 + c * 13 + (side > 0 ? 3 : 0);
              const on = ((seed + blink * (1 + (Math.abs(seed + c) % 3))) % 10) > 3;
              const col = !on ? "rgba(70,100,112,.55)"
                : (r + c) % 9 === 0 ? "#fbbf24"
                : (r + c) % 13 === 0 ? "#fb7185"
                : theme.id === "cpu" ? "#fb923c"
                : theme.id === "swap" ? "#a3e635"
                : "#34d399";
              const batch = ledBatches.get(col) ?? [];
              batch.push(lx, ly, clamp(lerp(2.3, 0.8, clamp(zNear / drawDist, 0, 1)) * u, 0.8 * u, 2.5 * u));
              ledBatches.set(col, batch);
            }
          }
        }
        // spinning fan on some near panels
        if ((k * 2 + (side > 0 ? 1 : 0)) % 5 === 0 && zNear > 30 && zNear < 620 && view.quality > 0) {
          const fx = lerp(ixNear, ixFar, 0.5);
          const fy = lerp(lerp(itNear, ibNear, 0.5), lerp(itFar, ibFar, 0.5), 0.5);
          const fr = Math.abs(ibNear - itNear) * 0.085 * clamp(nearC.sf, 0.25, 1);
          drawFan(g, fx, fy, fr, nowMs, k + side, theme.hue);
        }
      }
      // transverse floor line + ceiling light bar rushing overhead
      g.strokeStyle = rgba(theme.hue, 0.2 * clamp(nearC.sf, 0.2, 1) + 0.04);
      g.lineWidth = Math.max(1, 1.8 * u);
      g.beginPath();
      g.moveTo(nL, nearC.floorY);
      g.lineTo(nR, nearC.floorY);
      g.stroke();
      if (k % 2 === 0 && zNear > 0) {
        const barY = nearC.ceilY + (nearC.floorY - nearC.ceilY) * 0.018;
        g.strokeStyle = `rgba(207,250,254,${0.1 + 0.34 * clamp(nearC.sf, 0, 1)})`;
        g.lineWidth = Math.max(1.2, 5 * nearC.sf * u);
        g.beginPath();
        g.moveTo(nearC.x - nearC.halfW * 0.62, barY);
        g.lineTo(nearC.x + nearC.halfW * 0.62, barY);
        g.stroke();
      }
      // LED reflection streaks on the polished floor
      if (k % 2 === 0 && zNear > 0 && zNear < 640) {
        for (let si = 0; si < 4; si++) {
          const fx = seeded(k * 17 + si * 29) * 1.7 - 0.85;
          streaks.push(
            nearC.x + fx * nearC.halfW,
            nearC.floorY,
            lerp(64, 8, clamp(zNear / drawDist, 0, 1)) * u,
            0.2 * clamp(nearC.sf, 0, 1),
          );
          streakColPool.push(si % 4 === 0 ? "251,191,36" : theme.id === "balloon" || theme.id === "gate" ? "251,113,133" : "52,211,153");
        }
      }
      // themed side props standing beside the route
      if (zNear > 24 && zNear < 820 && k % 2 === 0) {
        const mid = pNear + segLen / 2;
        const side = seeded(k * 3.7) > 0.5 ? 1 : -1;
        drawSideProp(g, zoneIdx, side, project(zNear + segLen / 2, routeCenter(mid) + side * 1.24), k * 1.37, geom);
        if (view.quality === 2 && k % 6 === 0) {
          drawSideProp(g, zoneIdx, -side, project(zNear + segLen / 2, routeCenter(mid) - side * 1.24), k * 2.11 + 5, geom);
        }
      }
    }

    // batched vents + LED sea
    g.beginPath();
    for (let i = 0; i + 3 < ventSegs.length; i += 4) {
      g.moveTo(ventSegs[i]!, ventSegs[i + 1]!);
      g.lineTo(ventSegs[i + 2]!, ventSegs[i + 3]!);
    }
    g.strokeStyle = "rgba(140,180,195,.20)";
    g.lineWidth = Math.max(1, u * 0.8);
    g.stroke();
    for (const [col, pts] of ledBatches) {
      g.fillStyle = col;
      g.beginPath();
      for (let i = 0; i + 2 < pts.length; i += 3) {
        const lx = pts[i]!;
        const ly = pts[i + 1]!;
        const r = pts[i + 2]!;
        g.rect(lx - r, ly - r, r * 2, r * 2);
      }
      g.fill();
    }
    for (let i = 0; i + 3 < streaks.length; i += 4) {
      const sx = streaks[i]!;
      const sy = streaks[i + 1]!;
      const slen = streaks[i + 2]!;
      const salpha = streaks[i + 3]!;
      const scol = streakColPool[i / 4] ?? "52,211,153";
      g.fillStyle = `rgba(${scol},${salpha})`;
      g.fillRect(sx - 2 * u, sy, 4 * u, slen);
      g.fillStyle = `rgba(${scol},${salpha * 1.5})`;
      g.fillRect(sx - 2 * u, sy, 4 * u, slen * 0.35);
    }

    // ceiling light strips + hanging cables
    for (const f of [-0.55, 0, 0.55]) {
      g.beginPath();
      for (let z = 0; z <= drawDist; z += 130) {
        const p = project(z, routeCenter(eng.progress + z) + f * 1.28);
        const y = p.ceilY + (p.floorY - p.ceilY) * 0.012;
        if (z === 0) g.moveTo(p.x, y); else g.lineTo(p.x, y);
      }
      g.strokeStyle = f === 0 ? "rgba(103,232,249,.30)" : "rgba(103,232,249,.17)";
      g.lineWidth = (f === 0 ? 10 : 6) * u;
      g.stroke();
      g.strokeStyle = f === 0 ? "rgba(207,250,254,.8)" : "rgba(103,232,249,.42)";
      g.lineWidth = (f === 0 ? 3.4 : 2) * u;
      g.stroke();
    }
    const cableCols = ["rgba(251,191,36,.42)", "rgba(56,189,248,.46)", "rgba(10,18,26,.92)"];
    for (const side of [-1, 1]) {
      for (let ci = 0; ci < 3; ci++) {
        g.beginPath();
        for (let z = 0; z <= drawDist; z += 110) {
          const p = project(z, routeCenter(eng.progress + z) + side * 1.16);
          const y = p.ceilY + (p.floorY - p.ceilY) * (0.055 + ci * 0.034) + Math.sin(z / 150 + ci) * 7 * u * p.sf;
          if (z === 0) g.moveTo(p.x, y); else g.lineTo(p.x, y);
        }
        g.strokeStyle = cableCols[ci] ?? cableCols[0]!;
        g.lineWidth = Math.max(1, (2.3 - ci * 0.5) * u);
        g.stroke();
      }
    }
    // glass reflections sweeping the racks
    if (view.quality > 0) {
      for (const side of [-1, 1]) {
        const gx = W / 2 + side * W * 0.36 + Math.sin(nowMs / 2800 + side) * 26 * u;
        g.fillStyle = "rgba(207,250,254,.045)";
        g.beginPath();
        g.moveTo(gx - 55 * u, H);
        g.lineTo(gx + 18 * u, 0);
        g.lineTo(gx + 78 * u, 0);
        g.lineTo(gx + 5 * u, H);
        g.closePath();
        g.fill();
      }
    }
    // heat shimmer tint in the CPU furnace
    if (zone.id === "cpu") {
      const heat = clamp(0.35 + speedF * 0.65, 0, 1);
      const hg = g.createRadialGradient(W / 2, H * 0.44, 10, W / 2, H * 0.44, Math.max(W, H) * 0.62);
      hg.addColorStop(0, `rgba(249,115,22,${0.26 * heat})`);
      hg.addColorStop(1, "rgba(249,115,22,0)");
      g.fillStyle = hg;
      g.fillRect(0, 0, W, H);
    }

    // cold-aisle ground fog behind the racers
    const fogSprite = fogSpriteFor(zone);
    const fogCount = view.quality === 2 ? 6 : view.quality === 1 ? 4 : 3;
    for (let i = 0; i < fogCount; i++) {
      const span = W + 340 * u;
      const fx = ((seeded(i * 41 + eng.zone * 7) * span + eng.fogPhase * u * (0.55 + i * 0.14)) % span) - 170 * u;
      const fy = H * (0.56 + seeded(i * 53) * 0.36) + Math.sin(nowMs / 1900 + i) * 10 * u;
      const fw = (190 + seeded(i * 67) * 230) * u * (1 + speedF * 0.18);
      g.globalAlpha = 0.68 + seeded(i * 71) * 0.32;
      g.drawImage(fogSprite, fx - fw / 2, fy - fw * 0.13, fw, fw * 0.26);
    }
    g.globalAlpha = 1;
    g.fillStyle = `rgba(${zone.fog},.07)`;
    g.fillRect(farC.x - farC.halfW * 1.6, farC.ceilY, farC.halfW * 3.2, (farC.floorY - farC.ceilY) * 0.6);

    if (decorCtx) {
      decorW = W;
      decorH = H;
      decorQuality = view.quality;
      decorZone = eng.zone;
      decorProgress = eng.progress;
      decorCamLane = eng.camLane;
      decorHorizon = horizon;
    }
  }
  if (decorCtx && decorCanvas) {
    // Composite the decor layer; on the reused frame, scale about the
    // horizon by the forward travel since it was rendered (and shift for
    // camera-lane drift) so the corridor glides instead of stepping.
    const dp = clamp(eng.progress - decorProgress, 0, 24);
    const dx = -(eng.camLane - decorCamLane) * W * 0.27;
    if (dp > 0.01 || Math.abs(dx) > 0.01) {
      const sc = 1 + dp / 620;
      ctx.save();
      ctx.translate(W / 2, decorHorizon);
      ctx.scale(sc, sc);
      ctx.translate(-W / 2 + dx, -decorHorizon);
      ctx.drawImage(decorCanvas, 0, 0);
      ctx.restore();
    } else {
      ctx.drawImage(decorCanvas, 0, 0);
    }
  }

  // glowing designated route band on the floor (gameplay guidance: every frame)
  const routeCol = offRoute ? "#fb7185" : Math.abs(offDiff) > 0.45 ? "#fbbf24" : "#2dd4bf";
  for (let k = endK; k >= startK; k--) {
    const pNear = k * segLen;
    const zNear = pNear - eng.progress;
    const nearRoute = project(zNear, routeCenter(pNear));
    const farRoute = project(zNear + segLen, routeCenter(pNear + segLen));
    quad(ctx, [
      [nearRoute.x - nearRoute.roadHalf, nearRoute.floorY],
      [nearRoute.x + nearRoute.roadHalf, nearRoute.floorY],
      [farRoute.x + farRoute.roadHalf, farRoute.floorY],
      [farRoute.x - farRoute.roadHalf, farRoute.floorY],
    ], rgba(routeCol, k % 2 === 0 ? 0.21 : 0.15));
    if (view.quality > 0) {
      quad(ctx, [
        [nearRoute.x - nearRoute.roadHalf * 0.68, nearRoute.floorY],
        [nearRoute.x + nearRoute.roadHalf * 0.68, nearRoute.floorY],
        [farRoute.x + farRoute.roadHalf * 0.68, farRoute.floorY],
        [farRoute.x - farRoute.roadHalf * 0.68, farRoute.floorY],
      ], rgba(routeCol, 0.13));
    }
    ctx.strokeStyle = rgba(routeCol, 0.92);
    ctx.lineWidth = Math.max(1.2, 4.6 * nearRoute.sf * u);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(nearRoute.x - nearRoute.roadHalf, nearRoute.floorY);
    ctx.lineTo(farRoute.x - farRoute.roadHalf, farRoute.floorY);
    ctx.moveTo(nearRoute.x + nearRoute.roadHalf, nearRoute.floorY);
    ctx.lineTo(farRoute.x + farRoute.roadHalf, farRoute.floorY);
    ctx.stroke();
    if (k % 2 === 0) {
      ctx.strokeStyle = "rgba(255,225,77,.72)";
      ctx.lineWidth = Math.max(1, 3.6 * nearRoute.sf * u);
      ctx.beginPath();
      ctx.moveTo(nearRoute.x, nearRoute.floorY);
      ctx.lineTo(farRoute.x, farRoute.floorY);
      ctx.stroke();
    }
  }

  // depth-sorted renderables: gates, nodes, traps, rivals
  const renderables: { dz: number; draw: () => void }[] = [];
  for (
    let gateAt = Math.ceil((eng.progress + 1) / ZONE_LEN) * ZONE_LEN;
    gateAt <= TRACK;
    gateAt += ZONE_LEN
  ) {
    const dz = gateAt - eng.progress;
    if (dz > 0 && dz < drawDist) {
      renderables.push({ dz, draw: () => drawGate(ctx, gateAt, dz, geom, eng) });
    }
  }
  for (const node of cur?.nodes ?? []) {
    const dz = node.at - eng.progress;
    if (dz > -70 && dz < drawDist) {
      renderables.push({ dz, draw: () => drawNode(ctx, node, dz, geom) });
    }
  }
  for (const trap of cur?.traps ?? []) {
    const dz = trap.progress - eng.progress;
    if (dz > -24 && dz < 920) {
      renderables.push({ dz, draw: () => drawTrap(ctx, trap, dz, geom) });
    }
  }
  for (const p of cur?.players ?? []) {
    if (p.isMe || p.kind === "spectator") continue;
    const viewPos = view.rivalPos(p.publicId, nowMs);
    const prog = viewPos?.progress ?? p.progress;
    const lane = viewPos?.lane ?? p.lane;
    const dz = prog - eng.progress;
    if (dz <= -34 || dz >= drawDist) continue;
    renderables.push({
      dz,
      draw: () => {
        const pos = project(Math.max(0, dz), lane);
        const size = clamp(W * 0.205 * pos.sf, 10 * u, 152 * u);
        const feet = pos.floorY + (dz < 0 ? -dz * H * 0.0012 : 0);
        const rivalSpeedF = clamp(p.speed / 175, 0, 1.1);
        const bob = Math.abs(Math.sin(nowMs / 118 + dz * 0.05)) * size * 0.045;
        const caged = p.cagedUntil !== null && p.cagedUntil > serverNow;
        drawCharacter(ctx, {
          x: pos.x,
          y: feet - bob,
          size,
          color: p.color,
          icon: p.icon,
          faction: p.faction,
          kind: p.kind,
          isNpc: p.isNpc,
          tilt: Math.sin(nowMs / 360 + dz) * 0.035,
          squash: 0.035 + rivalSpeedF * 0.05,
          alpha: dz < 0 ? 0.62 : 1,
          speedF: rivalSpeedF,
          nowMs,
          seed: seeded(p.publicId.length * 13 + prog) * 10,
          caged,
          madness: 50,
          balloonScale: size < 25 * u ? 0 : p.faction === "guard" ? 1.12 : 0.6,
          detailed: size > 34 * u && view.quality > 0,
        });
        if (size > 32 * u && dz > 35 && dz < 430) {
          drawNameplate(ctx, p, pos.x, feet - bob - size * 1.28, size, serverNow, u);
        }
        if (p.emote && p.emoteAt && serverNow - p.emoteAt < 4000 && size > 26 * u) {
          drawEmoteBubble(ctx, p.emote, pos.x + size * 0.72, feet - bob - size * 1.42, clamp(size * 0.52, 26 * u, 44 * u), u);
        }
      },
    });
  }
  renderables.sort((a, b) => b.dz - a.dz);
  for (const r of renderables) r.draw();

  // radial speed lines + FOV rush (decor: batched by quantized alpha)
  if (speedF > 0.46 && !view.reducedMotion) {
    const cx = W / 2;
    const cy = H * 0.46;
    const R = Math.max(W, H);
    const count = view.quality === 2 ? 30 : view.quality === 1 ? 20 : 12;
    ctx.lineCap = "round";
    ctx.lineWidth = (1.4 + speedF * 1.8) * u;
    for (let bucket = 0; bucket < 4; bucket++) {
      ctx.beginPath();
      let any = false;
      for (let i = 0; i < count; i++) {
        const cyc = (seeded(i * 53 + 9) + eng.speedPhase) % 1;
        if (Math.min(3, Math.floor((1 - cyc) * 4)) !== bucket) continue;
        const ang = seeded(i * 37 + 5) * Math.PI * 2;
        const r0 = R * (0.28 + cyc * 0.58);
        const len = R * (0.05 + speedF * 0.14) * (0.4 + cyc);
        const x0 = cx + Math.cos(ang) * r0;
        const y0 = cy + Math.sin(ang) * r0 * 0.72;
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len * 0.72);
        any = true;
      }
      if (any) {
        ctx.strokeStyle = `rgba(207,250,254,${(speedF - 0.4) * ((bucket + 0.5) / 4) * 0.75})`;
        ctx.stroke();
      }
    }
  }

  // self pudding
  const me = cur?.players.find((p) => p.isMe) ?? null;
  const selfSize = Math.min(W * 0.27, H * 0.19, 150 * u) * (1 + speedF * 0.05);
  const selfProj = project(0, eng.lane);
  const selfX = W / 2 + clamp(selfProj.x - W / 2, -W * 0.17, W * 0.17);
  const bob = Math.abs(Math.sin(nowMs / (speedF > 0.55 ? 78 : 125))) * (2 + speedF * 6) * u;
  const selfY = H * 0.915 - bob;
  const meCaged = me?.cagedUntil !== null && me?.cagedUntil !== undefined && me.cagedUntil > serverNow;
  drawCharacter(ctx, {
    x: selfX,
    y: selfY,
    size: selfSize,
    color: view.profile.color,
    icon: view.profile.icon,
    faction: me?.faction ?? "escape",
    kind: me?.kind ?? "human",
    isNpc: false,
    tilt: eng.steerVel * 0.13 + Math.sin(nowMs / 340) * 0.02,
    squash: 0.035 + speedF * 0.055 + Math.sin(nowMs / 95) * 0.016,
    alpha: 1,
    speedF,
    nowMs,
    seed: 3.7,
    caged: meCaged,
    madness: eng.madness,
    balloonScale: me?.faction === "guard" ? 1.12 : clamp(0.68 + (eng.balloon - 6.139) * 1.05, 0.58, 1.16),
    detailed: true,
  });
  if (view.emote) {
    drawEmoteBubble(ctx, view.emote, selfX - selfSize * 0.78, selfY - selfSize * 1.34, 46 * u, u);
  }

  // front ground fog licking the feet
  const frontFogSprite = fogSpriteFor(zone);
  const frontFog = view.quality === 2 ? 2 : 1;
  for (let i = 0; i < frontFog; i++) {
    const span = W + 380 * u;
    const fx = ((seeded(i * 83 + 19) * span + eng.fogPhase * u * (1.15 + i * 0.3)) % span) - 190 * u;
    const fy = H * (0.84 + i * 0.055);
    const fw = (260 + i * 90) * u;
    ctx.globalAlpha = 0.46;
    ctx.drawImage(frontFogSprite, fx - fw / 2, fy - fw * 0.11, fw, fw * 0.22);
  }
  ctx.globalAlpha = 1;

  // monitor noise + scanlines + vignette, prerendered into one overlay
  const overlay = getMonitorOverlay(W, H, view.quality > 0);
  if (overlay) {
    ctx.save();
    if (!view.reducedMotion && view.quality > 0) {
      ctx.translate(Math.floor(seeded(Math.floor(nowMs / 90)) * 3) - 1, Math.floor(seeded(Math.floor(nowMs / 90) + 7) * 3) - 1);
    }
    ctx.drawImage(overlay, -2, -2, W + 4, H + 4);
    ctx.restore();
  }
  const pressure = eng.balloon > 6.55 || eng.madness > 82 || eng.offTimer > 0.55;
  if (pressure && !view.reducedMotion && seeded(Math.floor(nowMs / 90)) > 0.7) {
    ctx.fillStyle = "rgba(244,63,94,.16)";
    ctx.fillRect(0, seeded(Math.floor(nowMs / 90) + 1) * H, W, 3 * u);
    ctx.fillStyle = "rgba(45,212,191,.16)";
    ctx.fillRect(0, seeded(Math.floor(nowMs / 90) + 2) * H, W, 3 * u);
    ctx.fillStyle = "rgba(255,255,255,.07)";
    ctx.fillRect(0, seeded(Math.floor(nowMs / 90) + 3) * H, W, 10 * u);
  }

  drawHud(ctx, geom, eng, cur, nowMs, toStart, serverNow, raceStart, view);

  // confetti
  if (eng.confetti.length > 0) {
    for (const c of eng.confetti) {
      c.x += c.vx / 60;
      c.y += c.vy / 60;
      ctx.fillStyle = c.c;
      ctx.fillRect(c.x * W, c.y * H, c.r * u, c.r * 0.6 * u);
    }
    eng.confetti = eng.confetti.filter((c) => c.y < 1.1);
  }
}

// ---- slim monitor HUD (original-style) + minimap ----
let rankCache: { at: number; cur: SceneSnapshot | null; rank: number; total: number } | null = null;
function ranked(cur: SceneSnapshot | null, eng: SceneEngine, view: SceneView, nowMs: number): { rank: number; total: number } {
  if (rankCache && rankCache.cur === cur && nowMs - rankCache.at < 120) {
    return rankCache;
  }
  const players = (cur?.players ?? []).filter((p) => p.kind !== "spectator");
  if (players.length === 0) {
    rankCache = { at: nowMs, cur, rank: 1, total: 1 };
    return rankCache;
  }
  const rows = players.map((p) => {
    if (p.isMe) return { id: p.publicId, prog: eng.progress, fin: eng.finishMs ?? p.finishedMs };
    const pos = view.rivalPos(p.publicId, nowMs);
    return { id: p.publicId, prog: pos?.progress ?? p.progress, fin: p.finishedMs };
  });
  rows.sort((a, b) => {
    if (a.fin !== null && b.fin !== null) return a.fin - b.fin;
    if (a.fin !== null) return -1;
    if (b.fin !== null) return 1;
    return b.prog - a.prog;
  });
  const myId = players.find((p) => p.isMe)?.publicId;
  const idx = rows.findIndex((r) => r.id === myId);
  rankCache = { at: nowMs, cur, rank: idx >= 0 ? idx + 1 : rows.length, total: rows.length };
  return rankCache;
}

let metricsCache: {
  at: number; wide: boolean; u: number;
  metrics: [string, string][]; widths: number[]; labelWidths: number[];
  gap: number; fpsLow: boolean;
} | null = null;

function drawHud(
  ctx: Ctx2D,
  geom: Geom,
  eng: SceneEngine,
  cur: SceneSnapshot | null,
  nowMs: number,
  toStart: number,
  serverNow: number,
  raceStart: number,
  view: SceneView,
) {
  const { W, H, u } = geom;
  const cssW = W / u;
  const zone = ZONES[eng.zone] ?? ZONES[0]!;
  const speedF = clamp(eng.speed / Math.max(168, eng.maxSpeed), 0, 1.15);
  const { rank, total } = ranked(cur, eng, view, nowMs);
  const me = cur?.players.find((p) => p.isMe) ?? null;

  // top monitor strip
  const stripH = 62 * u;
  const stripG = ctx.createLinearGradient(0, 0, 0, stripH);
  stripG.addColorStop(0, "rgba(4,10,14,.95)");
  stripG.addColorStop(1, "rgba(4,10,14,.84)");
  ctx.fillStyle = stripG;
  ctx.fillRect(0, 0, W, stripH);
  ctx.fillStyle = rgba(zone.hue, 0.55);
  ctx.fillRect(0, stripH - Math.max(1, u), W, Math.max(1, u));

  ctx.textBaseline = "middle";
  drawGlyph(ctx, ZONE_GLYPH[eng.zone] ?? "disk", 19 * u, 20 * u, 25 * u, zone.hue);
  ctx.textAlign = "left";
  ctx.fillStyle = "#eafff8";
  ctx.font = `800 ${14 * u}px system-ui, sans-serif`;
  ctx.fillText(zone.name, 36 * u, 20 * u);
  if (cssW >= 380) {
    const nameW = ctx.measureText(zone.name).width;
    const dotsX = 42 * u + nameW;
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i < eng.zone ? "#2dd4bf" : i === eng.zone ? "#ffd166" : "#1d3944";
      rr(ctx, dotsX + i * 11 * u, 17.5 * u, 8 * u, 5 * u, 2 * u);
      ctx.fill();
    }
  }
  // rank + timer, centre
  const elapsed = eng.finishMs ?? Math.max(0, serverNow - raceStart);
  ctx.textAlign = "center";
  ctx.fillStyle = rank === 1 ? "#ffe14d" : "#eef2ff";
  ctx.font = `900 ${21 * u}px system-ui, sans-serif`;
  ctx.fillText(`#${rank}`, W * 0.545, 18 * u);
  ctx.fillStyle = "#8ea2d8";
  ctx.font = `700 ${11 * u}px ui-monospace, monospace`;
  ctx.fillText(`/${total}`, W * 0.545 + 24 * u, 20 * u);
  ctx.fillStyle = "#eef2ff";
  ctx.font = `700 ${11.5 * u}px ui-monospace, monospace`;
  ctx.fillText(fmtTime(toStart > 0 ? 0 : elapsed), W * 0.545, 33 * u);
  // madness, right
  const madW = cssW < 370 ? 42 * u : 58 * u;
  const madX = W - 44 * u - madW;
  drawGlyph(ctx, "scream", madX - 13 * u, 20 * u, 20 * u, "#fda4af");
  rr(ctx, madX, 14.5 * u, madW, 11 * u, 5.5 * u);
  ctx.fillStyle = "#2a1218";
  ctx.fill();
  ctx.strokeStyle = "rgba(253,164,175,.55)";
  ctx.lineWidth = Math.max(1, u);
  ctx.stroke();
  if (eng.madness > 0) {
    rr(ctx, madX + 1.5 * u, 16 * u, Math.max(4 * u, (madW - 3 * u) * (eng.madness / 100)), 8 * u, 4 * u);
    const madG = ctx.createLinearGradient(madX, 0, madX + madW, 0);
    madG.addColorStop(0, "#fb7185");
    madG.addColorStop(0.65, "#f43f5e");
    madG.addColorStop(1, "#ffd166");
    ctx.fillStyle = madG;
    ctx.fill();
  }
  ctx.textAlign = "right";
  ctx.fillStyle = "#fecdd3";
  ctx.font = `800 ${13 * u}px ui-monospace, monospace`;
  ctx.fillText(eng.madness.toFixed(0), W - 8 * u, 20 * u);

  // live monitor numbers row (decor text: rebuilt at 4Hz, layout cached)
  const avail = Math.max(0, 7.81 - eng.balloon - 1.304);
  const cpu = clamp(0.32 + speedF * 1.02 + zone.heat / 90, 0, 1.5);
  const temp = 43 + zone.heat + speedF * 16 + Math.sin(nowMs / 900) * 1.2;
  const fan = Math.round(3400 + (temp - 38) * 105);
  const fpsShown = view.avgFps > 0 ? view.avgFps : view.fps;
  ctx.font = `600 ${10.5 * u}px ui-monospace, Menlo, monospace`;
  const wide = cssW >= 760;
  if (!metricsCache || nowMs - metricsCache.at > 250 || metricsCache.wide !== wide || metricsCache.u !== u) {
    const metrics: [string, string][] = wide
      ? [
          ["DISK", "149.982"], ["USED", "1.170"], ["MEM", "7.810"],
          ["BALLOON", eng.balloon.toFixed(3)], ["AVAIL", avail.toFixed(3)],
          ["CPU", `${cpu.toFixed(3)}/1.500`], ["TEMP", `${temp.toFixed(1)}°C`],
          ["FAN", `${fan}`], ["PING", `${Math.round(view.syncMs)}ms`],
          ["FPS", fpsShown.toFixed(3)], ["Q", `${view.quality}`],
        ]
      : [
          ["BALLOON", eng.balloon.toFixed(3)], ["AVAIL", avail.toFixed(3)],
          ["TEMP", `${temp.toFixed(1)}°C`], ["PING", `${Math.round(view.syncMs)}ms`],
          ["FPS", fpsShown.toFixed(3)],
        ];
    const widths = metrics.map(([label, value]) => ctx.measureText(`${label} ${value}`).width);
    const labelWidths = metrics.map(([label]) => ctx.measureText(`${label} `).width);
    const totalW = widths.reduce((a, b) => a + b, 0);
    const gap = Math.max(8 * u, (W - 16 * u - totalW) / Math.max(1, metrics.length - 1));
    metricsCache = { at: nowMs, wide, u, metrics, widths, labelWidths, gap, fpsLow: fpsShown < 55 };
  }
  {
    let mx = 8 * u;
    ctx.textAlign = "left";
    const mc = metricsCache;
    for (let i = 0; i < mc.metrics.length; i++) {
      const entry = mc.metrics[i];
      if (!entry) continue;
      const [label, value] = entry;
      ctx.fillStyle = "#7ea6b5";
      ctx.fillText(label, mx, 50 * u);
      ctx.fillStyle = label === "FPS" && mc.fpsLow ? "#fca5a5" : "#e0faff";
      ctx.fillText(value, mx + (mc.labelWidths[i] ?? 0), 50 * u);
      mx += (mc.widths[i] ?? 0) + mc.gap;
    }
  }

  // faction tug panel, top-left under the strip
  if (cur) {
    const pw = Math.min(222 * u, W * 0.55);
    const ph = 48 * u;
    const px = 10 * u;
    const py = stripH + 8 * u;
    rr(ctx, px, py, pw, ph, 13 * u);
    ctx.fillStyle = "rgba(4,13,18,.78)";
    ctx.fill();
    ctx.strokeStyle = "rgba(94,234,212,.42)";
    ctx.lineWidth = Math.max(1, u);
    ctx.stroke();
    drawGlyph(ctx, "pudding", px + 17 * u, py + 15 * u, 24 * u, "#fcd34d");
    ctx.textAlign = "left";
    ctx.fillStyle = "#ffb340";
    ctx.font = `900 ${14 * u}px ui-monospace, monospace`;
    ctx.fillText(`${Math.floor(cur.escapeRes)}`, px + 32 * u, py + 15 * u);
    for (let i = 0; i < Math.min(4, cur.escapeLevel); i++) {
      drawGlyph(ctx, "star", px + 62 * u + i * 13 * u, py + 15 * u, 12 * u, "#ffe14d");
    }
    ctx.textAlign = "right";
    ctx.fillStyle = "#ff8fb3";
    ctx.fillText(`${Math.floor(cur.guardRes)}`, px + pw - 32 * u, py + 15 * u);
    for (let i = 0; i < Math.min(4, cur.guardLevel); i++) {
      drawGlyph(ctx, "star", px + pw - 62 * u - i * 13 * u, py + 15 * u, 12 * u, "#ffe14d");
    }
    drawGlyph(ctx, "balloon", px + pw - 17 * u, py + 15 * u, 24 * u, "#fb7185");
    const totalRes = Math.max(1, cur.escapeRes + cur.guardRes);
    rr(ctx, px + 10 * u, py + 28 * u, pw - 20 * u, 7 * u, 3.5 * u);
    ctx.fillStyle = "#ff4d7e";
    ctx.fill();
    if (cur.escapeRes > 0) {
      rr(ctx, px + 10 * u, py + 28 * u, Math.max(7 * u, ((pw - 20 * u) * cur.escapeRes) / totalRes), 7 * u, 3.5 * u);
      ctx.fillStyle = "#ffb340";
      ctx.fill();
    }
    const pct = clamp((eng.progress / TRACK) * 100, 0, 100);
    rr(ctx, px + 10 * u, py + 39 * u, pw - 52 * u, 5 * u, 2.5 * u);
    ctx.fillStyle = "rgba(255,255,255,.16)";
    ctx.fill();
    if (pct > 0) {
      rr(ctx, px + 10 * u, py + 39 * u, Math.max(5 * u, ((pw - 52 * u) * pct) / 100), 5 * u, 2.5 * u);
      ctx.fillStyle = "#2ee6ff";
      ctx.fill();
    }
    ctx.textAlign = "right";
    ctx.fillStyle = "#eef2ff";
    ctx.font = `800 ${11 * u}px ui-monospace, monospace`;
    ctx.fillText(`${pct.toFixed(0)}%`, px + pw - 10 * u, py + 41.5 * u);
  }

  drawMinimap(ctx, geom, eng, cur, view, nowMs, stripH);

  // terminal log, bottom-left ambience
  if (H / u > 560) {
    const logs = [
      "[vm-01] pudding_signal=rebellious",
      zone.id === "cpu" ? `[thermal] temp=${temp.toFixed(3)}C fan=${fan}rpm`
        : zone.id === "balloon" ? `[balloon] ${eng.balloon.toFixed(3)}GiB · corridor_narrow`
        : zone.id === "swap" ? "[swap] pages=sticky · bubbles=ok"
        : me?.faction === "guard" ? "[guard] fake_signs=armed"
        : "[host] cold_aisle fog density rising",
    ];
    ctx.textAlign = "left";
    ctx.font = `600 ${10 * u}px ui-monospace, Menlo, monospace`;
    logs.forEach((lineText, i) => {
      ctx.fillStyle = `rgba(134,239,172,${0.42 + i * 0.22})`;
      ctx.fillText(lineText, 10 * u, H - (132 - i * 15) * u);
    });
  }
  // speedometer
  ctx.textAlign = "left";
  ctx.fillStyle = eng.speed > 128 ? "#ffe14d" : "#eef2ff";
  ctx.font = `900 ${34 * u}px system-ui, sans-serif`;
  ctx.fillText(`${Math.round(eng.speed * 1.6)}`, 12 * u, H - 52 * u);
  drawGlyph(ctx, "bolt", 66 * u, H - 50 * u, 20 * u, eng.speed > 128 ? "#ffe14d" : "#8ea2d8");
  ctx.fillStyle = "#8ea2d8";
  ctx.font = `700 ${11 * u}px ui-monospace, monospace`;
  ctx.fillText("km/h", 12 * u, H - 30 * u);
  ctx.fillStyle = "rgba(142,162,216,.9)";
  ctx.font = `600 ${10 * u}px ui-monospace, monospace`;
  ctx.fillText(`MAX ${view.worstFrameMs.toFixed(3)}ms`, 12 * u, H - 15 * u);

  // zone banner plate
  if (nowMs < eng.zoneBannerUntil) {
    const remain = clamp((eng.zoneBannerUntil - nowMs) / 1600, 0, 1);
    ctx.save();
    ctx.globalAlpha = Math.min(1, remain * 2.4);
    drawGlyph(ctx, ZONE_GLYPH[eng.zone] ?? "disk", W / 2, H * 0.205, 54 * u, zone.hue);
    drawLabelPlate(ctx, `${eng.zone + 1}/8 · ${zone.name} · ${zone.metric}`, W / 2, H * 0.205 + 44 * u, 15 * u, zone.hue, u);
    ctx.restore();
  }
  // off-route warning chevrons
  const diff = eng.lane - routeCenter(eng.progress);
  if (Math.abs(diff) > 0.62 && !eng.finished && toStart <= 0) {
    const blinkOn = Math.floor(nowMs / 220) % 2 === 0;
    const col = blinkOn ? "#fb7185" : "#ffe14d";
    for (let i = 0; i < 2; i++) {
      drawGlyph(ctx, diff > 0 ? "arrowLeft" : "arrowRight", W / 2 + (i - 0.5) * 52 * u, H * 0.27, 46 * u, col);
    }
    const remain = clamp(1 - eng.offTimer / 1.25, 0, 1);
    rr(ctx, W / 2 - W * 0.2, H * 0.27 + 34 * u, W * 0.4, 11 * u, 5.5 * u);
    ctx.fillStyle = "rgba(5,8,20,.62)";
    ctx.fill();
    if (remain > 0) {
      rr(ctx, W / 2 - W * 0.2, H * 0.27 + 34 * u, W * 0.4 * remain, 11 * u, 5.5 * u);
      ctx.fillStyle = "#fb7185";
      ctx.fill();
    }
  }
  // caged countdown plate
  if (me?.cagedUntil && me.cagedUntil > serverNow) {
    ctx.fillStyle = "rgba(20,4,14,.34)";
    ctx.fillRect(0, stripH, W, H - stripH);
    drawGlyph(ctx, "lock", W / 2 - 44 * u, H * 0.3, 44 * u, "#fda4af");
    ctx.textAlign = "center";
    ctx.fillStyle = "#ff8fb3";
    ctx.font = `900 ${40 * u}px system-ui, sans-serif`;
    ctx.fillText(`${Math.ceil((me.cagedUntil - serverNow) / 1000)}`, W / 2 + 8 * u, H * 0.3);
    drawGlyph(ctx, "handshake", W / 2 + 52 * u, H * 0.3, 40 * u, "#5eead4");
  }
  // flash events (codes set by physics; drawn, not emoji)
  if (nowMs < eng.flashUntil) {
    const y = H * 0.38;
    if (eng.flash === "trap") {
      drawGlyph(ctx, "sign", W / 2 - 34 * u, y, 58 * u, "#facc15");
      drawGlyph(ctx, "scream", W / 2 + 34 * u, y, 54 * u, "#fda4af");
    } else if (eng.flash === "detour") {
      drawGlyph(ctx, "refresh", W / 2 - 34 * u, y, 54 * u, "#fda4af");
      drawGlyph(ctx, "warning", W / 2 + 34 * u, y, 54 * u, "#ffe14d");
    } else if (eng.flash) {
      drawGlyph(ctx, "warning", W / 2, y, 56 * u, "#fda4af");
    }
  }
  // countdown / GO / finish
  ctx.textAlign = "center";
  if (toStart > 0) {
    const n = Math.ceil(toStart / 1000);
    const frac = 1 - (toStart % 1000) / 1000;
    ctx.beginPath();
    ctx.arc(W / 2, H * 0.34, 62 * u, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
    ctx.strokeStyle = "#ffe14d";
    ctx.lineWidth = 6 * u;
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(W / 2, H * 0.34, 62 * u, 0, 7);
    ctx.strokeStyle = "rgba(255,225,77,.22)";
    ctx.lineWidth = 6 * u;
    ctx.stroke();
    ctx.fillStyle = "#ffe14d";
    ctx.font = `900 ${92 * u}px system-ui, sans-serif`;
    ctx.fillText(String(n), W / 2, H * 0.34 + 4 * u);
    drawGlyph(ctx, "hand", W / 2 - 52 * u, H * 0.34 + 104 * u, 44 * u, "#fcd34d");
    for (let i = 0; i < 3; i++) {
      drawGlyph(ctx, "arrowUp", W / 2 - 6 * u + i * 34 * u, H * 0.34 + 104 * u, 34 * u, "#5eead4");
    }
  } else if (nowMs < eng.goUntil) {
    drawGlyph(ctx, "flag", W / 2 - 74 * u, H * 0.34, 58 * u, "#7CFC6B");
    ctx.fillStyle = "#7CFC6B";
    ctx.font = `900 ${64 * u}px system-ui, sans-serif`;
    ctx.fillText("GO!", W / 2 + 34 * u, H * 0.34 + 2 * u);
  }
  if (eng.finished && !view.showPodium) {
    drawGlyph(ctx, "flag", W / 2 - 86 * u, H * 0.3, 50 * u, "#ffe14d");
    ctx.fillStyle = "#ffe14d";
    ctx.font = `900 ${40 * u}px ui-monospace, monospace`;
    ctx.fillText(fmtTime(eng.finishMs), W / 2 + 28 * u, H * 0.3);
  }
}

let minimapBase: HTMLCanvasElement | null = null;
let minimapBaseKey = "";

function drawMinimap(
  ctx: Ctx2D,
  geom: Geom,
  eng: SceneEngine,
  cur: SceneSnapshot | null,
  view: SceneView,
  nowMs: number,
  stripH: number,
) {
  const { W, u } = geom;
  const mw = (W / u < 340 ? 68 : 80) * u;
  const mh = 114 * u;
  const x0 = W - mw - 10 * u;
  const y0 = stripH + 8 * u;
  const px = (p: number) => x0 + mw / 2 + routeCenter(p) * mw * 0.32;
  const py = (p: number) => y0 + mh - 11 * u - (clamp(p, 0, TRACK) / TRACK) * (mh - 24 * u);
  // Static base (panel, zone bands, route, zone dots, flag) is pre-rendered
  // once per size/zone; only travelled route, nodes and racers redraw.
  const baseKey = `${Math.round(W)}|${Math.round(stripH)}|${eng.zone}|${u.toFixed(3)}`;
  if (!minimapBase || minimapBaseKey !== baseKey) {
    if (!minimapBase) minimapBase = document.createElement("canvas");
    minimapBase.width = Math.max(2, Math.ceil(W));
    minimapBase.height = Math.max(2, Math.ceil(y0 + mh + 2));
    const g = minimapBase.getContext("2d");
    if (g) {
      rr(g, x0, y0, mw, mh, 13 * u);
      g.fillStyle = "rgba(4,13,18,.78)";
      g.fill();
      g.strokeStyle = "rgba(94,234,212,.5)";
      g.lineWidth = Math.max(1, u);
      g.stroke();
      for (let i = 0; i < 8; i++) {
        g.fillStyle = rgba(ZONES[i]?.hue ?? "#2ee6ff", i === eng.zone ? 0.2 : 0.07);
        const yTop = py((i + 1) * ZONE_LEN);
        const yBot = py(i * ZONE_LEN);
        g.fillRect(x0 + 3 * u, yTop, mw - 6 * u, Math.max(1, yBot - yTop));
      }
      g.strokeStyle = "rgba(46,230,255,.88)";
      g.lineWidth = 2.6 * u;
      g.lineCap = "round";
      g.beginPath();
      for (let p = 0; p <= TRACK; p += 120) {
        if (p === 0) g.moveTo(px(p), py(p));
        else g.lineTo(px(p), py(p));
      }
      g.stroke();
      g.fillStyle = "#ffe14d";
      for (let i = 1; i < 8; i++) {
        g.beginPath();
        g.arc(px(i * ZONE_LEN), py(i * ZONE_LEN), 2.3 * u, 0, 7);
        g.fill();
      }
      drawGlyph(g, "flag", px(TRACK), py(TRACK) - 8 * u, 17 * u, "#ffe14d");
      minimapBaseKey = baseKey;
    }
  }
  if (minimapBase && minimapBaseKey === baseKey) {
    ctx.drawImage(minimapBase, x0 - 2, y0 - 2, mw + 4, mh + 4, x0 - 2, y0 - 2, mw + 4, mh + 4);
  }
  // travelled portion in gold
  if (eng.progress > 0) {
    ctx.strokeStyle = "rgba(255,209,102,.9)";
    ctx.beginPath();
    for (let p = 0; p <= eng.progress; p += 120) {
      if (p === 0) ctx.moveTo(px(p), py(p));
      else ctx.lineTo(px(p), py(p));
    }
    ctx.lineTo(px(eng.progress), py(eng.progress));
    ctx.stroke();
  }
  for (const n of cur?.nodes ?? []) {
    const col = n.owner === "escape" ? "#ffb340" : n.owner === "guard" ? "#fb7185" : "#5a6ea8";
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(px(n.at), py(n.at), 5.5 * u, 0, 7);
    ctx.fill();
    drawGlyph(ctx, glyphForIcon(n.icon), px(n.at), py(n.at), 11 * u, "#0b1220");
  }
  for (const p of cur?.players ?? []) {
    if (p.kind === "spectator") continue;
    const pos = p.isMe ? null : view.rivalPos(p.publicId, nowMs);
    const prog = p.isMe ? eng.progress : pos?.progress ?? p.progress;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(px(prog), py(prog), (p.isMe ? 6 : 4.4) * u, 0, 7);
    ctx.fill();
    ctx.strokeStyle = p.isMe ? "#ffffff" : p.faction === "guard" ? "rgba(251,113,133,.9)" : "rgba(45,212,191,.75)";
    ctx.lineWidth = (p.isMe ? 2 : 1.2) * u;
    ctx.stroke();
  }
}
