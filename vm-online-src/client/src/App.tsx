// 布丁 VM 大逃亡 Online — icon-first multiplayer pudding escape race.
// Guest play, no login: anonymous guestId + profile + best time in localStorage.
// Sync: position batch ~3x/sec via updatePos (returns snapshot), interpolated
// rendering of rivals between snapshots. Procedural datacenter Canvas scene
// (scene.ts) with batched LEDs, pre-rendered fog/noise, adaptive DPR/quality.
import { useCallback, useEffect, useRef, useState } from "react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import {
  BalloonMascot,
  Glyph,
  PuddingMascot,
  ZONE_GLYPHS,
  emoteGlyph,
  nodeGlyph,
  profileGlyph,
  type GlyphName,
} from "./Glyph";
import { TRACK, ZONE_LEN, ZONES, drawRaceScene, routeCenter } from "./scene";

const FIELDS = actionFields<typeof Actions>();

type Snapshot = ApiResponse<typeof api, "getRoom">;
type Player = Snapshot["players"][number];

const COLORS = ["#ffb340", "#ff4d7e", "#2ee6ff", "#7CFC6B", "#b78bff", "#ff7847", "#4da3ff", "#ffe14d"] as const;
const ICONS = ["🍮", "🐱", "🐶", "🐰", "🦊", "🐼", "🐸", "🦄", "🐙", "🤖"] as const;
const EMOTES = ["😂", "😱", "🔥", "👏", "🆘", "🤝", "🎉", "🏳️"] as const;
function fmtTime(ms: number | null): string {
  if (ms === null) return "—";
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const milli = Math.floor(ms % 1000);
  return `${m}:${String(s).padStart(2, "0")}.${String(milli).padStart(3, "0")}`;
}
function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode */
  }
}
function newGuestId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `g-${Date.now().toString(36)}-${rand}`;
}

interface Engine {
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
  started: boolean;
  confetti: { x: number; y: number; vx: number; vy: number; c: string; r: number }[];
  trapCooldownUntil: number;
  maxSpeed: number;
  lastInputAt: number;
  // visual-only scene state (camera lag, fog/speed-line phase)
  camLane: number;
  lastDrawAt: number;
  fogPhase: number;
  speedPhase: number;
}
function freshEngine(): Engine {
  return {
    progress: 0, lane: routeCenter(0), speed: 0, balloon: 6.139, madness: 50,
    offTimer: 0, steerVel: 0, zone: 0, finished: false, finishMs: null,
    flash: "", flashUntil: 0, zoneBannerUntil: 0, goUntil: 0, started: false,
    confetti: [], trapCooldownUntil: 0, maxSpeed: 175, lastInputAt: 0,
    camLane: routeCenter(0), lastDrawAt: 0, fogPhase: 0, speedPhase: 0,
  };
}

interface RivalView { p0: number; p1: number; l0: number; l1: number; t0: number; t1: number; speed: number }

// Small hand-drawn markers shared by lobby / podium / spectator / leaderboard.
function Medal({ rank }: { rank: number }) {
  if (rank > 3) return <span className="tabular-nums">#{rank}</span>;
  const colors = ["text-[#ffd166]", "text-[#cbd5e1]", "text-[#f59e0b]"];
  return (
    <span className={`relative inline-flex h-8 w-8 items-center justify-center ${colors[rank - 1] ?? ""}`} aria-label={`rank ${rank}`}>
      <Glyph name="medal" className="h-8 w-8" />
      <span className="absolute bottom-0.5 text-[10px] font-black text-black">{rank}</span>
    </span>
  );
}
function Stars({ level }: { level: number }) {
  return (
    <span className="inline-flex items-center gap-0.5 text-[#ffe14d]" aria-label={`level ${level}`}>
      {Array.from({ length: Math.min(4, Math.max(0, level)) }).map((_, i) => (
        <Glyph key={i} name="star" className="h-4 w-4" />
      ))}
    </span>
  );
}
function FactionMark({ faction, className = "h-6 w-6" }: { faction: string; className?: string }) {
  return faction === "guard"
    ? <Glyph name="balloon" className={`${className} text-[#fb7185]`} />
    : <Glyph name="pudding" className={`${className} text-[#fcd34d]`} />;
}
function KindMark({ isNpc, kind }: { isNpc: boolean; kind: string }) {
  if (isNpc || kind === "npc") return <Glyph name="robot" className="h-5 w-5 shrink-0 text-[#67e8f9]" />;
  if (kind === "agent") return <Glyph name="agent" className="h-5 w-5 shrink-0 text-[#2ee6ff]" />;
  return null;
}

export function App() {
  const [guestId] = useState(() => {
    const existing = load<string>("pudding-guest", "");
    if (existing) return existing;
    const id = newGuestId();
    save("pudding-guest", id);
    return id;
  });
  const [name, setName] = useState(() => load("pudding-name", `PUD-${Math.floor(100 + Math.random() * 900)}`));
  const [color, setColor] = useState<string>(() => load("pudding-color", COLORS[0]));
  const [icon, setIcon] = useState<string>(() => load("pudding-icon", ICONS[0]));
  const [bestMs, setBestMs] = useState<number | null>(() => load<number | null>("pudding-best", null));
  const [sound, setSound] = useState(() => load("pudding-sound", true));
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [showBoard, setShowBoard] = useState(false);
  const [board, setBoard] = useState<ApiResponse<typeof api, "leaderboard"> | null>(null);
  const [myEmote, setMyEmote] = useState<{ e: string; until: number } | null>(null);
  const [showPodium, setShowPodium] = useState(false);
  const [kind, setKind] = useState<"human" | "agent">(() => load("pudding-kind", "human"));
  const [boardTab, setBoardTab] = useState<"human" | "agent" | "faction">("human");
  // Podium stickers: one gift per player per match (server-enforced);
  // remember who already got one this match to disable repeat taps.
  const [gifted, setGifted] = useState<{ match: number; ids: string[] } | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [chatOpen, setChatOpen] = useState(true);
  const [chatError, setChatError] = useState("");

  const snapRef = useRef<Snapshot | null>(null);
  const engineRef = useRef<Engine>(freshEngine());
  const rivalsRef = useRef<Map<string, RivalView>>(new Map());
  const serverOffsetRef = useRef(0);
  const fpsRef = useRef(60);
  const perfRef = useRef({
    frames: 0,
    totalMs: 0,
    worstMs: 0,
    samples: [] as number[],
    sampleIdx: 0,
    startedAt: 0,
    lastPublishAt: 0,
  });
  const qualityRef = useRef<0 | 1 | 2>(2);
  const reducedMotionRef = useRef(
    typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const syncMsRef = useRef(0);
  const snapIntervalRef = useRef(340);
  const lastSnapAtRef = useRef(0);
  const lastRecoveryRef = useRef(0);
  const raceStartAtRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const keysRef = useRef<Set<string>>(new Set());
  const audioRef = useRef<{ ctx: AudioContext; windGain: GainNode } | null>(null);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const profileRef = useRef({ name, color, icon });
  profileRef.current = { name, color, icon };
  const myEmoteRef = useRef(myEmote);
  myEmoteRef.current = myEmote;
  const showPodiumRef = useRef(showPodium);
  showPodiumRef.current = showPodium;

  const roomId = snap?.roomId ?? null;
  const status = snap?.status ?? null;
  const me = snap?.players.find((p) => p.isMe) ?? null;
  const isHost = me?.isHost ?? false;

  const applySnap = useCallback((next: Snapshot) => {
    if (!next.ok) {
      setError(next.error ?? "error");
      return;
    }
    setError("");
    serverOffsetRef.current = next.serverNow - Date.now();
    const now = performance.now();
    if (lastSnapAtRef.current > 0) {
      const gap = now - lastSnapAtRef.current;
      if (gap > 40 && gap < 4000) {
        snapIntervalRef.current = snapIntervalRef.current * 0.65 + gap * 0.35;
      }
    }
    lastSnapAtRef.current = now;
    // Interpolate across the *measured* snapshot cadence (not a fixed 340ms),
    // and predict rivals forward by half the measured round-trip so high
    // latency reads as smooth motion instead of freeze-then-jump.
    const windowMs = Math.max(320, Math.min(1100, snapIntervalRef.current * 1.08));
    const predictSec = Math.max(0, Math.min(0.35, syncMsRef.current / 2000));
    for (const p of next.players) {
      const prev = rivalsRef.current.get(p.publicId);
      const prevProg = prev ? interp(prev, now) : p.progress;
      const moving = next.status === "racing" && p.finishedMs === null && !p.cagedUntil;
      const target = moving ? Math.min(TRACK, p.progress + p.speed * predictSec) : p.progress;
      rivalsRef.current.set(p.publicId, {
        p0: Math.abs(target - prevProg) > 700 ? target : prevProg,
        p1: target,
        l0: prev ? interpLane(prev, now) : p.lane,
        l1: p.lane,
        t0: now, t1: now + windowMs, speed: p.speed,
      });
    }
    const prev = snapRef.current;
    snapRef.current = next;
    // During a race the canvas reads snapRef directly and the DOM overlay
    // only needs structural state, so skip the React re-render on pure
    // position snapshots (a re-render every sync tick costs real frames).
    const meNext = next.players.find((pl) => pl.isMe);
    const mePrev = prev?.players.find((pl) => pl.isMe);
    const structural =
      !prev ||
      prev.status !== next.status ||
      prev.roomId !== next.roomId ||
      prev.startAt !== next.startAt ||
      prev.winner !== next.winner ||
      prev.players.length !== next.players.length ||
      meNext?.faction !== mePrev?.faction ||
      meNext?.kind !== mePrev?.kind ||
      Boolean(meNext?.cagedUntil) !== Boolean(mePrev?.cagedUntil) ||
      Boolean(meNext?.slowedUntil) !== Boolean(mePrev?.slowedUntil) ||
      (meNext?.finishedMs ?? null) !== (mePrev?.finishedMs ?? null);
    if (structural || next.status !== "racing" || meNext?.kind === "spectator") {
      setSnap(next);
    }
    if (next.roomId && next.code) {
      save("pudding-room", { roomId: next.roomId, code: next.code, at: Date.now() });
    }
  }, []);

  function interp(v: RivalView, now: number): number {
    if (now >= v.t1) {
      const dtSec = (now - v.t1) / 1000;
      return Math.min(TRACK, v.p1 + v.speed * 0.55 * (1 - Math.exp(-dtSec / 0.55)));
    }
    const t = Math.max(0, Math.min(1, (now - v.t0) / Math.max(1, v.t1 - v.t0)));
    return Math.max(0, Math.min(TRACK, v.p0 + (v.p1 - v.p0) * t));
  }
  function interpLane(v: RivalView, now: number): number {
    if (now >= v.t1) return v.l1;
    const t = Math.max(0, Math.min(1, (now - v.t0) / Math.max(1, v.t1 - v.t0)));
    return v.l0 + (v.l1 - v.l0) * t;
  }

  // ---- audio (procedural, no assets) ----
  const ensureAudio = useCallback(() => {
    if (audioRef.current || !soundRef.current) return;
    try {
      const ctx = new AudioContext();
      const len = ctx.sampleRate;
      const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 700;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      src.connect(filter).connect(windGain).connect(ctx.destination);
      src.start();
      audioRef.current = { ctx, windGain };
    } catch {
      /* no audio */
    }
  }, []);
  const beep = useCallback((freq: number, dur = 0.12, type: OscillatorType = "sine", vol = 0.16) => {
    if (!soundRef.current) return;
    ensureAudio();
    const a = audioRef.current;
    if (!a) return;
    const osc = a.ctx.createOscillator();
    const gain = a.ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(vol, a.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, a.ctx.currentTime + dur);
    osc.connect(gain).connect(a.ctx.destination);
    osc.start();
    osc.stop(a.ctx.currentTime + dur);
  }, [ensureAudio]);

  // ---- room actions ----
  const profile = useCallback(() => ({
    guestId,
    kind,
    name: (profileRef.current.name.trim() || "PUD").slice(0, 12),
    color: profileRef.current.color as (typeof COLORS)[number],
    icon: profileRef.current.icon as (typeof ICONS)[number],
  }), [guestId, kind]);

  const enter = useCallback(async (fn: () => Promise<Snapshot>) => {
    setBusy(true);
    ensureAudio();
    try {
      const next = await fn();
      if (next.ok) {
        engineRef.current = freshEngine();
        rivalsRef.current.clear();
        raceStartAtRef.current = null;
        setShowPodium(false);
        applySnap(next);
      } else {
        setError(next.error ?? "error");
      }
    } catch {
      setError("net");
    } finally {
      setBusy(false);
    }
  }, [applySnap, ensureAudio]);

  const quickJoin = () => void enter(() => api.quickJoin(profile()));
  const createRoom = () => void enter(() => api.createRoom(profile()));
  const joinByCode = () => {
    if (codeInput.trim().length < 4) { setError("code"); return; }
    void enter(() => api.joinByCode({ ...profile(), code: codeInput.trim() }));
  };
  const leave = useCallback(async () => {
    const id = snapRef.current?.roomId;
    snapRef.current = null;
    setSnap(null);
    setShowPodium(false);
    save("pudding-room", null);
    if (id) {
      try { await api.leaveRoom({ roomId: id, guestId }); } catch { /* already gone */ }
    }
  }, [guestId]);

  // Reconnect to last room on load (disconnect / refresh recovery).
  useEffect(() => {
    const last = load<{ roomId: number; code: string; at: number } | null>("pudding-room", null);
    if (last && Date.now() - last.at < 10 * 60_000) {
      void (async () => {
        try {
          const next = await api.joinByCode({ ...profile(), code: last.code });
          if (next.ok) applySnap(next);
          else save("pudding-room", null);
        } catch { /* stay home */ }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync loop: racing -> updatePos (position + snapshot); otherwise poll getRoom.
  useEffect(() => {
    if (!roomId) return;
    let alive = true;
    let timer = 0;
    const tick = async () => {
      if (!alive) return;
      const cur = snapRef.current;
      if (!cur?.roomId) return;
      const tickStart = performance.now();
      const eng = engineRef.current;
      try {
        const mySeat = cur.players.find((p) => p.isMe);
        // Only human seats report positions; agent seats are simulated
        // server-side and spectators only watch. A locally finished human
        // keeps reporting the finish until the server records it (the
        // physics envelope may lag a few units behind the local engine).
        const needFinishReport = eng.finished && mySeat?.finishedMs === null;
        if (cur.status === "racing" && mySeat?.kind === "human" &&
            (!eng.finished || needFinishReport)) {
          const t0 = performance.now();
          const next = await api.updatePos({
            roomId: cur.roomId, guestId,
            progress: Math.round(eng.progress * 10) / 10,
            lane: Math.round(eng.lane * 1000) / 1000,
            speed: Math.round(eng.speed),
            balloon: Math.round(eng.balloon * 1000) / 1000,
            madness: Math.round(eng.madness * 10) / 10,
          });
          syncMsRef.current = syncMsRef.current * 0.7 + (performance.now() - t0) * 0.3;
          if (alive) await handleSyncResult(next);
        } else {
          const t0 = performance.now();
          const next = await api.getRoom({ roomId: cur.roomId, guestId });
          syncMsRef.current = syncMsRef.current * 0.7 + (performance.now() - t0) * 0.3;
          if (alive) await handleSyncResult(next);
          if (cur.status === "lobby") {
            void api.ping({ roomId: cur.roomId, guestId }).catch(() => {});
          }
        }
      } catch { /* transient; next tick retries */ }
      if (alive) {
        // Period is measured from tick start, so a slow round-trip no longer
        // adds a full idle gap on top of itself.
        const target = snapRef.current?.status === "racing" ? 260 : 700;
        const delay = Math.max(40, target - (performance.now() - tickStart));
        timer = window.setTimeout(tick, delay);
      }
    };
    const handleSyncResult = async (next: Snapshot) => {
      if (next.ok) { applySnap(next); return; }
      // Room vanished or our seat was reaped: try to rejoin by code once in a
      // while (keeps faction/progress server-side), else fall back home
      // instead of polling a dead room forever.
      if ((next.error === "gone" || next.error === "notmember") && snapRef.current?.code) {
        if (Date.now() - lastRecoveryRef.current > 4000) {
          lastRecoveryRef.current = Date.now();
          try {
            const rejoined = await api.joinByCode({ ...profile(), code: snapRef.current.code });
            if (rejoined.ok) { applySnap(rejoined); return; }
          } catch { /* fall through */ }
        }
        snapRef.current = null;
        setSnap(null);
        save("pudding-room", null);
        setError(next.error);
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && alive) {
        window.clearTimeout(timer);
        void tick();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    timer = window.setTimeout(tick, 120);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [roomId, guestId, applySnap, profile]);

  // Race start / reset detection from snapshot.
  const startAt = snap?.startAt ?? null;
  useEffect(() => {
    if (status === "racing" && startAt) {
      // A new startAt while an engine from a previous race exists means
      // the room auto-started the next race straight from the podium
      // (finished -> racing, no lobby in between): reset everything or
      // the old finished/progress/podium state leaks into the new race
      // and the player can never move again.
      if (raceStartAtRef.current !== startAt && engineRef.current.started) {
        engineRef.current = freshEngine();
        rivalsRef.current.clear();
        setShowPodium(false);
      }
      raceStartAtRef.current = startAt;
      const eng = engineRef.current;
      if (!eng.started) {
        const mine = snapRef.current?.players.find((p) => p.isMe);
        eng.started = true;
        if (mine) {
          // Spawn lane is staggered server-side; mid-race reconnect resumes
          // where the server last saw us. Either way, adopt the server row.
          eng.progress = mine.progress;
          eng.lane = mine.lane;
          eng.balloon = mine.balloon;
          eng.madness = mine.madness;
          if (mine.finishedMs) { eng.finished = true; eng.finishMs = mine.finishedMs; }
        }
      }
    }
    if (status === "lobby") {
      engineRef.current = freshEngine();
      raceStartAtRef.current = null;
      setShowPodium(false);
    }
  }, [status, startAt, guestId]);

  const sendEmote = (emote: (typeof EMOTES)[number]) => {
    ensureAudio();
    setMyEmote({ e: emote, until: Date.now() + 2600 });
    beep(880, 0.08, "triangle", 0.1);
    if (roomId) void api.sendEmote({ roomId, guestId, emote }).catch(() => {});
  };

  const sendChat = async (emote?: (typeof EMOTES)[number]) => {
    if (!roomId) return;
    const body = chatInput.trim().slice(0, 60);
    if (!body && !emote) return;
    try {
      const res = await api.sendChat({ roomId, guestId, body, emote });
      if (res.ok) { setChatInput(""); setChatError(""); }
      else setChatError(res.error === "toofast" ? "⏳" : "!");
    } catch { setChatError("!"); }
  };

  // Same-room chat panel: last messages from the snapshot (server-capped),
  // short input + emote buttons. 字少圖示多 — no long text walls.
  const chatPanel = snap && roomId ? (
    <section aria-label="room chat" className="mx-auto w-full max-w-md px-2 py-2"
      onPointerDown={(ev) => ev.stopPropagation()}>
      <button type="button" aria-label="toggle chat"
        className="mb-1 flex items-center gap-1 text-sm font-black text-cyan-100"
        onClick={() => setChatOpen((v) => !v)}>
        💬 {snap.chat.length} {chatOpen ? "▾" : "▸"}
      </button>
      {chatOpen && (
        <>
          <ul className="max-h-36 space-y-1 overflow-y-auto rounded-2xl bg-black/45 p-2 text-sm">
            {snap.chat.slice(-12).map((m) => (
              <li key={m.id} className={m.isMe ? "text-right" : ""}>
                <span style={{ color: m.color }} className="font-black">{m.icon} {m.name}</span>{" "}
                {m.emote && <Glyph name={emoteGlyph(m.emote)} className="inline h-5 w-5 text-[#fcd34d]" />}{" "}
                <span className="break-words text-white">{m.body}</span>
              </li>
            ))}
            {snap.chat.length === 0 && <li className="text-center text-[var(--dim)]">💬</li>}
          </ul>
          <div className="mt-1 flex items-center gap-1">
            <input value={chatInput} maxLength={60} aria-label="chat message"
              placeholder="💬 ≤60"
              className="min-w-0 flex-1 rounded-full bg-black/55 px-3 py-2 text-sm text-white outline-none"
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void sendChat(); e.stopPropagation(); }} />
            {EMOTES.slice(0, 4).map((e) => (
              <button key={e} type="button" aria-label={`chat emote ${e}`}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/50 text-[#fcd34d] active:scale-90"
                onClick={() => void sendChat(e)}>
                <Glyph name={emoteGlyph(e)} className="h-6 w-6" />
              </button>
            ))}
            <button type="button" aria-label="send chat"
              className="shrink-0 rounded-full bg-cyan-500 px-3 py-2 text-sm font-black text-black active:scale-95"
              onClick={() => void sendChat()}>➤</button>
            {chatError && <span aria-label="chat error">{chatError}</span>}
          </div>
        </>
      )}
    </section>
  ) : null;

  const openBoard = async () => {
    setShowBoard((v) => !v);
    try {
      const res = await api.leaderboard({});
      setBoard(res);
    } catch { /* keep old */ }
  };

  const errorIcon: Record<string, { glyph: GlyphName; text: string }> = {
    full: { glyph: "users", text: "16/16" },
    notfound: { glyph: "search", text: "?" },
    racing: { glyph: "flag", text: "…" },
    code: { glyph: "key", text: "?" },
    net: { glyph: "warning", text: "!" },
    gone: { glyph: "home", text: "?" },
    busy: { glyph: "clock", text: "…" },
    nothost: { glyph: "crown", text: "!" },
  };

  // ---- race canvas: physics + rendering at display refresh rate ----
  useEffect(() => {
    if (status !== "racing") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    let last = 0;
    let warmup = 0;
    let lastCount = 99;
    // Cap DPR like the single-player original, then adapt quality/DPR down
    // before allowing the frame rate to sag on weaker phones.
    let dpr = Math.min(1.5, window.devicePixelRatio || 1);
    let slowFrames = 0;
    let adaptCount = 0;
    qualityRef.current = 2;
    perfRef.current = {
      frames: 0, totalMs: 0, worstMs: 0, samples: [], sampleIdx: 0,
      startedAt: performance.now(), lastPublishAt: 0,
    };
    const resize = () => {
      canvas.width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      canvas.height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    };
    resize();
    window.addEventListener("resize", resize);

    const frame = (nowMs: number) => {
      raf = requestAnimationFrame(frame);
      if (last === 0) last = nowMs;
      const dtRaw = (nowMs - last) / 1000;
      last = nowMs;
      const frameMs = dtRaw * 1000;
      warmup += 1;
      // Perf stats: ignore the first 15 frames (layout/compile) and
      // tab-switch gaps, so avg fps / worst frame describe the scene itself.
      // Frame-count warmup, not a timestamp compare: rAF and performance.now
      // origins can disagree inside embedded webviews.
      const perf = perfRef.current;
      if (warmup > 15 && frameMs > 0 && frameMs < 250) {
        perf.frames += 1;
        perf.totalMs += frameMs;
        perf.worstMs = Math.max(perf.worstMs, frameMs);
        if (perf.samples.length < 240) perf.samples.push(frameMs);
        else {
          perf.samples[perf.sampleIdx] = frameMs;
          perf.sampleIdx = (perf.sampleIdx + 1) % 240;
        }
      }
      // Adaptive quality: windowed average frame time; drop effects first,
      // then resolution, until the scene holds 60fps.
      if (warmup > 15 && frameMs > 0 && frameMs < 250) {
        slowFrames += frameMs;
        if (++adaptCount >= 45) {
          const avgMs = slowFrames / adaptCount;
          slowFrames = 0;
          adaptCount = 0;
          if (avgMs > 16.9) {
            if (qualityRef.current > 0) {
              qualityRef.current = (qualityRef.current - 1) as 0 | 1 | 2;
              dpr = Math.min(dpr, qualityRef.current === 1 ? 1.25 : 1);
              resize();
            } else if (dpr > 0.85) {
              dpr = 0.85;
              resize();
            }
          }
        }
      }
      const dt = Math.min(0.05, dtRaw);
      if (dtRaw > 0) fpsRef.current = fpsRef.current * 0.92 + (1 / Math.max(dtRaw, 1 / 240)) * 0.08;
      const eng = engineRef.current;
      const cur = snapRef.current;
      const serverNow = Date.now() + serverOffsetRef.current;
      const raceStart = cur?.startAt ?? serverNow;
      const toStart = raceStart - serverNow;
      const meNow = cur?.players.find((p) => p.isMe);
      const caged = meNow?.cagedUntil !== null && meNow?.cagedUntil !== undefined && meNow.cagedUntil > serverNow;
      if (caged && meNow) {
        eng.progress = meNow.progress;
        eng.lane = meNow.lane;
        eng.speed = 0;
      }
      const slowed = meNow?.slowedUntil !== null && meNow?.slowedUntil !== undefined && meNow.slowedUntil > serverNow;
      const maxSpeed = slowed ? 70
        : meNow?.faction === "guard" ? 168 + 6 * (cur?.guardLevel ?? 0)
        : 175 + 7 * (cur?.escapeLevel ?? 0);
      eng.maxSpeed = maxSpeed;
      const racing = toStart <= 0 && !eng.finished && !caged;

      // countdown beeps + GO
      const count = Math.ceil(toStart / 1000);
      if (toStart > 0 && count !== lastCount && count <= 3) { lastCount = count; beep(440, 0.14, "square", 0.12); }
      if (toStart <= 0 && lastCount !== 0) { lastCount = 0; eng.goUntil = nowMs + 700; beep(990, 0.3, "square", 0.16); }

      // keyboard (desktop)
      const keys = keysRef.current;
      if (racing) {
        if (keys.has("arrowup") || keys.has("w") || keys.has(" ")) { eng.speed = Math.min(maxSpeed, eng.speed + 95 * dt); eng.lastInputAt = nowMs; }
        if (keys.has("arrowdown") || keys.has("s")) eng.speed = Math.max(0, eng.speed - 140 * dt);
        if (keys.has("arrowleft") || keys.has("a")) { eng.lane -= 1.9 * dt; eng.steerVel = -1; }
        if (keys.has("arrowright") || keys.has("d")) { eng.lane += 1.9 * dt; eng.steerVel = 1; }
      }

      if (racing) {
        const center = routeCenter(eng.progress);
        const diff = Math.abs(eng.lane - center);
        const offRoute = diff > 0.62;
        eng.speed = Math.min(eng.speed, maxSpeed);
        // fake-sign traps slow escapees who cross them
        if (meNow?.faction === "escape" && nowMs > eng.trapCooldownUntil) {
          const trap = (cur?.traps ?? []).find(
            (t) => Math.abs(t.progress - eng.progress) < 26 && Math.abs(t.lane - eng.lane) < 0.42,
          );
          if (trap) {
            eng.speed *= 0.42;
            eng.trapCooldownUntil = nowMs + 3000;
            eng.flash = "trap";
            eng.flashUntil = nowMs + 900;
            beep(220, 0.25, "sawtooth", 0.14);
          }
        }
        // Drag: while swiping, light drag (speed follows the finger); once
        // the hand stops, drag bites so the coast is short, not a long slide.
        const inputFresh = nowMs - eng.lastInputAt < 320;
        const drag = offRoute ? 1.15 : inputFresh ? 0.42 : 1.05;
        eng.speed -= eng.speed * drag * dt + 4 * dt;
        if (eng.speed < 0) eng.speed = 0;
        eng.progress += eng.speed * dt;
        eng.lane = Math.max(-1.5, Math.min(1.5, eng.lane));
        eng.steerVel *= Math.pow(0.02, dt);
        // madness: hard to gain (sprint on-route), visibly decays over time
        eng.madness += (eng.speed > 128 && !offRoute ? 2.4 : -1.15) * dt;
        eng.madness = Math.max(0, Math.min(100, eng.madness));
        // balloon slowly deflates back toward 6.139 on a clean fast line
        if (!offRoute && eng.speed > 90) eng.balloon = Math.max(6.139, eng.balloon - 0.02 * dt);
        // off-route frustration: grace, then rewind to checkpoint
        if (offRoute) {
          eng.offTimer += dt;
          if (eng.offTimer > 1.25 || diff > 1.38) {
            eng.progress = Math.floor(eng.progress / ZONE_LEN) * ZONE_LEN;
            eng.lane = routeCenter(eng.progress);
            eng.speed *= 0.32;
            eng.balloon += 0.08;
            eng.madness = Math.max(0, eng.madness - 6);
            eng.offTimer = 0;
            eng.flash = "detour";
            eng.flashUntil = nowMs + 1100;
            beep(160, 0.35, "sawtooth", 0.18);
            if (navigator.vibrate) navigator.vibrate(90);
          }
        } else {
          eng.offTimer = Math.max(0, eng.offTimer - dt * 2);
        }
        const zone = Math.min(7, Math.floor(eng.progress / ZONE_LEN));
        if (zone !== eng.zone) {
          eng.zone = zone;
          eng.zoneBannerUntil = nowMs + 1600;
          eng.madness = Math.min(100, eng.madness + 2);
          beep(660 + zone * 60, 0.16, "triangle", 0.14);
        }
        if (eng.progress >= TRACK) {
          eng.progress = TRACK;
          eng.finished = true;
          eng.finishMs = Math.max(1000, serverNow - raceStart);
          eng.speed = 0;
          beep(784, 0.2, "square", 0.16);
          window.setTimeout(() => beep(1047, 0.35, "square", 0.16), 180);
          const prevBest = load<number | null>("pudding-best", null);
          if (meNow?.faction !== "guard" && (prevBest === null || eng.finishMs < prevBest)) {
            save("pudding-best", eng.finishMs);
            setBestMs(eng.finishMs);
          }
          const palette = ["#ffb340", "#ff4d7e", "#2ee6ff", "#7CFC6B", "#ffe14d"];
          for (let i = 0; i < 90; i++) {
            eng.confetti.push({
              x: Math.random(), y: -0.05 - Math.random() * 0.3,
              vx: (Math.random() - 0.5) * 0.12, vy: 0.25 + Math.random() * 0.4,
              c: palette[i % palette.length] ?? "#fff", r: 3 + Math.random() * 5,
            });
          }
          const roomNow = snapRef.current?.roomId;
          if (roomNow) {
            void api.updatePos({
              roomId: roomNow, guestId, progress: TRACK, lane: eng.lane, speed: 0,
              balloon: Math.round(eng.balloon * 1000) / 1000,
              madness: Math.round(eng.madness * 10) / 10,
            }).then((n) => { if (n.ok) applySnap(n); }).catch(() => {});
          }
          window.setTimeout(() => setShowPodium(true), 1600);
        }
      }
      // wind audio follows speed
      const audio = audioRef.current;
      if (audio) {
        const target = soundRef.current ? Math.min(0.22, (eng.speed / 175) * 0.22) : 0;
        audio.windGain.gain.setTargetAtTime(target, audio.ctx.currentTime, 0.08);
      }
      const perfNow = perfRef.current;
      const avgFps = perfNow.frames > 0 && perfNow.totalMs > 0
        ? perfNow.frames / (perfNow.totalMs / 1000)
        : fpsRef.current;
      drawRaceScene(ctx, canvas, eng, cur, nowMs, toStart, serverNow, raceStart, {
        profile: profileRef.current,
        emote: myEmoteRef.current && Date.now() < myEmoteRef.current.until
          ? myEmoteRef.current.e
          : null,
        showPodium: showPodiumRef.current,
        fps: fpsRef.current,
        avgFps,
        worstFrameMs: perfNow.worstMs,
        syncMs: syncMsRef.current,
        quality: qualityRef.current,
        reducedMotion: reducedMotionRef.current,
        rivalPos: (publicId, atMs) => {
          const view = rivalsRef.current.get(publicId);
          return view
            ? { progress: interp(view, atMs), lane: interpLane(view, atMs) }
            : null;
        },
      });
      // Publish measured scene performance for verification (avg fps, worst
      // and p95 frame, quality tier, player count, camera zone).
      if (nowMs - perfNow.lastPublishAt > 250) {
        perfNow.lastPublishAt = nowMs;
        const sorted = [...perfNow.samples].sort((a, b) => a - b);
        const p95 = sorted.length > 0
          ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0
          : 0;
        (window as unknown as { __puddingOnlinePerf?: unknown }).__puddingOnlinePerf = {
          avgFps,
          worstFrameMs: perfNow.worstMs,
          p95FrameMs: p95,
          frames: perfNow.frames,
          dpr,
          quality: qualityRef.current,
          players: cur?.players.filter((p) => p.kind !== "spectator").length ?? 0,
          progress: eng.progress,
          lane: eng.lane,
          zone: eng.zone,
          speed: eng.speed,
        };
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      const audio = audioRef.current;
      if (audio) audio.windGain.gain.setTargetAtTime(0, audio.ctx.currentTime, 0.05);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  // ---- swipe input: self-propelled, no joystick, no auto-walk ----
  const pointerRef = useRef<{ id: number; x: number; y: number; t: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    ensureAudio();
    pointerRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const prev0 = pointerRef.current;
    if (!prev0 || prev0.id !== e.pointerId) return;
    const eng = engineRef.current;
    if (eng.finished) return;
    // Fast flicks: the browser coalesces pointer moves; replay every
    // sub-event so no finger distance (and no thrust) is dropped.
    const native = e.nativeEvent;
    const points = typeof native.getCoalescedEvents === "function"
      ? native.getCoalescedEvents()
      : [native];
    const w = Math.max(320, window.innerWidth);
    for (const pt of points.length > 0 ? points : [native]) {
      const prev = pointerRef.current;
      if (!prev) break;
      const now = pt.timeStamp || performance.now();
      const dx = pt.clientX - prev.x;
      const dy = pt.clientY - prev.y;
      const dtMs = Math.max(1, now - prev.t);
      pointerRef.current = { id: e.pointerId, x: pt.clientX, y: pt.clientY, t: now };
      if (dx === 0 && dy === 0) continue;
      eng.lastInputAt = performance.now();
      // horizontal drag steers; faster at sprint = twitchier (blind sprint = detour)
      const steerGain = eng.speed > 128 ? 0.62 : 1;
      eng.lane += (dx / w) * 2.6 * steerGain;
      eng.steerVel = Math.max(-2.4, Math.min(2.4, (dx / dtMs) * 2.2));
      // upward swipe = thrust, scaled by swipe velocity (skateboard downhill)
      if (dy < 0) {
        const vel = -dy / dtMs; // px per ms
        eng.speed = Math.min(eng.maxSpeed, eng.speed + (-dy) * 0.32 * (0.55 + Math.min(1.6, vel)));
      } else if (dy > 0) {
        eng.speed = Math.max(0, eng.speed - dy * 0.22);
      }
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (pointerRef.current?.id === e.pointerId) pointerRef.current = null;
  };

  useEffect(() => {
    const down = (e: KeyboardEvent) => keysRef.current.add(e.key.toLowerCase());
    const up = (e: KeyboardEvent) => keysRef.current.delete(e.key.toLowerCase());
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  const persistProfile = (patch: { name?: string; color?: string; icon?: string }) => {
    if (patch.name !== undefined) { setName(patch.name); save("pudding-name", patch.name); }
    if (patch.color !== undefined) { setColor(patch.color); save("pudding-color", patch.color); }
    if (patch.icon !== undefined) { setIcon(patch.icon); save("pudding-icon", patch.icon); }
  };

  // Settlement order: finish time, then progress, then contribution score
  // (captures/rescues/pokes), then publicId — a total order, so equal
  // times/progress always rank the same way on every client.
  const scoreOf = (p: Player) => p.captures * 3 + p.rescues * 2 + p.pokes;
  const sortedPlayers = [...(snap?.players ?? [])].filter((p) => p.kind !== "spectator").sort((a, b) => {
    if (a.finishedMs !== null && b.finishedMs !== null && a.finishedMs !== b.finishedMs) {
      return a.finishedMs - b.finishedMs;
    }
    if (a.finishedMs !== null && b.finishedMs === null) return -1;
    if (b.finishedMs !== null && a.finishedMs === null) return 1;
    if (b.progress !== a.progress) return b.progress - a.progress;
    if (scoreOf(b) !== scoreOf(a)) return scoreOf(b) - scoreOf(a);
    return a.publicId < b.publicId ? -1 : a.publicId > b.publicId ? 1 : 0;
  });
  // ---------- RACE ----------
  if (snap && status === "racing" && !showPodium && me?.kind !== "spectator") {
    return (
      <div
        className="race-shell fixed inset-0 touch-none select-none overflow-hidden bg-[#050b12]"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <canvas ref={canvasRef} className="h-full w-full" aria-label="pudding VM escape race" />
        <div className="pb-safe absolute right-2 bottom-16 z-10 flex flex-col gap-1.5">
          {EMOTES.slice(0, 4).map((e) => (
            <button
              key={e}
              type="button"
              aria-label={`emote ${e}`}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-cyan-200/35 bg-black/50 text-[#fcd34d] shadow-lg backdrop-blur-[2px] active:scale-90"
              onPointerDown={(ev) => ev.stopPropagation()}
              onClick={() => sendEmote(e)}
            >
              <Glyph name={emoteGlyph(e)} className="h-7 w-7" />
            </button>
          ))}
        </div>
        {me?.faction === "guard" && (
          <button
            type="button"
            aria-label="place fake sign trap"
            className="absolute bottom-40 left-2 z-10 flex h-14 w-14 items-center justify-center rounded-full border-2 border-[#713f12] bg-[#ffe14d] text-[#713f12] shadow-[0_10px_28px_rgba(250,204,21,.4)] active:scale-90"
            onPointerDown={(ev) => ev.stopPropagation()}
            onClick={() => {
              if (roomId) void api.placeTrap({ roomId, guestId }).then((n) => { if (n.ok) applySnap(n); }).catch(() => {});
            }}
          >
            <Glyph name="sign" className="h-9 w-9" />
          </button>
        )}
        <button
          type="button"
          aria-label="leave race"
          className="absolute top-[34%] right-2 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-cyan-200/35 bg-black/50 text-cyan-100 shadow-lg"
          onPointerDown={(ev) => ev.stopPropagation()}
          onClick={() => void leave()}
        >
          <Glyph name="door" className="h-7 w-7" />
        </button>
        <div className="absolute bottom-0 left-0 z-10 w-64 max-w-[70vw]">{chatPanel}</div>
      </div>
    );
  }

  // ---------- SPECTATOR ----------
  if (snap && me?.kind === "spectator" && status !== "finished") {
    return (
      <main className="datacenter-bg mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pt-safe pb-safe">
        <h1 className="flex items-center justify-center gap-3 pt-6 text-4xl font-black text-[var(--text)]" aria-label="spectating">
          <Glyph name="eye" className="h-11 w-11 text-[#67e8f9]" />
          <span className="tracking-[0.14em] tabular-nums">{snap.code}</span>
        </h1>
        <div className="monitor-panel mt-4 flex items-center justify-between rounded-3xl px-4 py-3 text-xl font-black">
          <span className="flex items-center gap-2 text-[#ffb340]">
            <FactionMark faction="escape" className="h-8 w-8" />
            <Stars level={snap.escapeLevel} />
            <span className="tabular-nums">{Math.floor(snap.escapeRes)}</span>
          </span>
          <Glyph name="bolt" className="h-7 w-7 text-[var(--dim)]" />
          <span className="flex items-center gap-2 text-[#ff8fb3]">
            <span className="tabular-nums">{Math.floor(snap.guardRes)}</span>
            <Stars level={snap.guardLevel} />
            <FactionMark faction="guard" className="h-8 w-8" />
          </span>
        </div>
        <div className="mt-3 flex justify-center gap-3">
          {snap.nodes.map((n) => (
            <span
              key={n.at}
              className={`flex items-center gap-1 rounded-2xl border px-2 py-1.5 ${
                n.owner === "escape"
                  ? "border-amber-300/50 bg-amber-400/10 text-[#ffb340]"
                  : n.owner === "guard"
                    ? "border-rose-300/50 bg-rose-400/10 text-[#ff8fb3]"
                    : "border-cyan-200/20 bg-black/25 text-[var(--dim)]"
              }`}
            >
              <Glyph name={nodeGlyph(n.icon)} className="h-6 w-6" />
              {n.owner && <FactionMark faction={n.owner} className="h-5 w-5" />}
            </span>
          ))}
        </div>
        <ol className="mt-4 flex flex-col gap-1.5">
          {sortedPlayers.map((p, i) => (
            <li key={p.publicId} className="glass-row flex items-center gap-2 rounded-2xl px-3 py-2 font-bold text-[var(--text)]">
              <span className="flex w-9 shrink-0 justify-center"><Medal rank={i + 1} /></span>
              <FactionMark faction={p.faction} className="h-6 w-6 shrink-0" />
              <span className="h-4 w-4 shrink-0 rounded-full ring-1 ring-white/50" style={{ background: p.color }} />
              <Glyph name={profileGlyph(p.icon)} className="h-6 w-6 shrink-0 text-[#fcd34d]" />
              <KindMark isNpc={p.isNpc} kind={p.kind} />
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <span className="flex shrink-0 items-center gap-1 tabular-nums text-[var(--dim)]">
                {p.cagedUntil && p.cagedUntil > Date.now() && <Glyph name="lock" className="h-5 w-5 text-[#fda4af]" />}
                <Glyph name="balloon" className="h-5 w-5 text-[#fb7185]" />
                {p.balloon.toFixed(2)} · {Math.min(100, (p.progress / TRACK) * 100).toFixed(0)}%
              </span>
            </li>
          ))}
        </ol>
        <button
          type="button"
          aria-label="leave spectating"
          className="arcade-ghost mt-auto mb-5 flex items-center justify-center rounded-3xl py-4 active:scale-95"
          onClick={() => void leave()}
        >
          <Glyph name="door" className="h-9 w-9" />
        </button>
        {chatPanel}
      </main>
    );
  }

  // ---------- PODIUM / FINISHED ----------
  if (snap && (status === "finished" || showPodium)) {
    const top3 = sortedPlayers.slice(0, 3);
    // MVP ties break by settlement rank (sortedPlayers is a total order
    // and Array.sort is stable), never by snapshot arrival order.
    const mvp = [...sortedPlayers].sort((a, b) =>
      (scoreOf(b) + (b.finishedMs !== null ? 4 : 0)) -
      (scoreOf(a) + (a.finishedMs !== null ? 4 : 0)))[0];
    const podiumOrder = [top3[1], top3[0], top3[2]].filter(Boolean) as Player[];
    const heights = ["h-16", "h-24", "h-12"];
    return (
      <main className="datacenter-bg mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pt-safe pb-safe">
        <h1 className="flex items-center justify-center gap-2 pt-6" aria-label="podium">
          {snap.winner === "guard"
            ? <BalloonMascot className="anim-float h-20 w-20" />
            : <PuddingMascot className="anim-float h-20 w-20" />}
          <Glyph name="trophy" className="h-14 w-14 text-[#ffd166]" />
        </h1>
        <div className="mt-1 flex items-center justify-center gap-2 text-lg font-black text-[var(--dim)]">
          <FactionMark faction="escape" className="h-7 w-7" />
          <span className="tabular-nums text-[#ffb340]">{Math.floor(snap.escapeRes)}</span>
          <Glyph name="bolt" className="h-6 w-6" />
          <span className="tabular-nums text-[#ff8fb3]">{Math.floor(snap.guardRes)}</span>
          <FactionMark faction="guard" className="h-7 w-7" />
          {snap.nextAt && snap.nextAt > Date.now() && (
            <span className="flex items-center gap-1 text-[#ffe14d]">
              <Glyph name="refresh" className="h-6 w-6" />
              <Glyph name="clock" className="h-6 w-6" />
              <span className="tabular-nums">{Math.ceil((snap.nextAt - Date.now()) / 1000)}</span>
            </span>
          )}
        </div>
        <div className="mt-4 flex items-end justify-center gap-3">
          {podiumOrder.map((p, i) => (
            <div key={p.publicId} className="anim-pop flex w-24 flex-col items-center" style={{ animationDelay: `${i * 0.12}s` }}>
              <span
                className="flex h-14 w-14 items-center justify-center rounded-full ring-2 ring-white/60"
                style={{ background: p.color }}
              >
                <Glyph name={profileGlyph(p.icon)} className="h-10 w-10 text-[#3b1d02]" />
              </span>
              <div className="mt-1 flex max-w-full items-center gap-1 truncate rounded-full px-2 py-0.5 text-sm font-black text-black" style={{ background: p.color }}>
                <KindMark isNpc={p.isNpc} kind={p.kind} />
                <span className="truncate">{p.name}</span>
              </div>
              <div className="text-xs font-bold text-[var(--dim)] tabular-nums">{fmtTime(p.finishedMs)}</div>
              <div className={`monitor-panel mt-2 flex w-full items-start justify-center rounded-t-2xl pt-2 ${heights[i]}`}>
                <Medal rank={top3.indexOf(p) + 1} />
              </div>
            </div>
          ))}
        </div>
        <ol className="mt-5 flex flex-col gap-1.5">
          {sortedPlayers.map((p, i) => (
            <li
              key={p.publicId}
              className={`flex items-center gap-2 rounded-2xl px-3 py-2 text-base font-bold ${
                p.isMe ? "border border-cyan-200/60 bg-[#123a4a] text-white" : "glass-row text-[var(--text)]"
              }`}
            >
              <span className="flex w-9 shrink-0 justify-center"><Medal rank={i + 1} /></span>
              <span className="h-4 w-4 shrink-0 rounded-full ring-1 ring-white/50" style={{ background: p.color }} />
              <Glyph name={profileGlyph(p.icon)} className="h-6 w-6 shrink-0 text-[#fcd34d]" />
              <FactionMark faction={p.faction} className="h-6 w-6 shrink-0" />
              <span className="flex min-w-0 flex-1 items-center gap-1 truncate">
                <KindMark isNpc={p.isNpc} kind={p.kind} />
                <span className="truncate">{p.name}</span>
                {(p.captures + p.rescues + p.pokes) > 0 && (
                  <span className="flex shrink-0 items-center gap-1 text-sm text-[var(--dim)]">
                    <Glyph name="lock" className="h-4 w-4 text-[#fda4af]" />{p.captures}
                    <Glyph name="handshake" className="h-4 w-4 text-[#5eead4]" />{p.rescues}
                    <Glyph name="hand" className="h-4 w-4 text-[#fcd34d]" />{p.pokes}
                  </span>
                )}
                {p.sticker && <Glyph name="star" className="h-5 w-5 shrink-0 text-[#ffe14d]" />}
              </span>
              <span className="shrink-0 tabular-nums text-[var(--dim)]">
                {p.finishedMs !== null ? fmtTime(p.finishedMs) : `${Math.min(100, (p.progress / TRACK) * 100).toFixed(0)}%`}
              </span>
              {status === "finished" && !p.isMe && !p.isNpc && p.kind !== "spectator" && me?.kind !== "spectator" && (
                <button
                  type="button"
                  aria-label={`gift sticker to ${p.name}`}
                  disabled={gifted?.match === snap.finishedAt && gifted.ids.includes(p.publicId)}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/30 text-[#ffe14d] active:scale-90 disabled:opacity-30"
                  onClick={() => {
                    if (!roomId || !snap.finishedAt) return;
                    const match = snap.finishedAt;
                    setGifted((g) => g?.match === match
                      ? { match, ids: [...g.ids, p.publicId] }
                      : { match, ids: [p.publicId] });
                    void api.sendSticker({ roomId, guestId, toPublicId: p.publicId, sticker: "⭐" }).catch(() => {});
                  }}
                >
                  <Glyph name="star" className="h-6 w-6" />
                </button>
              )}
            </li>
          ))}
        </ol>
        {mvp && (
          <p className="mt-3 flex items-center justify-center gap-2 text-2xl font-black text-[#ffe14d]">
            <Glyph name="crown" className="h-9 w-9" />
            <span>MVP</span>
            <FactionMark faction={mvp.faction} className="h-8 w-8" />
            <Glyph name={profileGlyph(mvp.icon)} className="h-8 w-8 text-[#fcd34d]" />
            <span className="max-w-40 truncate">{mvp.name}</span>
          </p>
        )}
        <div className="mt-4 flex items-center justify-center gap-2">
          {EMOTES.map((e) => (
            <button
              key={e}
              type="button"
              aria-label={`emote ${e}`}
              className="arcade-ghost flex h-11 w-11 items-center justify-center rounded-full text-[#fcd34d] active:scale-90"
              onClick={() => sendEmote(e)}
            >
              <Glyph name={emoteGlyph(e)} className="h-7 w-7" />
            </button>
          ))}
        </div>
        {myEmote && Date.now() < myEmote.until && (
          <p className="anim-pop mt-2 flex justify-center text-[#fcd34d]">
            <Glyph name={emoteGlyph(myEmote.e)} className="h-12 w-12" />
          </p>
        )}
        <div className="mt-auto flex gap-3 py-5">
          <button
            type="button"
            aria-label="home"
            className="arcade-ghost flex flex-1 items-center justify-center rounded-3xl py-4 active:scale-95"
            onClick={() => void leave()}
          >
            <Glyph name="home" className="h-9 w-9" />
          </button>
          {isHost && status === "finished" ? (
            <button
              type="button"
              aria-label="rematch"
              className="arcade-primary flex flex-[2] items-center justify-center gap-2 rounded-3xl py-4 active:scale-95"
              onClick={() => {
                if (roomId) void api.rematch({ roomId, guestId }).then((n) => { if (n.ok) applySnap(n); }).catch(() => {});
              }}
            >
              <Glyph name="refresh" className="h-9 w-9" />
              <Glyph name="play" className="h-9 w-9" />
            </button>
          ) : (
            <div className="arcade-ghost flex flex-[2] items-center justify-center gap-2 rounded-3xl py-4" aria-label="waiting for host">
              <span className="anim-blink flex items-center gap-2">
                <Glyph name="clock" className="h-9 w-9" />
                <Glyph name="crown" className="h-9 w-9 text-[#ffd166]" />
              </span>
            </div>
          )}
        </div>
        {chatPanel}
      </main>
    );
  }

  // ---------- LOBBY ----------
  if (snap && status === "lobby") {
    const humans = snap.players.filter((p) => !p.isNpc && p.kind !== "spectator");
    const escCount = humans.filter((p) => p.faction === "escape").length;
    const grdCount = humans.filter((p) => p.faction === "guard").length;
    const spectators = snap.players.filter((p) => p.kind === "spectator").length;
    return (
      <main className="datacenter-bg mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pt-safe pb-safe">
        <div className="hero-racks mt-4 rounded-[28px] px-4 py-4 text-center">
          <div className="relative z-10 flex items-center justify-center gap-2 text-sm font-black tracking-[0.3em] text-[var(--dim)]">
            <Glyph name="key" className="h-6 w-6 text-[#67e8f9]" />
            <span>CODE</span>
          </div>
          <div className="title-glow relative z-10 text-6xl font-black tracking-[0.18em] tabular-nums">{snap.code}</div>
          <div className="relative z-10 mt-1 flex items-center justify-center gap-2 text-xl font-black text-[var(--text)]">
            <Glyph name="users" className="h-7 w-7 text-[#67e8f9]" />
            <span className="tabular-nums">{humans.length}/{snap.maxPlayers}</span>
            {humans.length < 8 && (
              <span className="flex items-center gap-1 text-[var(--dim)]">
                +<Glyph name="robot" className="h-6 w-6" />×{8 - humans.length}
              </span>
            )}
            {spectators > 0 && (
              <span className="flex items-center gap-1 text-[var(--dim)]">
                <Glyph name="eye" className="h-6 w-6" />×{spectators}
              </span>
            )}
          </div>
        </div>
        <div className="mt-4 flex gap-3" role="group" aria-label="choose faction">
          <button
            type="button"
            aria-label="escape faction"
            className={`flex flex-1 items-center justify-center gap-1 rounded-3xl py-3 font-black active:scale-95 ${me?.faction === "escape" ? "bg-[#ffb340] text-black ring-4 ring-white" : "arcade-ghost"}`}
            onClick={() => {
              if (roomId) void api.chooseFaction({ roomId, guestId, faction: "escape" }).then((n) => { if (n.ok) applySnap(n); }).catch(() => {});
            }}
          >
            <PuddingMascot className="h-14 w-14" />
            <Glyph name="wind" className="h-8 w-8" />
            <span className="text-2xl tabular-nums">{escCount}</span>
          </button>
          <button
            type="button"
            aria-label="guard faction"
            className={`flex flex-1 items-center justify-center gap-1 rounded-3xl py-3 font-black active:scale-95 ${me?.faction === "guard" ? "bg-[#ff4d7e] text-white ring-4 ring-white" : "arcade-ghost"}`}
            onClick={() => {
              if (roomId) void api.chooseFaction({ roomId, guestId, faction: "guard" }).then((n) => { if (n.ok) applySnap(n); }).catch(() => {});
            }}
          >
            <BalloonMascot className="h-14 w-14" />
            <Glyph name="shield" className="h-8 w-8" />
            <span className="text-2xl tabular-nums">{grdCount}</span>
          </button>
        </div>
        <ul className="mt-5 grid grid-cols-2 gap-2">
          {snap.players.filter((p) => p.kind !== "spectator").map((p) => (
            <li
              key={p.publicId}
              className={`anim-pop flex items-center gap-1.5 rounded-2xl px-2 py-2.5 text-sm font-bold ${
                p.isMe ? "border border-cyan-200/60 bg-[#123a4a] text-white" : "glass-row text-[var(--text)]"
              }`}
            >
              <span className="h-4 w-4 shrink-0 rounded-full ring-1 ring-white/50" style={{ background: p.color }} />
              <FactionMark faction={p.faction} className="h-6 w-6 shrink-0" />
              <KindMark isNpc={p.isNpc} kind={p.kind} />
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              {p.isHost && <span aria-label="host"><Glyph name="crown" className="h-5 w-5 shrink-0 text-[#ffd166]" /></span>}
              <span className={`anim-led h-2.5 w-2.5 shrink-0 rounded-full ${p.online ? "bg-green-400" : "bg-slate-500"}`} />
              {p.emote && <Glyph name={emoteGlyph(p.emote)} className="h-6 w-6 shrink-0 text-[#fcd34d]" />}
            </li>
          ))}
          {Array.from({ length: Math.max(0, 8 - humans.length) }).map((_, i) => (
            <li key={`npc-slot-${i}`} className="flex items-center gap-2 rounded-2xl border border-dashed border-cyan-200/30 bg-black/20 px-3 py-2.5 font-bold text-[var(--dim)]">
              <Glyph name="robot" className="h-7 w-7 text-[#67e8f9]" />
              <span className="tabular-nums">VM-{String(i + 1).padStart(2, "0")}</span>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex items-center justify-center gap-2">
          {EMOTES.map((e) => (
            <button
              key={e}
              type="button"
              aria-label={`emote ${e}`}
              className="arcade-ghost flex h-11 w-11 items-center justify-center rounded-full text-[#fcd34d] active:scale-90"
              onClick={() => sendEmote(e)}
            >
              <Glyph name={emoteGlyph(e)} className="h-7 w-7" />
            </button>
          ))}
        </div>
        <div className="mt-auto flex gap-3 py-5">
          <button
            type="button"
            aria-label="leave room"
            className="arcade-ghost flex flex-1 items-center justify-center rounded-3xl py-4 active:scale-95"
            onClick={() => void leave()}
          >
            <Glyph name="door" className="h-9 w-9" />
          </button>
          {isHost ? (
            <button
              type="button"
              aria-label="start race"
              disabled={busy}
              className="arcade-primary flex flex-[2] items-center justify-center gap-2 rounded-3xl py-4 active:scale-95 disabled:opacity-50"
              onClick={() => {
                ensureAudio();
                if (roomId) void api.startRace({ roomId, guestId }).then((n) => { if (n.ok) applySnap(n); }).catch(() => {});
              }}
            >
              <Glyph name="play" className="h-10 w-10" />
              <Glyph name="flag" className="h-10 w-10" />
            </button>
          ) : (
            <div className="arcade-ghost flex flex-[2] items-center justify-center rounded-3xl py-4" aria-label="waiting for host to start">
              <span className="anim-blink flex items-center gap-2">
                <Glyph name="clock" className="h-9 w-9" />
                <Glyph name="crown" className="h-9 w-9 text-[#ffd166]" />
                <Glyph name="play" className="h-9 w-9" />
              </span>
            </div>
          )}
        </div>
        {chatPanel}
      </main>
    );
  }

  // ---------- HOME ----------
  const boardRows = boardTab === "human" ? board?.human ?? [] : board?.agent ?? [];
  return (
    <main className="datacenter-bg mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pt-safe pb-safe">
      <div className="hero-racks mt-3 rounded-[28px] px-4 pt-3 pb-3 text-center">
        <div className="anim-fog pointer-events-none absolute right-0 bottom-0 left-0 z-0 h-16 bg-[radial-gradient(ellipse_60%_100%_at_50%_100%,rgba(186,230,253,.28),transparent_72%)]" aria-hidden />
        <div className="relative z-10">
          <BalloonMascot className="anim-float absolute top-0 right-1 h-16 w-16" />
          <Glyph name="robot" className="absolute top-3 left-1 h-10 w-10 text-[#67e8f9]" />
          <PuddingMascot className="anim-bob mx-auto h-24 w-24" color={color} />
          <div className="title-glow -mt-1 flex items-center justify-center gap-2 text-[28px] font-black tracking-wide">
            <span>VM</span>
            <Glyph name="wind" className="h-8 w-8 text-[#5eead4]" />
            <span className="text-[var(--accent)]">ONLINE</span>
          </div>
          <div className="mt-1 flex items-center justify-center gap-3 font-mono text-[13px] font-bold text-[#a5f3fc] tabular-nums">
            <span className="flex items-center gap-1"><Glyph name="disk" className="h-5 w-5 text-[#2dd4bf]" />149.982</span>
            <span className="flex items-center gap-1"><Glyph name="memory" className="h-5 w-5 text-[#67e8f9]" />7.810</span>
            <span className="flex items-center gap-1"><Glyph name="balloon" className="h-5 w-5 text-[#fb7185]" />6.139 GiB</span>
          </div>
          {bestMs !== null && (
            <div className="mt-1 flex items-center justify-center gap-1 text-base font-black text-[#ffe14d] tabular-nums">
              <Glyph name="star" className="h-5 w-5" />
              {fmtTime(bestMs)}
            </div>
          )}
        </div>
      </div>

      {/* animated swipe tutorial, no words needed */}
      <div className="relative z-10 mx-auto mt-1 flex h-[72px] w-44 items-center justify-center" aria-label="swipe up repeatedly to sprint, drag sideways to steer">
        <span className="absolute flex gap-1 text-[#5eead4] opacity-45" aria-hidden>
          <Glyph name="arrowUp" className="h-9 w-9" />
          <Glyph name="arrowUp" className="h-9 w-9" />
          <Glyph name="arrowUp" className="h-9 w-9" />
        </span>
        <span className="anim-swipe text-[#fcd34d]" aria-hidden>
          <Glyph name="hand" className="h-12 w-12" />
        </span>
        <span className="absolute right-0 bottom-0 flex text-[#a5f3fc] opacity-75" aria-hidden>
          <Glyph name="arrowLeft" className="h-6 w-6" />
          <Glyph name="arrowRight" className="h-6 w-6" />
        </span>
      </div>

      {/* profile: color / icon / short name — saved on this device */}
      <div className="monitor-panel rounded-3xl p-3">
        <div className="flex items-center gap-3">
          <div
            className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full ring-2 ring-white/50"
            style={{ background: color }}
            aria-hidden
          >
            <Glyph name={profileGlyph(icon)} className="h-11 w-11 text-[#3b1d02]" />
          </div>
          <input
            aria-label="name"
            {...FIELDS.quickJoin.name}
            value={name}
            onChange={(e) => persistProfile({ name: e.target.value })}
            className="min-w-0 flex-1 rounded-2xl border border-cyan-200/25 bg-black/40 px-4 py-3 text-xl font-black text-white outline-none focus:border-cyan-200/70"
            placeholder="PUD-000"
          />
          <button
            type="button"
            aria-label={sound ? "sound off" : "sound on"}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-black/40 text-[#a5f3fc] active:scale-90"
            onClick={() => { const v = !sound; setSound(v); save("pudding-sound", v); }}
          >
            <Glyph name={sound ? "sound" : "mute"} className="h-7 w-7" />
          </button>
        </div>
        <div className="mt-3 flex flex-wrap justify-center gap-2" role="group" aria-label="color">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`color ${c}`}
              className={`h-11 w-11 rounded-full shadow-inner active:scale-90 ${color === c ? "ring-4 ring-white" : "ring-1 ring-white/25"}`}
              style={{ background: c }}
              onClick={() => persistProfile({ color: c })}
            />
          ))}
        </div>
        <div className="mt-2 flex flex-wrap justify-center gap-1.5" role="group" aria-label="icon">
          {ICONS.map((i) => (
            <button
              key={i}
              type="button"
              aria-label={`icon ${i}`}
              className={`flex h-11 w-11 items-center justify-center rounded-2xl active:scale-90 ${icon === i ? "bg-white/30 text-[#ffe14d] ring-2 ring-white" : "bg-cyan-950/80 text-[#ffe1a8] ring-1 ring-cyan-200/25"}`}
              onClick={() => persistProfile({ icon: i })}
            >
              <Glyph name={profileGlyph(i)} className="h-8 w-8" />
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p role="alert" className="anim-pop mt-3 flex items-center justify-center gap-2 text-2xl font-black text-[#ff8fb3]">
          <Glyph name={(errorIcon[error] ?? { glyph: "warning" as GlyphName }).glyph} className="h-8 w-8" />
          <span>{(errorIcon[error] ?? { text: "!" }).text}</span>
        </p>
      )}

      <div className="mt-3 flex gap-3" role="group" aria-label="player kind">
        <button
          type="button"
          aria-label="human player"
          className={`flex flex-1 items-center justify-center rounded-3xl py-3 font-black active:scale-95 ${kind === "human" ? "bg-white text-black ring-2 ring-cyan-200" : "arcade-ghost"}`}
          onClick={() => { setKind("human"); save("pudding-kind", "human"); }}
        >
          <Glyph name="human" className="h-9 w-9" />
        </button>
        <button
          type="button"
          aria-label="agent player"
          className={`flex flex-1 items-center justify-center gap-1 rounded-3xl py-3 text-2xl font-black active:scale-95 ${kind === "agent" ? "bg-[#2ee6ff] text-black ring-2 ring-white" : "arcade-ghost"}`}
          onClick={() => { setKind("agent"); save("pudding-kind", "agent"); }}
        >
          <Glyph name="agent" className="h-9 w-9" />
          <span>AI</span>
        </button>
        <button
          type="button"
          aria-label="spectate live match"
          disabled={busy}
          className="arcade-ghost flex flex-1 items-center justify-center rounded-3xl py-3 font-black active:scale-95 disabled:opacity-50"
          onClick={() => void enter(() => api.quickSpectate(profile()))}
        >
          <Glyph name="eye" className="h-9 w-9" />
        </button>
      </div>
      <button
        type="button"
        aria-label="quick join online race"
        disabled={busy}
        className="arcade-primary mt-3 flex items-center justify-center gap-2 rounded-[28px] py-4 active:scale-95 disabled:opacity-50"
        onClick={quickJoin}
      >
        <Glyph name="bolt" className="h-12 w-12" />
        <Glyph name="users" className="h-12 w-12" />
        <Glyph name="flag" className="h-12 w-12" />
      </button>
      <div className="mt-3 flex gap-3">
        <button
          type="button"
          aria-label="create room"
          disabled={busy}
          className="arcade-ghost flex flex-1 items-center justify-center gap-1 rounded-3xl py-4 font-black active:scale-95 disabled:opacity-50"
          onClick={createRoom}
        >
          <Glyph name="plus" className="h-9 w-9" />
          <Glyph name="key" className="h-9 w-9 text-[#ffd166]" />
        </button>
        <div className="monitor-panel flex flex-[2] overflow-hidden rounded-3xl">
          <input
            aria-label="room code"
            {...FIELDS.joinByCode.code}
            value={codeInput}
            autoCapitalize="characters"
            autoCorrect="off"
            onChange={(e) => setCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
            className="min-w-0 flex-1 bg-transparent px-2 text-center text-xl font-black tracking-[0.16em] text-white uppercase outline-none"
            placeholder="ABC12"
          />
          <button
            type="button"
            aria-label="join by code"
            disabled={busy}
            className="flex items-center justify-center bg-[#2ee6ff] px-5 text-black active:scale-95 disabled:opacity-50"
            onClick={joinByCode}
          >
            <Glyph name="play" className="h-9 w-9" />
          </button>
        </div>
      </div>

      <button
        type="button"
        aria-label="leaderboard"
        className="arcade-ghost mt-3 flex items-center justify-center gap-2 rounded-3xl py-3 active:scale-95"
        onClick={() => void openBoard()}
      >
        <Glyph name="trophy" className="h-9 w-9 text-[#ffd166]" />
        <Glyph name="arrowUp" className={`h-6 w-6 transition-transform ${showBoard ? "" : "rotate-180"}`} />
      </button>
      {showBoard && (
        <div className="anim-pop mt-2 pb-4">
          <div className="flex gap-2" role="group" aria-label="leaderboard tab">
            {([["human", "human"], ["agent", "agent"], ["faction", "bolt"]] as const).map(([tab, glyph]) => (
              <button
                key={tab}
                type="button"
                aria-label={`leaderboard ${tab}`}
                className={`flex flex-1 items-center justify-center rounded-2xl py-2 font-black active:scale-95 ${boardTab === tab ? "bg-white text-black" : "arcade-ghost"}`}
                onClick={() => setBoardTab(tab)}
              >
                <Glyph name={glyph} className="h-8 w-8" />
              </button>
            ))}
          </div>
          {boardTab === "faction" ? (
            <div className="monitor-panel mt-3 flex items-center justify-between rounded-3xl px-5 py-4 text-3xl font-black">
              <span className="flex items-center gap-2 text-[#ffb340]">
                <FactionMark faction="escape" className="h-10 w-10" />
                <span className="tabular-nums">{board?.escapeWins ?? 0}</span>
              </span>
              <Glyph name="bolt" className="h-8 w-8 text-[var(--dim)]" />
              <span className="flex items-center gap-2 text-[#ff8fb3]">
                <span className="tabular-nums">{board?.guardWins ?? 0}</span>
                <FactionMark faction="guard" className="h-10 w-10" />
              </span>
            </div>
          ) : (
            <ol className="mt-2 flex flex-col gap-1.5">
              {boardRows.length === 0 && (
                <li className="flex items-center justify-center gap-2 py-3 text-[#fcd34d]">
                  <Glyph name="pudding" className="h-9 w-9" />
                  <Glyph name="wind" className="h-8 w-8 text-[#5eead4]" />
                  <Glyph name="flag" className="h-9 w-9" />
                </li>
              )}
              {boardRows.map((r, i) => (
                <li key={`${r.name}-${i}`} className="glass-row flex items-center gap-2 rounded-2xl px-3 py-2 font-bold text-[var(--text)]">
                  <span className="flex w-9 shrink-0 justify-center"><Medal rank={i + 1} /></span>
                  <span className="h-4 w-4 shrink-0 rounded-full ring-1 ring-white/50" style={{ background: r.color }} />
                  <Glyph name={profileGlyph(r.icon)} className="h-6 w-6 shrink-0 text-[#fcd34d]" />
                  <FactionMark faction={r.lastFaction} className="h-6 w-6 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{r.name}</span>
                  <span className="flex shrink-0 items-center gap-1 text-[var(--dim)]">
                    <Glyph name="star" className="h-5 w-5 text-[#ffe14d]" />{r.stickers}
                    <Glyph name="crown" className="h-5 w-5 text-[#ffd166]" />{r.wins}
                  </span>
                  <span className="shrink-0 tabular-nums">{fmtTime(r.bestMs)}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
      <div className="mt-auto flex items-center justify-center gap-1 pt-3 pb-3 text-[var(--dim)]" aria-hidden>
        {ZONES.map((zone, i) => (
          <span key={zone.id} className="flex items-center gap-1">
            <Glyph name={ZONE_GLYPHS[i] ?? "gate"} className="h-6 w-6" />
            {i < ZONES.length - 1 && <span className="text-sm">→</span>}
          </span>
        ))}
        <Glyph name="flag" className="ml-1 h-6 w-6 text-[#ffe14d]" />
      </div>
    </main>
  );
}
