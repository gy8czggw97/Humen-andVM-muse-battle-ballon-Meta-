// 布丁 VM 大逃亡 Online — multiplayer room backend.
// Guest play only (anonymous guestId from the client's localStorage).
// Position sync: clients batch-send their position ~3x/sec via updatePos and
// receive a full room snapshot back; lobby/countdown/finish poll getRoom.
// NPC fillers are always flagged isNpc so the UI can label them 🤖 — they are
// never presented as humans. Their progress is computed deterministically
// from race start time, so no background writer is needed.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, lte } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";

export const TRACK_LENGTH = 6000;
const MAX_PLAYERS = 16;
const NPC_FILL_TO = 8;
// Legitimate human physics (mirrors the client engine): faction base cap
// plus a per-level bonus, 70 while slowed. Swipe thrust can reach the cap
// almost instantly, so the acceleration envelope is generous — what it
// forbids is sustaining more than the cap, or banking distance faster
// than the cap integral over race time.
const ESCAPE_BASE_CAP = 175;
const GUARD_BASE_CAP = 168;
const SLOWED_CAP = 70;
const SLOW_DURATION_MS = 3500; // poke slow, set in tickWorld
const HUMAN_ACCEL = 2500; // units/sec^2 envelope for swipe thrust
const LANE_RATE = 5; // lane units/sec steering envelope (keyboard 1.9, swipe faster)
const ZONE_LEN = TRACK_LENGTH / 8;
const RACE_TIMEOUT_MS = 300_000;
const LOBBY_STALE_MS = 50_000;
// Agents poll far less often than humans: after their last command they stay
// "online" and the server keeps simulating their declared speed/lane for
// this long, so a 30s polling gap does not freeze or disconnect them.
const AGENT_GRACE_MS = 90_000;
const NODE_RADIUS = 240;
const NODE_RATE = 26; // capture charge/sec at weight 1, node centre
const NODE_NPC_WEIGHT = 0.6; // NPC presence counts, but less than human/agent
const NODE_RES_PER_SEC = 1.6;
const NODE_CAPTURE_BURST = 12;

const COLORS = [
  "#ffb340", "#ff4d7e", "#2ee6ff", "#7CFC6B",
  "#b78bff", "#ff7847", "#4da3ff", "#ffe14d",
] as const;
const ICONS = ["🍮", "🐱", "🐶", "🐰", "🦊", "🐼", "🐸", "🦄", "🐙", "🤖"] as const;
const EMOTES = ["😂", "😱", "🔥", "👏", "🆘", "🤝", "🎉", "🏳️"] as const;
const STICKERS = ["⭐", "🏅", "🍮", "🔥", "👑"] as const;
// Room chat (字少圖示多): short text only, server-enforced.
const CHAT_MAX_LEN = 60; // chars after cleaning
const CHAT_MIN_GAP_MS = 1_500; // per sender, anti-spam
const CHAT_WINDOW_MS = 10_000;
const CHAT_WINDOW_MAX = 5; // per sender per window
const CHAT_SNAPSHOT_MAX = 30; // messages carried in a room snapshot
const CHAT_ROOM_KEEP = 100; // rows kept per room
const CHAT_TTL_MS = 3 * 3600_000;
const NPC_NAMES = [
  "VM-01", "VM-02", "VM-03", "VM-04", "VM-05", "VM-06", "VM-07",
  "VM-08", "VM-09", "VM-10", "VM-11", "VM-12", "VM-13", "VM-14", "VM-15",
];

const guestId = z.string().regex(/^[A-Za-z0-9-]{8,64}$/);
const profile = {
  guestId,
  name: z.string().trim().min(1).max(12),
  color: z.enum(COLORS),
  icon: z.enum(ICONS),
  kind: z.enum(["human", "agent", "spectator"]).default("human"),
  faction: z.enum(["escape", "guard"]).optional(),
};
type Profile = { guestId: string; name: string; color: string; icon: string; kind: "human" | "agent" | "spectator"; faction?: "escape" | "guard" };
const NODE_DEFS = [
  { at: 900, icon: "⚙️" },
  { at: 2100, icon: "🧠" },
  { at: 3600, icon: "⚡" },
  { at: 5000, icon: "💾" },
] as const;
// Each faction builds its own capture charge (0..100) by being near the
// node; charges decay slowly when absent. (The old single tug-of-war
// progress cancelled out whenever both factions passed together, so nodes
// were never captured.) `progress` is kept as esc-grd for the ring UI.
interface NodeState { owner: "escape" | "guard" | null; progress: number; esc: number; grd: number }
interface TrapState { progress: number; lane: number; at: number }
function parseNodes(raw: string): NodeState[] {
  try {
    const arr = JSON.parse(raw) as Partial<NodeState>[];
    if (Array.isArray(arr) && arr.length === NODE_DEFS.length) {
      return arr.map((n) => {
        const legacy = typeof n.progress === "number" ? n.progress : 0;
        const esc = Math.max(0, Math.min(100, typeof n.esc === "number" ? n.esc : Math.max(0, legacy)));
        const grd = Math.max(0, Math.min(100, typeof n.grd === "number" ? n.grd : Math.max(0, -legacy)));
        return {
          owner: n.owner === "escape" || n.owner === "guard" ? n.owner : null,
          progress: Math.max(-100, Math.min(100, esc - grd)),
          esc, grd,
        };
      });
    }
  } catch { /* fresh */ }
  return NODE_DEFS.map(() => ({ owner: null, progress: 0, esc: 0, grd: 0 }));
}
function parseTraps(raw: string): TrapState[] {
  try {
    const arr = JSON.parse(raw) as TrapState[];
    if (Array.isArray(arr)) return arr.filter((t) => Date.now() - t.at < 45_000);
  } catch { /* fresh */ }
  return [];
}
const roundTo = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits;
function levelOf(res: number): number {
  return Math.min(5, Math.floor(res / 36));
}

/** Speed cap for a faction at the room's current resource level. */
function factionCap(room: RoomRow, faction: "escape" | "guard"): number {
  return faction === "escape"
    ? ESCAPE_BASE_CAP + 7 * levelOf(room.escapeRes)
    : GUARD_BASE_CAP + 6 * levelOf(room.guardRes);
}

/** Route centre lane at a progress point (same curve the client draws). */
function routeCenter(progress: number): number {
  return Math.sin(progress * 0.0016) * 0.55 + Math.sin(progress * 0.00053 + 1.7) * 0.35;
}

/** Max distance coverable in dtSec starting at v0, accelerating at
 *  HUMAN_ACCEL up to cap (instant drop if v0 already exceeds cap). */
function maxAdvance(v0: number, dtSec: number, cap: number): { dist: number; vEnd: number } {
  if (dtSec <= 0) return { dist: 0, vEnd: Math.min(v0, cap) };
  const start = Math.min(v0, cap);
  const tReach = (cap - start) / HUMAN_ACCEL;
  if (dtSec <= tReach) {
    return { dist: start * dtSec + 0.5 * HUMAN_ACCEL * dtSec * dtSec, vEnd: start + HUMAN_ACCEL * dtSec };
  }
  return {
    dist: start * tReach + 0.5 * HUMAN_ACCEL * tReach * tReach + cap * (dtSec - tReach),
    vEnd: cap,
  };
}

/** Cumulative distance ceiling for a faction right now: the stored cap
 *  integral (advanced at each node tick with the then-current level)
 *  plus the current cap over the interval since that tick. Level bonuses
 *  therefore never apply retroactively to earlier race time. */
function capIntegralNow(room: RoomRow, faction: "escape" | "guard", now: number): number {
  if (!room.startAt) return 0;
  const stored = faction === "escape" ? room.escapeCapIntegral : room.guardCapIntegral;
  const from = Math.max(room.nodeTick, room.startAt);
  return stored + factionCap(room, faction) * Math.max(0, (now - from) / 1000);
}

/** The guestId is a secret credential: only its SHA-256 hash is stored,
 *  and snapshots expose a separate random publicId instead. */
async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function publicId(): string {
  return `p-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

function cleanName(raw: string): string {
  // Strip control chars / angle brackets, collapse spaces, cap length.
  const cleaned = raw.replace(/[<>\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  return (cleaned || "🍮").slice(0, 12);
}

/** Clean a chat body server-side: strip control chars / angle brackets,
 *  collapse whitespace, cap length. Client length checks are cosmetic. */
function cleanChat(raw: string): string {
  return raw.replace(/[<>\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, CHAT_MAX_LEN);
}

function roomCode(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}

/** Deterministic NPC progress (units) at elapsed seconds into the race. */
function npcProgress(speed: number, phase: number, elapsedSec: number): number {
  if (elapsedSec <= 0) return 0;
  return speed * elapsedSec + 16 * Math.sin(elapsedSec * 0.33 + phase) - 16 * Math.sin(phase);
}

function npcLane(progress: number, phase: number): number {
  // Follow the same route curve the client draws, with a personal wobble.
  const center = Math.sin(progress * 0.0016) * 0.55 + Math.sin(progress * 0.00053 + 1.7) * 0.35;
  return center + Math.sin(progress * 0.01 + phase) * 0.22;
}

/** Exact finish time (ms) for an NPC, by bisection on its progress curve. */
function npcFinishMs(speed: number, phase: number): number {
  let lo = 0;
  let hi = 400;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (npcProgress(speed, phase, mid) >= TRACK_LENGTH) hi = mid;
    else lo = mid;
  }
  return Math.round(hi * 1000);
}

type RoomRow = typeof schema.rooms.$inferSelect;
type PlayerRow = typeof schema.players.$inferSelect;

const playerSnapshot = z.object({
  publicId: z.string(),
  isMe: z.boolean(),
  name: z.string(),
  color: z.string(),
  icon: z.string(),
  isNpc: z.boolean(),
  isHost: z.boolean(),
  online: z.boolean(),
  progress: z.number(),
  lane: z.number(),
  speed: z.number(),
  balloon: z.number(),
  madness: z.number(),
  finishedMs: z.number().nullable(),
  emote: z.string().nullable(),
  emoteAt: z.number().nullable(),
  faction: z.enum(["escape", "guard"]),
  kind: z.enum(["human", "agent", "spectator", "npc"]),
  cagedUntil: z.number().nullable(),
  captures: z.number(),
  rescues: z.number(),
  pokes: z.number(),
  slowedUntil: z.number().nullable(),
  sticker: z.string().nullable(),
});

const roomSnapshot = z.object({
  ok: z.boolean(),
  error: z.string().nullable(),
  roomId: z.number().nullable(),
  code: z.string().nullable(),
  status: z.enum(["lobby", "racing", "finished"]).nullable(),
  startAt: z.number().nullable(),
  serverNow: z.number(),
  trackLength: z.number(),
  maxPlayers: z.number(),
  players: z.array(playerSnapshot),
  nodes: z.array(z.object({
    at: z.number(), icon: z.string(),
    owner: z.enum(["escape", "guard"]).nullable(), progress: z.number(),
  })),
  traps: z.array(z.object({ progress: z.number(), lane: z.number() })),
  escapeRes: z.number(),
  guardRes: z.number(),
  escapeLevel: z.number(),
  guardLevel: z.number(),
  winner: z.enum(["escape", "guard"]).nullable(),
  finishedAt: z.number().nullable(),
  nextAt: z.number().nullable(),
  chat: z.array(z.object({
    id: z.number(),
    senderPublicId: z.string(),
    name: z.string(),
    icon: z.string(),
    color: z.string(),
    faction: z.enum(["escape", "guard"]),
    kind: z.enum(["human", "agent", "spectator"]),
    body: z.string(),
    emote: z.string().nullable(),
    createdAt: z.number(),
    isMe: z.boolean(),
  })),
});

type RoomSnapshot = z.infer<typeof roomSnapshot>;

function emptySnapshot(error: string): RoomSnapshot {
  return {
    ok: false, error, roomId: null, code: null, status: null, startAt: null,
    serverNow: Date.now(), trackLength: TRACK_LENGTH, maxPlayers: MAX_PLAYERS,
    players: [], nodes: NODE_DEFS.map((n) => ({ at: n.at, icon: n.icon, owner: null, progress: 0 })),
    traps: [], escapeRes: 0, guardRes: 0, escapeLevel: 0, guardLevel: 0,
    winner: null, finishedAt: null, nextAt: null, chat: [],
  };
}

async function buildSnapshot(ctx: Ctx, room: RoomRow, myHash = ""): Promise<RoomSnapshot> {
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  const rows = await db
    .select()
    .from(schema.players)
    .where(eq(schema.players.roomId, room.id))
    .orderBy(asc(schema.players.joinedAt), asc(schema.players.id));
  const elapsedSec = room.startAt ? (now - room.startAt) / 1000 : 0;
  const players = rows.map((p) => {
    let progress = p.progress;
    let lane = p.lane;
    let speed = p.speed;
    let finishedMs = p.finishedMs;
    if (p.isNpc === 1 && room.status !== "lobby") {
      progress = Math.min(TRACK_LENGTH, Math.max(0, npcProgress(p.npcSpeed, p.npcPhase, elapsedSec)));
      lane = npcLane(progress, p.npcPhase);
      speed = progress >= TRACK_LENGTH ? 0 : p.npcSpeed;
      if (progress >= TRACK_LENGTH) finishedMs = npcFinishMs(p.npcSpeed, p.npcPhase);
    }
    return {
      publicId: p.publicId,
      isMe: myHash !== "" && p.secretHash === myHash,
      name: p.name,
      color: p.color,
      icon: p.icon,
      isNpc: p.isNpc === 1,
      isHost: p.publicId === room.hostGuest,
      online: p.isNpc === 1 || now - p.lastSeen < (p.kind === "agent" ? AGENT_GRACE_MS : 12_000),
      progress: roundTo(progress, 1),
      lane: roundTo(lane, 3),
      speed: Math.round(speed),
      balloon: roundTo(p.balloon, 3),
      madness: roundTo(p.madness, 1),
      finishedMs,
      emote: p.emoteAt && now - p.emoteAt < 4000 ? p.emote : null,
      emoteAt: p.emoteAt,
      faction: p.faction,
      kind: p.isNpc === 1 ? "npc" as const : p.kind,
      cagedUntil: p.cagedUntil,
      captures: p.captures,
      rescues: p.rescues,
      pokes: p.pokes,
      slowedUntil: p.slowedUntil,
      sticker: p.stickerAt && now - p.stickerAt < 20000 ? p.sticker : null,
    };
  });
  // Same-room chat only: rows are keyed by roomId and snapshots are only
  // built for verified members, so other rooms never see these.
  const chatRows = await db
    .select()
    .from(schema.chatMessages)
    .where(eq(schema.chatMessages.roomId, room.id))
    .orderBy(desc(schema.chatMessages.id))
    .limit(CHAT_SNAPSHOT_MAX);
  const myPublicId = rows.find((p) => myHash !== "" && p.secretHash === myHash)?.publicId ?? "";
  const chat = chatRows.reverse().map((m) => ({
    id: m.id, senderPublicId: m.senderPublicId, name: m.senderName,
    icon: m.senderIcon, color: m.senderColor, faction: m.faction,
    kind: m.kind, body: m.body, emote: m.emote, createdAt: m.createdAt,
    isMe: myPublicId !== "" && m.senderPublicId === myPublicId,
  }));
  return {
    ok: true, error: null, roomId: room.id, code: room.code,
    status: room.status, startAt: room.startAt, serverNow: now,
    trackLength: TRACK_LENGTH, maxPlayers: MAX_PLAYERS, players,
    nodes: parseNodes(room.nodes).map((n, i) => ({
      at: NODE_DEFS[i]?.at ?? 0, icon: NODE_DEFS[i]?.icon ?? "⚙️",
      owner: n.owner, progress: roundTo(Math.max(-100, Math.min(100, n.esc - n.grd)), 1),
    })),
    traps: parseTraps(room.traps).map((t) => ({ progress: t.progress, lane: t.lane })),
    escapeRes: roundTo(room.escapeRes, 1), guardRes: roundTo(room.guardRes, 1),
    escapeLevel: levelOf(room.escapeRes), guardLevel: levelOf(room.guardRes),
    winner: room.winner, finishedAt: room.finishedAt,
    nextAt: room.status === "finished" && room.finishedAt ? room.finishedAt + 25_000 : null,
    chat,
  };
}

/** Remove stale lobby guests, transfer host, drop empty/ancient rooms.
 *  `keepHash` spares the caller's own seat: a guest reconnecting through
 *  quickJoin/agentJoin must find its old row (faction/score/kind intact),
 *  not have housekeeping reap it first and land as a brand-new player. */
async function housekeep(ctx: Ctx, keepHash = ""): Promise<void> {
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  await db.delete(schema.rooms).where(lt(schema.rooms.createdAt, now - 3 * 3600_000));
  await db.delete(schema.stickerGifts).where(lt(schema.stickerGifts.createdAt, now - 3 * 3600_000));
  await db.delete(schema.chatMessages).where(lt(schema.chatMessages.createdAt, now - CHAT_TTL_MS));
  const stale = await db
    .select()
    .from(schema.players)
    .where(and(eq(schema.players.isNpc, 0), lt(schema.players.lastSeen, now - LOBBY_STALE_MS)))
    .limit(64);
  for (const p of stale) {
    if (keepHash !== "" && p.secretHash === keepHash) continue;
    if (p.kind === "agent" && now - p.lastSeen < 120_000) continue;
    const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, p.roomId));
    if (!room) {
      await db.delete(schema.players).where(eq(schema.players.id, p.id));
      continue;
    }
    if (room.status === "lobby") {
      await db.delete(schema.players).where(eq(schema.players.id, p.id));
      await fixHost(ctx, room);
    }
  }
}

async function fixHost(ctx: Ctx, room: RoomRow): Promise<void> {
  const db = ctx.db<typeof schema>();
  const humans = await db
    .select()
    .from(schema.players)
    .where(and(eq(schema.players.roomId, room.id), eq(schema.players.isNpc, 0)))
    .orderBy(asc(schema.players.joinedAt), asc(schema.players.id));
  const first = humans[0];
  if (!first) {
    await db.delete(schema.players).where(eq(schema.players.roomId, room.id));
    await db.delete(schema.rooms).where(eq(schema.rooms.id, room.id));
    return;
  }
  if (!humans.some((h) => h.publicId === room.hostGuest)) {
    await db.update(schema.rooms).set({ hostGuest: first.publicId, hostPublicId: first.publicId }).where(eq(schema.rooms.id, room.id));
  }
}

async function joinRoomRow(
  ctx: Ctx,
  room: RoomRow,
  args: Profile,
): Promise<RoomSnapshot> {
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  const existing = await db
    .select()
    .from(schema.players)
    .where(eq(schema.players.roomId, room.id));
  const myHash = await hashSecret(args.guestId);
  const me = existing.find((p) => p.secretHash === myHash);
  if (me) {
    // Reconnect: same seat, no duplicate slot. Faction, progress and the
    // captures/rescues/pokes score are untouched; only profile + presence
    // refresh. The human/agent kind marker is preserved exactly as first
    // seated, whichever entry point the reconnect comes through (an agent
    // rejoining via the human UI stays an agent; a human arriving via the
    // agent entry point stays human). The one transition allowed is
    // spectator -> player between races (lobby/podium), so a spectator is
    // not stuck watching forever once they decide to play; mid-race a
    // spectator stays a spectator until the next race.
    let kind = me.kind;
    let faction = me.faction;
    if (me.kind === "spectator" && args.kind !== "spectator" && room.status !== "racing") {
      const racers = existing.filter((p) => p.isNpc === 0 && p.kind !== "spectator");
      if (racers.length < MAX_PLAYERS) {
        kind = args.kind;
        const esc = racers.filter((p) => p.faction === "escape").length;
        const grd = racers.filter((p) => p.faction === "guard").length;
        faction = args.faction ?? (esc <= grd ? "escape" : "guard");
        if (faction === "escape" && esc > grd) faction = "guard";
        if (faction === "guard" && grd > esc) faction = "escape";
      }
    }
    await db
      .update(schema.players)
      .set({ name: cleanName(args.name), color: args.color, icon: args.icon, lastSeen: now, kind, faction })
      .where(eq(schema.players.id, me.id));
  } else {
    if (room.status !== "lobby" && args.kind !== "spectator") return emptySnapshot("racing");
    const humans = existing.filter((p) => p.isNpc === 0 && p.kind !== "spectator").length;
    if (args.kind !== "spectator" && humans >= MAX_PLAYERS) return emptySnapshot("full");
    // Auto-balance factions when the player did not pick a side.
    const esc = existing.filter((p) => p.isNpc === 0 && p.kind !== "spectator" && p.faction === "escape").length;
    const grd = existing.filter((p) => p.isNpc === 0 && p.kind !== "spectator" && p.faction === "guard").length;
    let faction = args.faction ?? (esc <= grd ? "escape" : "guard");
    // Balance guard: joining a chosen side may not stack it beyond +1
    // over the other side (esc already ahead -> seat on guard instead).
    if (faction === "escape" && esc > grd) faction = "guard";
    if (faction === "guard" && grd > esc) faction = "escape";
    const pid = publicId();
    await db.insert(schema.players).values({
      roomId: room.id,
      guestId: pid,
      publicId: pid,
      secretHash: myHash,
      name: cleanName(args.name),
      color: args.color,
      icon: args.icon,
      isNpc: 0,
      progress: 0, lane: 0, speed: 0,
      balloon: 6.139, madness: 50,
      faction, kind: args.kind,
      lastSeen: now, posAt: now, joinedAt: now,
    });
  }
  ctx.invalidateQueries();
  const [fresh] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, room.id));
  if (!fresh) return emptySnapshot("gone");
  // Catch the world up on (re)join so a returning agent sees its simulated
  // progress / node state, not the stale row from before it went quiet.
  const ticked = await tickWorld(ctx, fresh);
  return buildSnapshot(ctx, await maybeFinishRoom(ctx, ticked), myHash);
}

async function createRoomRow(
  ctx: Ctx,
  args: Profile,
  isPrivate = false,
): Promise<RoomSnapshot> {
  const db = ctx.db<typeof schema>();
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = roomCode();
    const clash = await db.select().from(schema.rooms).where(eq(schema.rooms.code, code));
    if (clash.length > 0) continue;
    const [room] = await db
      .insert(schema.rooms)
      .values({ code, status: "lobby", hostGuest: "", createdAt: Date.now(), isPrivate: isPrivate ? 1 : 0 })
      .returning();
    if (room) {
      const snap = await joinRoomRow(ctx, room, args);
      const me = snap.players.find((p) => p.isMe);
      if (me) {
        await db.update(schema.rooms)
          .set({ hostGuest: me.publicId, hostPublicId: me.publicId })
          .where(eq(schema.rooms.id, room.id));
        const [fresh] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, room.id));
        if (fresh) return buildSnapshot(ctx, fresh, await hashSecret(args.guestId));
      }
      return snap;
    }
  }
  return emptySnapshot("busy");
}

/** The live room this guest already has a seat in, if any: lobby/racing
 *  within 10 minutes of last presence, or the podium shortly after the
 *  finish (so a disconnect on the podium rejoins the same room and rides
 *  the auto-next race instead of starting over elsewhere). Shared by
 *  quickJoin and agentJoin so both identities reconnect identically. */
async function findReconnectRoom(ctx: Ctx, myHash: string): Promise<RoomRow | null> {
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  const mine = await db
    .select()
    .from(schema.players)
    .where(eq(schema.players.secretHash, myHash))
    .orderBy(desc(schema.players.joinedAt), desc(schema.players.id));
  for (const p of mine) {
    if (now - p.lastSeen >= 10 * 60_000) continue;
    const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, p.roomId));
    if (!room) continue;
    if (room.status !== "finished") return room;
    if (room.finishedAt && now - room.finishedAt < 120_000) return room;
  }
  return null;
}

async function finishRoom(ctx: Ctx, room: RoomRow, winner: "escape" | "guard"): Promise<RoomRow> {
  const db = ctx.db<typeof schema>();
  if (room.status === "finished") return room;
  const now = Date.now();
  // Atomic claim: only the caller whose conditional update actually flips
  // racing -> finished settles the match. Concurrent polls that both read
  // "racing" cannot double-count faction wins or per-player races/wins.
  const claimed = await db.update(schema.rooms)
    .set({ status: "finished", winner, finishedAt: now })
    .where(and(eq(schema.rooms.id, room.id), eq(schema.rooms.status, "racing")))
    .returning();
  if (claimed.length === 0) {
    const [fresh] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, room.id));
    return fresh ?? room;
  }
  // Faction win counter persists across the auto-next race (counting
  // currently-finished rooms made the faction board go backwards).
  const winKey = winner === "escape" ? "escape_wins" : "guard_wins";
  const [counter] = await db.select().from(schema.meta).where(eq(schema.meta.key, winKey));
  if (counter) {
    await db.update(schema.meta).set({ value: counter.value + 1 }).where(eq(schema.meta.key, winKey));
  } else {
    await db.insert(schema.meta).values({ key: winKey, value: 1 });
  }
  // Season record for every human/agent racer: races +1, wins +1 when
  // their faction won. NPCs and spectators never enter either board.
  const ps = await db.select().from(schema.players).where(eq(schema.players.roomId, room.id));
  for (const p of ps) {
    if (p.isNpc === 1 || (p.kind !== "human" && p.kind !== "agent")) continue;
    const [existing] = await db.select().from(schema.scores)
      .where(eq(schema.scores.guestId, p.secretHash));
    if (existing) {
      await db.update(schema.scores).set({
        name: p.name, color: p.color, icon: p.icon,
        kind: p.kind, lastFaction: p.faction,
        wins: existing.wins + (p.faction === winner ? 1 : 0),
        races: existing.races + 1,
        updatedAt: now,
      }).where(eq(schema.scores.guestId, p.secretHash));
    } else {
      await db.insert(schema.scores).values({
        guestId: p.secretHash, name: p.name, color: p.color, icon: p.icon,
        bestMs: null, wins: p.faction === winner ? 1 : 0, races: 1,
        kind: p.kind, lastFaction: p.faction, updatedAt: now,
      });
    }
  }
  ctx.invalidateQueries();
  return { ...room, status: "finished", winner, finishedAt: now };
}

async function maybeFinishRoom(ctx: Ctx, room: RoomRow): Promise<RoomRow> {
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  // Continuous matches: a finished room with players present auto-starts the
  // next race after the podium pause, so the room stays alive.
  if (room.status === "finished" && room.finishedAt && now - room.finishedAt > 25_000) {
    const ps = await db.select().from(schema.players).where(eq(schema.players.roomId, room.id));
    const present = ps.some((p) => p.isNpc === 0 && p.kind !== "spectator" &&
      now - p.lastSeen < (p.kind === "agent" ? AGENT_GRACE_MS + 5_000 : 60_000));
    if (present) return startRaceInternal(ctx, room);
    return room;
  }
  if (room.status !== "racing" || !room.startAt) return room;
  // Earliest possible finish is ~TRACK/175 (~34s at base cap); before that (and
  // before timeout) no finish state can change, so skip the player scan.
  if (now - room.startAt < 28_000) return room;
  const players = await db.select().from(schema.players).where(eq(schema.players.roomId, room.id));
  const racers = players.filter((p) => p.kind !== "spectator");
  const escapees = racers.filter((p) => p.faction === "escape");
  // NPC escapees have no stored finishedMs (their progress is computed
  // from race start), so count them the same way tickWorld's win check
  // does — otherwise timeout settlement undercounts escapes and can
  // crown the guards in a race the escapees actually won.
  const elapsedSec = (now - room.startAt) / 1000;
  const escaped = escapees.filter((p) => p.finishedMs !== null ||
    (p.isNpc === 1 && npcProgress(p.npcSpeed, p.npcPhase, elapsedSec) >= TRACK_LENGTH)).length;
  const humans = racers.filter((p) => p.isNpc === 0);
  const allHumansDone =
    humans.length > 0 &&
    humans.every((h) => h.finishedMs !== null ||
      now - h.lastSeen > (h.kind === "agent" ? AGENT_GRACE_MS + 5_000 : 90_000));
  if (now - room.startAt > RACE_TIMEOUT_MS || allHumansDone) {
    return finishRoom(ctx, room, escaped * 2 > escapees.length ? "escape" : "guard");
  }
  return room;
}

/** Escape finish: record the personal best time only. Races/wins are
 *  settled once for everyone in finishRoom, by faction result — the old
 *  "wins = first to finish" disagreed with the faction winner and never
 *  counted guard players at all. */
async function recordBest(ctx: Ctx, player: PlayerRow, finishMs: number) {
  if (player.isNpc === 1 || (player.kind !== "human" && player.kind !== "agent")) return;
  const scoreKind = player.kind;
  const db = ctx.db<typeof schema>();
  const [existing] = await db
    .select()
    .from(schema.scores)
    .where(eq(schema.scores.guestId, player.secretHash));
  const now = Date.now();
  if (existing) {
    await db
      .update(schema.scores)
      .set({
        name: player.name, color: player.color, icon: player.icon,
        kind: scoreKind, lastFaction: player.faction,
        bestMs: existing.bestMs === null ? finishMs : Math.min(existing.bestMs, finishMs),
        updatedAt: now,
      })
      .where(eq(schema.scores.guestId, player.secretHash));
  } else {
    await db.insert(schema.scores).values({
      guestId: player.secretHash, name: player.name, color: player.color,
      icon: player.icon, bestMs: finishMs, wins: 0, races: 0,
      kind: scoreKind, lastFaction: player.faction,
      updatedAt: now,
    });
  }
}


/** Start (or auto-restart) a race: reset stats, balance NPC fill across
 *  both factions, clear nodes/traps/resources, set the countdown. */
async function startRaceInternal(ctx: Ctx, room: RoomRow): Promise<RoomRow> {
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  const ps = await db.select().from(schema.players).where(eq(schema.players.roomId, room.id));
  const humans = ps.filter((p) => p.isNpc === 0 && p.kind !== "spectator");
  for (const [idx, h] of humans.entries()) {
    // Route centre at progress 0 is ~0.347 with a ±0.62 corridor, so the
    // stagger must stay inside it or edge spawns eat an off-route penalty.
    const spawnLane = 0.35 + ((idx % 8) - 3.5) * 0.14 + (h.faction === "guard" ? 0.07 : 0);
    await db.update(schema.players).set({
      progress: 0, lane: spawnLane, speed: 0, balloon: 6.139, madness: 50,
      finishedMs: null, cagedUntil: null, slowedUntil: null,
      captures: 0, rescues: 0, pokes: 0, agentSpeed: 0, agentLane: spawnLane,
      // No residue from the previous race's podium/social state.
      emote: null, emoteAt: null, sticker: null, stickerAt: null,
      trapReadyAt: 0, lastAct: 0, offRouteSince: null, matchParticipant: 1,
      posAt: now, lastSeen: Math.max(h.lastSeen, now - 1000),
    }).where(eq(schema.players.id, h.id));
  }
  // Spectators watched this match; they are not participants for podium
  // sticker purposes even if they flip to player after the finish.
  await db.update(schema.players)
    .set({ matchParticipant: 0, offRouteSince: null })
    .where(and(eq(schema.players.roomId, room.id), eq(schema.players.kind, "spectator")));
  await db.delete(schema.players)
    .where(and(eq(schema.players.roomId, room.id), eq(schema.players.isNpc, 1)));
  let esc = humans.filter((h) => h.faction === "escape").length;
  let grd = humans.filter((h) => h.faction === "guard").length;
  const npcCount = Math.max(0, Math.min(MAX_PLAYERS - humans.length, NPC_FILL_TO - humans.length));
  for (let i = 0; i < npcCount; i++) {
    const faction = esc <= grd ? "escape" : "guard";
    if (faction === "escape") esc++; else grd++;
    const npcPid = publicId();
    await db.insert(schema.players).values({
      roomId: room.id, guestId: npcPid, publicId: npcPid, secretHash: "",
      name: NPC_NAMES[i] ?? `VM-${i + 1}`,
      color: COLORS[(i + 2) % COLORS.length] ?? "#2ee6ff",
      icon: "🤖", isNpc: 1, faction, kind: "npc",
      npcSpeed: faction === "guard" ? 80 + Math.random() * 30 : 86 + Math.random() * 34,
      npcPhase: Math.random() * Math.PI * 2,
      progress: 0, lane: 0, speed: 0, balloon: 6.139, madness: 50,
      lastSeen: now, posAt: now, joinedAt: now + i,
    });
  }
  const startAt = now + 3600;
  await db.update(schema.rooms).set({
    status: "racing", startAt, winner: null, finishedAt: null,
    nodes: JSON.stringify(NODE_DEFS.map(() => ({ owner: null, progress: 0, esc: 0, grd: 0 }))),
    traps: "[]", escapeRes: 0, guardRes: 0, nodeTick: startAt,
    escapeCapIntegral: 0, guardCapIntegral: 0,
  }).where(eq(schema.rooms.id, room.id));
  ctx.invalidateQueries();
  const [fresh] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, room.id));
  return fresh ?? { ...room, status: "racing", startAt };
}

/** World simulation tick, run on position sync / state reads: agent movement,
 *  node capture + resource growth, capture/rescue/poke interactions, win check.
 *  All inputs are treated purely as game commands with server-side validation. */
async function tickWorld(ctx: Ctx, room: RoomRow): Promise<RoomRow> {
  if (room.status !== "racing" || !room.startAt) return room;
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  if (now < room.startAt) return room;
  const rows = await db.select().from(schema.players).where(eq(schema.players.roomId, room.id));
  const elapsedSec = (now - room.startAt) / 1000;
  interface Body { row: PlayerRow; progress: number; startProgress: number; lane: number; speed: number; fields: Set<string> }
  const bodies: Body[] = rows
    .filter((r) => r.kind !== "spectator")
    .map((row) => {
      if (row.isNpc === 1) {
        const progress = Math.min(TRACK_LENGTH, Math.max(0, npcProgress(row.npcSpeed, row.npcPhase, elapsedSec)));
        return { row, progress, startProgress: progress, lane: npcLane(progress, row.npcPhase), speed: progress >= TRACK_LENGTH ? 0 : row.npcSpeed, fields: new Set<string>() };
      }
      return { row, progress: row.progress, startProgress: row.progress, lane: row.lane, speed: row.speed, fields: new Set<string>() };
    });

  // Agent movement: declarative speed/lane targets, simulated server-side.
  // An agent that stops polling keeps moving at its declared target until
  // AGENT_GRACE_MS after its last command; the next tick (whoever polls)
  // integrates the whole silent gap in <=0.5s substeps, so acceleration and
  // the speed cap apply honestly instead of teleporting at final speed.
  for (const b of bodies) {
    const r = b.row;
    if (r.kind !== "agent" || r.isNpc === 1 || r.finishedMs !== null) continue;
    const from = Math.max(r.posAt, room.startAt);
    const until = Math.min(now, r.lastSeen + AGENT_GRACE_MS);
    const dtTotal = Math.max(0, (until - from) / 1000);
    if (dtTotal <= 0) continue;
    const caged = r.cagedUntil !== null && r.cagedUntil > now;
    const cap = factionCap(room, r.faction);
    const target = caged ? 0 : Math.min(r.agentSpeed, r.slowedUntil && r.slowedUntil > now ? SLOWED_CAP : cap);
    const steps = Math.min(240, Math.ceil(dtTotal / 0.5));
    const dt = dtTotal / steps;
    let finishAtMs: number | null = null;
    for (let i = 0; i < steps; i++) {
      b.speed = Math.max(0, b.speed + Math.max(-140 * dt, Math.min(95 * dt, target - b.speed)));
      b.progress = Math.min(TRACK_LENGTH, b.progress + b.speed * dt);
      b.lane += Math.max(-1.7 * dt, Math.min(1.7 * dt, r.agentLane - b.lane));
      if (b.progress >= TRACK_LENGTH && finishAtMs === null) {
        finishAtMs = from + (i + 1) * dt * 1000;
        b.speed = 0;
        break;
      }
    }
    // Anti-teleport clamp: never advance faster than the faction cap.
    b.progress = Math.min(b.progress, b.startProgress + cap * dtTotal);
    for (const f of ["progress", "lane", "speed", "posAt", "finishedMs"]) b.fields.add(f);
    if (finishAtMs !== null && r.finishedMs === null) {
      r.finishedMs = Math.max(1000, Math.round(finishAtMs - room.startAt));
      if (r.faction === "escape") await recordBest(ctx, r, r.finishedMs);
    }
  }

  // Interactions: capture / poke / rescue. Spawn grace: nobody can be
  // captured or poked in the first 5s, while the pack is still stacked up.
  const interactionsLive = now - room.startAt >= 5_000;
  const capturedBy = new Set<number>();
  for (const esc of bodies) {
    if (!interactionsLive) break;
    const r = esc.row;
    if (r.faction !== "escape" || r.isNpc === 1 || r.finishedMs !== null) continue;
    // Spawn zone is safe: idle guards cannot farm captures off idle escapees
    // who have not left the start line yet.
    if (esc.progress <= 140 && !(r.cagedUntil !== null && r.cagedUntil > now)) continue;
    const caged = r.cagedUntil !== null && r.cagedUntil > now;
    if (caged) {
      const rescuer = bodies.find((o) =>
        o !== esc && o.row.faction === "escape" && o.row.finishedMs === null &&
        !(o.row.cagedUntil !== null && o.row.cagedUntil > now) &&
        Math.abs(o.progress - esc.progress) < 48 && Math.abs(o.lane - esc.lane) < 0.55);
      if (rescuer) {
        r.cagedUntil = null;
        esc.fields.add("cagedUntil");
        if (rescuer.row.isNpc === 0) { rescuer.row.rescues += 1; rescuer.fields.add("rescues"); }
      }
      continue;
    }
    for (const grd of bodies) {
      const g = grd.row;
      if (g.faction !== "guard" || g.finishedMs !== null) continue;
      if (Math.abs(grd.progress - esc.progress) > 30 || Math.abs(grd.lane - esc.lane) > 0.38) continue;
      const guardSlowed = g.slowedUntil !== null && g.slowedUntil > now;
      if (esc.speed > grd.speed + 35 && !guardSlowed) {
        // Poke: fast escapee pops the guard's balloon, guard slows down.
        g.slowedUntil = now + SLOW_DURATION_MS;
        g.balloon = Math.max(5.2, g.balloon - 0.35);
        grd.fields.add("slowedUntil"); grd.fields.add("balloon");
        r.pokes += 1;
        esc.fields.add("pokes");
      } else if (!guardSlowed && !capturedBy.has(g.id)) {
        // Capture: back to the last checkpoint, caged until rescued/timeout.
        // One capture per guard per tick — no mass-caging a stacked pack.
        capturedBy.add(g.id);
        r.cagedUntil = now + 9000;
        esc.progress = Math.floor(esc.progress / (TRACK_LENGTH / 8)) * (TRACK_LENGTH / 8);
        esc.speed = 0;
        esc.fields.add("cagedUntil"); esc.fields.add("progress"); esc.fields.add("speed");
        g.captures += 1;
        grd.fields.add("captures");
      }
      break;
    }
  }

  // NPC bodies only ever gain interaction fields (captures / slowedUntil /
  // balloon) here — their progress stays computed — and those must persist:
  // dropping them made NPC guard captures vanish each tick, so the guard
  // win threshold and the podium score disagreed with what happened.
  const writes: BatchItem<"sqlite">[] = bodies
    .filter((b) => b.fields.size > 0)
    .map((b) => {
      const all: Record<string, number | null> = {
        progress: b.progress, lane: b.lane, speed: b.speed,
        finishedMs: b.row.finishedMs, cagedUntil: b.row.cagedUntil,
        slowedUntil: b.row.slowedUntil, balloon: b.row.balloon,
        captures: b.row.captures, rescues: b.row.rescues, pokes: b.row.pokes,
        posAt: now,
      };
      const patch: Record<string, number | null> = {};
      for (const f of b.fields) patch[f] = all[f] ?? null;
      return db.update(schema.players).set(patch).where(eq(schema.players.id, b.row.id));
    });
  const [firstWrite, ...restWrites] = writes;
  if (firstWrite) await db.batch([firstWrite, ...restWrites]);

  // Node capture + resource growth (throttled, but integrated over the
  // real elapsed interval in <=0.5s substeps: NPC positions are exact at
  // any past instant, agents interpolate across their simulated movement,
  // so sparse polling no longer loses capture time).
  let nextRoom = room;
  if (now - room.nodeTick >= 450) {
    const from = Math.max(room.nodeTick, room.startAt);
    const dtReal = Math.min(180, Math.max(0, (now - from) / 1000));
    if (dtReal > 0) {
      const nodes = parseNodes(room.nodes);
      let escapeRes = room.escapeRes;
      let guardRes = room.guardRes;
      // Underdog compensation: the smaller faction grows resources faster.
      const escCount = bodies.filter((b) => b.row.faction === "escape").length;
      const grdCount = bodies.filter((b) => b.row.faction === "guard").length;
      const escBoost = escCount < grdCount ? 1.5 : 1;
      const grdBoost = grdCount < escCount ? 1.5 : 1;
      const steps = Math.min(360, Math.ceil(dtReal / 0.5));
      const step = dtReal / steps;
      for (let i = 0; i < steps; i++) {
        const tOffset = (i + 0.5) * step; // seconds after `from`
        const atMs = from + tOffset * 1000;
        const elapsedAt = (from - room.startAt) / 1000 + tOffset;
        // Body positions at this substep instant.
        const placed = bodies.flatMap((b) => {
          const r = b.row;
          if (r.cagedUntil !== null && r.cagedUntil > now) return [];
          if (r.isNpc === 1) {
            const pos = npcProgress(r.npcSpeed, r.npcPhase, elapsedAt);
            return pos < TRACK_LENGTH ? [{ faction: r.faction, weight: NODE_NPC_WEIGHT, pos }] : [];
          }
          if (r.finishedMs !== null && r.kind !== "agent") return [];
          if (r.kind === "agent") {
            // Present while inside the grace window after its last command.
            if (atMs > r.lastSeen + AGENT_GRACE_MS) return [];
            const pos = b.startProgress + (b.progress - b.startProgress) * (tOffset / dtReal);
            return pos < TRACK_LENGTH ? [{ faction: r.faction, weight: 1, pos }] : [];
          }
          // Human: only while recently present; parked near a node counts
          // for the whole interval, a long-gone tab does not.
          if (now - r.lastSeen > 15_000) return [];
          return [{ faction: r.faction, weight: 1, pos: b.progress }];
        });
        nodes.forEach((node, ni) => {
          const at = NODE_DEFS[ni]?.at ?? 0;
          let wEsc = 0;
          let wGrd = 0;
          for (const b of placed) {
            const dist = Math.abs(b.pos - at);
            if (dist >= NODE_RADIUS) continue;
            const w = b.weight * (1 - 0.45 * (dist / NODE_RADIUS));
            if (b.faction === "escape") wEsc += w; else wGrd += w;
          }
          wEsc = Math.min(2.6, wEsc);
          wGrd = Math.min(2.6, wGrd);
          // Contested presence slows the opponent's build (and can push a
          // weakly-held charge back down) but never fully cancels it: the
          // faction that arrived first / heavier reaches 100 and captures.
          const netEsc = wEsc - 0.45 * wGrd;
          const netGrd = wGrd - 0.45 * wEsc;
          node.esc = wEsc > 0
            ? Math.max(0, Math.min(100, node.esc + NODE_RATE * netEsc * step))
            : Math.max(0, node.esc - (node.owner === "escape" ? 0.35 : 1.6) * step);
          node.grd = wGrd > 0
            ? Math.max(0, Math.min(100, node.grd + NODE_RATE * netGrd * step))
            : Math.max(0, node.grd - (node.owner === "guard" ? 0.35 : 1.6) * step);
          const escReady = node.esc >= 100 && node.owner !== "escape";
          const grdReady = node.grd >= 100 && node.owner !== "guard";
          if (escReady || grdReady) {
            const winner = escReady && grdReady
              ? (netEsc >= netGrd ? "escape" : "guard")
              : escReady ? "escape" : "guard";
            node.owner = winner;
            if (winner === "escape") {
              node.esc = 100;
              node.grd = Math.min(node.grd, 55);
              escapeRes += NODE_CAPTURE_BURST;
            } else {
              node.grd = 100;
              node.esc = Math.min(node.esc, 55);
              guardRes += NODE_CAPTURE_BURST;
            }
          } else if (node.owner === "escape" && node.esc <= 0) {
            node.owner = null;
          } else if (node.owner === "guard" && node.grd <= 0) {
            node.owner = null;
          }
          if (node.owner === "escape") escapeRes += NODE_RES_PER_SEC * escBoost * step;
          else if (node.owner === "guard") guardRes += NODE_RES_PER_SEC * grdBoost * step;
        });
      }
      for (const node of nodes) {
        node.progress = Math.max(-100, Math.min(100, node.esc - node.grd));
      }
      // Advance the speed-cap integrals with the pre-tick level over the
      // full interval (uncapped, unlike node growth): a level gained in
      // this tick raises the cap only from now on, never retroactively.
      const integralDt = Math.max(0, (now - from) / 1000);
      const escapeCapIntegral = room.escapeCapIntegral + factionCap(room, "escape") * integralDt;
      const guardCapIntegral = room.guardCapIntegral + factionCap(room, "guard") * integralDt;
      await db.update(schema.rooms).set({
        nodes: JSON.stringify(nodes), escapeRes, guardRes, nodeTick: now,
        traps: JSON.stringify(parseTraps(room.traps)),
        escapeCapIntegral, guardCapIntegral,
      }).where(eq(schema.rooms.id, room.id));
      nextRoom = {
        ...room, nodes: JSON.stringify(nodes), escapeRes, guardRes, nodeTick: now,
        escapeCapIntegral, guardCapIntegral,
      };
    }
  }

  // Win check.
  const escapees = bodies.filter((b) => b.row.faction === "escape");
  const escaped = escapees.filter((b) => b.row.finishedMs !== null ||
    (b.row.isNpc === 1 && b.progress >= TRACK_LENGTH)).length;
  const captures = bodies.reduce((sum, b) => sum + b.row.captures, 0);
  if (escapees.length > 0 && escaped * 2 > escapees.length) {
    return finishRoom(ctx, nextRoom, "escape");
  }
  if (captures >= Math.max(4, escapees.length * 2)) {
    return finishRoom(ctx, nextRoom, "guard");
  }
  return nextRoom;
}

/** Place a guard trap for a racing human/agent guard. Spectators, NPCs,
 *  escapees and already-finished guards cannot place traps. The cooldown
 *  is claimed with a conditional update so concurrent calls cannot both
 *  place one. Callers tick the world first so the trap lands at the
 *  player's current simulated position. */
async function placeTrapInternal(ctx: Ctx, room: RoomRow, me: PlayerRow): Promise<RoomRow> {
  if (room.status !== "racing" || me.faction !== "guard" || me.isNpc === 1 ||
      me.kind === "spectator" || me.finishedMs !== null) {
    return room;
  }
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  const claimed = await db.update(schema.players)
    .set({ trapReadyAt: now + 18_000 })
    .where(and(eq(schema.players.id, me.id), lte(schema.players.trapReadyAt, now)))
    .returning();
  if (claimed.length === 0) return room;
  const traps = [...parseTraps(room.traps), { progress: me.progress, lane: me.lane, at: now }].slice(-16);
  await db.update(schema.rooms).set({ traps: JSON.stringify(traps) }).where(eq(schema.rooms.id, room.id));
  ctx.invalidateQueries();
  return { ...room, traps: JSON.stringify(traps) };
}

export const Actions = {
  quickJoin: defineAction({
    description: "Join the fullest open lobby (or create one) as a guest and return the room snapshot.",
    request: z.object(profile),
    response: roomSnapshot,
    async handler(ctx, args): Promise<RoomSnapshot> {
      const myHash = await hashSecret(args.guestId);
      await housekeep(ctx, myHash);
      const db = ctx.db<typeof schema>();
      // Reconnect: if this guest already has a seat in a live room (or on
      // a fresh podium), go back there with faction/score/kind intact.
      const reconnect = await findReconnectRoom(ctx, myHash);
      if (reconnect) return joinRoomRow(ctx, reconnect, args);
      // Matchmaking only ever seats strangers in public rooms: a private
      // invite-code room is reachable solely via joinByCode/agentJoin-code
      // (or reconnecting to a seat already held there, handled above).
      const lobbies = await db
        .select()
        .from(schema.rooms)
        .where(and(eq(schema.rooms.status, "lobby"), eq(schema.rooms.isPrivate, 0)))
        .orderBy(desc(schema.rooms.createdAt))
        .limit(30);
      let best: { room: RoomRow; humans: number } | null = null;
      if (lobbies.length > 0) {
        const ps = await db.select({ roomId: schema.players.roomId, isNpc: schema.players.isNpc, kind: schema.players.kind, lastSeen: schema.players.lastSeen })
          .from(schema.players)
          .where(inArray(schema.players.roomId, lobbies.map((r) => r.id)));
        for (const room of lobbies) {
          const humans = ps.filter((p) => p.roomId === room.id && p.isNpc === 0 &&
            Date.now() - p.lastSeen < (p.kind === "agent" ? 120_000 : LOBBY_STALE_MS)).length;
          if (humans > 0 && humans < MAX_PLAYERS && (!best || humans > best.humans)) {
            best = { room, humans };
          }
        }
      }
      if (best) return joinRoomRow(ctx, best.room, args);
      return createRoomRow(ctx, args);
    },
  }),

  createRoom: defineAction({
    description: "Create a new private room with an invite code and join it as host. Private rooms never appear in quick-match or spectate matchmaking; others enter only with the code.",
    request: z.object(profile),
    response: roomSnapshot,
    async handler(ctx, args): Promise<RoomSnapshot> {
      await housekeep(ctx);
      return createRoomRow(ctx, args, true);
    },
  }),

  joinByCode: defineAction({
    description: "Join a room by its 5-character invite code as a guest.",
    request: z.object({ ...profile, code: z.string().trim().min(4).max(8) }),
    response: roomSnapshot,
    async handler(ctx, args): Promise<RoomSnapshot> {
      const db = ctx.db<typeof schema>();
      const code = args.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.code, code));
      if (!room) return emptySnapshot("notfound");
      return joinRoomRow(ctx, room, args);
    },
  }),

  getRoom: defineAction({
    description: "Read a room snapshot: status, countdown start, and every player's position/rank data.",
    request: z.object({ roomId: z.number().int().positive(), guestId }),
    response: roomSnapshot,
    async handler(ctx, args): Promise<RoomSnapshot> {
      const db = ctx.db<typeof schema>();
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, args.roomId));
      if (!room) return emptySnapshot("gone");
      const myHash = await hashSecret(args.guestId);
      const [member] = await db
        .select()
        .from(schema.players)
        .where(and(eq(schema.players.roomId, args.roomId), eq(schema.players.secretHash, myHash)));
      if (!member) return emptySnapshot("notmember");
      if (Date.now() - member.lastSeen > 5_000) {
        await db.update(schema.players).set({ lastSeen: Date.now() })
          .where(eq(schema.players.id, member.id));
      }
      const ticked = await tickWorld(ctx, room);
      const settled = await maybeFinishRoom(ctx, ticked);
      return buildSnapshot(ctx, settled, myHash);
    },
  }),

  ping: defineAction({
    description: "Presence heartbeat while waiting in the lobby or on the podium.",
    request: z.object({ roomId: z.number().int().positive(), guestId }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.players)
        .set({ lastSeen: Date.now() })
        .where(and(eq(schema.players.roomId, args.roomId), eq(schema.players.secretHash, await hashSecret(args.guestId))));
      return { ok: true };
    },
  }),

  startRace: defineAction({
    description: "Host starts the faction race: NPCs fill both sides balanced (labelled 🤖), nodes reset, countdown begins.",
    request: z.object({ roomId: z.number().int().positive(), guestId }),
    response: roomSnapshot,
    async handler(ctx, args): Promise<RoomSnapshot> {
      const db = ctx.db<typeof schema>();
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, args.roomId));
      if (!room) return emptySnapshot("gone");
      const myHash = await hashSecret(args.guestId);
      const [caller] = await db
        .select()
        .from(schema.players)
        .where(and(eq(schema.players.roomId, args.roomId), eq(schema.players.secretHash, myHash)));
      if (!caller || caller.publicId !== room.hostGuest) return emptySnapshot("nothost");
      if (room.status !== "lobby") return buildSnapshot(ctx, room, myHash);
      const started = await startRaceInternal(ctx, room);
      return buildSnapshot(ctx, started, myHash);
    },
  }),

  updatePos: defineAction({
    description: "Human position sync during the race; server enforces faction/level/slowed speed caps, acceleration and lane-rate envelopes, derives speed itself, and returns the full snapshot. Agent seats move via agentMove, spectators cannot move.",
    request: z.object({
      roomId: z.number().int().positive(),
      guestId,
      progress: z.number().min(0).max(TRACK_LENGTH + 50),
      lane: z.number().min(-2).max(2),
      speed: z.number().min(0).max(260),
      balloon: z.number().min(0).max(60),
      madness: z.number().min(0).max(100),
    }),
    response: roomSnapshot,
    async handler(ctx, args): Promise<RoomSnapshot> {
      const db = ctx.db<typeof schema>();
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, args.roomId));
      if (!room) return emptySnapshot("gone");
      const myHash = await hashSecret(args.guestId);
      const [me] = await db
        .select()
        .from(schema.players)
        .where(and(eq(schema.players.roomId, args.roomId), eq(schema.players.secretHash, myHash)));
      if (!me || me.isNpc === 1) return emptySnapshot("notmember");
      if (me.kind !== "human") {
        // Spectators watch only; agent seats are simulated from agentMove
        // targets. Neither may move (or refresh presence) via updatePos,
        // so an agent cannot bypass its simulation caps through here.
        const ticked = await tickWorld(ctx, room);
        return buildSnapshot(ctx, await maybeFinishRoom(ctx, ticked), myHash);
      }
      const now = Date.now();
      const cap = factionCap(room, me.faction);
      const dtSec = Math.max(0, (now - me.posAt) / 1000);
      const caged = me.cagedUntil !== null && me.cagedUntil > now;
      let progress = me.progress;
      let lane = me.lane;
      let speed = 0;
      let offRouteSince: number | null = me.offRouteSince;
      if (room.status === "racing" && room.startAt && me.finishedMs === null && !caged) {
        // Lane steering envelope: no instant lane teleports. The one
        // legitimate jump is the client's off-route checkpoint rewind,
        // which lands exactly on the route centre with progress rewound.
        const laneDeltaMax = LANE_RATE * dtSec + 0.12;
        lane = Math.max(-1.5, Math.min(1.5,
          Math.max(me.lane - laneDeltaMax, Math.min(me.lane + laneDeltaMax, args.lane))));
        if (now < room.startAt) {
          progress = 0; // countdown: steering may pre-position, no advance
          offRouteSince = null;
        } else {
          // Step envelope: distance since the last report may not exceed
          // accelerating from the server-derived speed up to the faction/
          // level cap, with the slowed cap (70) applied over the exact
          // slowed sub-interval. Small slack absorbs report jitter; the
          // cumulative cap integral below stops slack from banking.
          const slowEnd = me.slowedUntil;
          const slowStart = slowEnd !== null ? slowEnd - SLOW_DURATION_MS : null;
          const cuts = [me.posAt, now];
          if (slowStart !== null && slowEnd !== null && slowEnd > me.posAt && slowStart < now) {
            cuts.push(Math.max(me.posAt, Math.min(now, slowStart)));
            cuts.push(Math.max(me.posAt, Math.min(now, slowEnd)));
          }
          cuts.sort((a, b) => a - b);
          let advance = 0;
          let v = me.speed;
          for (let i = 0; i + 1 < cuts.length; i++) {
            const a = cuts[i] ?? now;
            const b = cuts[i + 1] ?? now;
            if (b <= a) continue;
            const segCap = slowStart !== null && slowEnd !== null && a >= slowStart && a < slowEnd
              ? SLOWED_CAP : cap;
            const seg = maxAdvance(v, (b - a) / 1000, segCap);
            advance += seg.dist;
            v = seg.vEnd;
          }
          const stepCap = me.progress + advance + 3;
          const totalCap = capIntegralNow(room, me.faction, now) + 6;
          progress = Math.max(0, Math.min(TRACK_LENGTH, args.progress, stepCap, totalCap));
          // Finish tolerance: envelope lag of a few units must not deny a
          // legitimate finish the client already reached.
          if (args.progress >= TRACK_LENGTH && progress >= TRACK_LENGTH - 4) {
            progress = TRACK_LENGTH;
          }
          // Backward envelope: client progress is monotonic except the
          // off-route checkpoint rewind, so the only legitimate backward
          // report lands on this zone's checkpoint (plus the distance
          // re-covered since the rewind within this report interval) with
          // the lane back inside the route corridor. Any other backward
          // report — e.g. a guard teleporting back to intercept at an
          // arbitrary point — is clamped to the server position.
          let rewound = false;
          if (progress < me.progress) {
            const checkpoint = Math.floor(me.progress / ZONE_LEN) * ZONE_LEN;
            const rewindCeiling = checkpoint + Math.min(advance + 3, cap * 0.5);
            const withinCorridor = Math.abs(args.lane - routeCenter(progress)) <= 0.62;
            if (progress >= checkpoint && progress <= rewindCeiling && withinCorridor) {
              rewound = true;
              offRouteSince = null;
              // The client rewind also snaps the lane to the route
              // centre; allow that one lane jump with the rewind.
              lane = Math.max(-1.5, Math.min(1.5, args.lane));
            } else {
              progress = me.progress;
            }
          }
          // Off-route penalty, enforced server-side with the same rules
          // the client applies: instant rewind beyond 1.38 from the route
          // centre, checkpoint rewind after ~1.25s beyond 0.62 (plus
          // report-interval grace).
          if (progress < TRACK_LENGTH) {
            const diff = Math.abs(lane - routeCenter(progress));
            if (diff > 1.38 || (diff > 0.62 && offRouteSince !== null && now - offRouteSince > 1550)) {
              progress = Math.floor(progress / ZONE_LEN) * ZONE_LEN;
              lane = routeCenter(progress);
              offRouteSince = null;
              rewound = true;
            } else if (diff > 0.62) {
              offRouteSince = offRouteSince ?? now;
            } else {
              offRouteSince = null;
            }
          } else {
            offRouteSince = null;
          }
          // Speed is derived from accepted movement, never caller-set:
          // it feeds capture/poke interactions and the next envelope.
          if (progress >= TRACK_LENGTH) speed = 0;
          else if (rewound) speed = Math.min(cap, me.speed * 0.32);
          else if (dtSec > 0.01) speed = Math.max(0, Math.min(cap, (progress - me.progress) / dtSec));
          else speed = Math.min(me.speed, cap);
        }
      } else {
        // Lobby / finished / caged / already finished: position is locked
        // to the server row; only presence and cosmetic fields refresh.
        offRouteSince = caged ? null : offRouteSince;
      }
      let finishedMs = me.finishedMs;
      const justFinished =
        finishedMs === null && progress >= TRACK_LENGTH && room.startAt !== null &&
        room.status === "racing";
      if (justFinished && room.startAt) {
        finishedMs = Math.max(1000, now - room.startAt);
        speed = 0;
      }
      await db
        .update(schema.players)
        .set({
          progress,
          lane,
          speed,
          balloon: args.balloon,
          madness: args.madness,
          finishedMs,
          offRouteSince,
          lastSeen: now,
          posAt: now,
        })
        .where(eq(schema.players.id, me.id));
      if (justFinished && finishedMs !== null && me.faction === "escape") {
        await recordBest(ctx, me, finishedMs);
        ctx.invalidateQueries();
      }
      const ticked = await tickWorld(ctx, room);
      const settled = await maybeFinishRoom(ctx, ticked);
      return buildSnapshot(ctx, settled, myHash);
    },
  }),

  sendEmote: defineAction({
    description: "Send an icon-only emote that floats above your pudding for a few seconds.",
    request: z.object({
      roomId: z.number().int().positive(),
      guestId,
      emote: z.enum(EMOTES),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      await db
        .update(schema.players)
        .set({ emote: args.emote, emoteAt: now, lastSeen: now })
        .where(and(eq(schema.players.roomId, args.roomId), eq(schema.players.secretHash, await hashSecret(args.guestId))));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  sendChat: defineAction({
    description: "Send a short same-room chat message (max 60 chars, optional emote). Server verifies membership from the guest secret, derives sender identity from the seat row (client-supplied name/icon/faction are ignored), enforces length, per-sender gap and window rate limits, and stores no personal info.",
    request: z.object({
      roomId: z.number().int().positive(),
      guestId,
      body: z.string().max(500),
      emote: z.enum(EMOTES).optional(),
    }),
    response: z.object({ ok: z.boolean(), error: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      const myHash = await hashSecret(args.guestId);
      const [member] = await db
        .select()
        .from(schema.players)
        .where(and(eq(schema.players.roomId, args.roomId), eq(schema.players.secretHash, myHash)));
      if (!member || member.isNpc === 1) return { ok: false, error: "notmember" };
      const body = cleanChat(args.body);
      if (!body && !args.emote) return { ok: false, error: "empty" };
      // Rate limit from stored rows (server clock, public seat id).
      const recent = await db
        .select()
        .from(schema.chatMessages)
        .where(and(
          eq(schema.chatMessages.roomId, args.roomId),
          eq(schema.chatMessages.senderPublicId, member.publicId),
          lt(schema.chatMessages.createdAt, now + 1),
        ))
        .orderBy(desc(schema.chatMessages.id))
        .limit(CHAT_WINDOW_MAX);
      const last = recent[0];
      if (last && now - last.createdAt < CHAT_MIN_GAP_MS) return { ok: false, error: "toofast" };
      const inWindow = recent.filter((m) => now - m.createdAt < CHAT_WINDOW_MS).length;
      if (inWindow >= CHAT_WINDOW_MAX) return { ok: false, error: "toofast" };
      await db.insert(schema.chatMessages).values({
        roomId: args.roomId,
        senderPublicId: member.publicId,
        senderName: member.name,
        senderIcon: member.icon,
        senderColor: member.color,
        faction: member.faction,
        kind: member.kind === "npc" ? "spectator" : member.kind,
        body,
        emote: args.emote ?? null,
        createdAt: now,
      });
      // Cap rows per room (keep newest CHAT_ROOM_KEEP).
      const overflow = await db
        .select({ id: schema.chatMessages.id })
        .from(schema.chatMessages)
        .where(eq(schema.chatMessages.roomId, args.roomId))
        .orderBy(desc(schema.chatMessages.id))
        .limit(50)
        .offset(CHAT_ROOM_KEEP);
      if (overflow.length) {
        await db.delete(schema.chatMessages)
          .where(inArray(schema.chatMessages.id, overflow.map((r) => r.id)));
      }
      await db.update(schema.players).set({ lastSeen: now })
        .where(eq(schema.players.id, member.id));
      ctx.invalidateQueries();
      return { ok: true, error: null };
    },
  }),

  leaveRoom: defineAction({
    description: "Leave a room; host role passes to the next player and empty rooms are deleted.",
    request: z.object({ roomId: z.number().int().positive(), guestId }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, args.roomId));
      await db
        .delete(schema.players)
        .where(and(eq(schema.players.roomId, args.roomId), eq(schema.players.secretHash, await hashSecret(args.guestId))));
      if (room) await fixHost(ctx, room);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  rematch: defineAction({
    description: "Host sends a finished room back to the lobby for another race.",
    request: z.object({ roomId: z.number().int().positive(), guestId }),
    response: roomSnapshot,
    async handler(ctx, args): Promise<RoomSnapshot> {
      const db = ctx.db<typeof schema>();
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, args.roomId));
      if (!room) return emptySnapshot("gone");
      const myHash = await hashSecret(args.guestId);
      const [caller] = await db
        .select()
        .from(schema.players)
        .where(and(eq(schema.players.roomId, args.roomId), eq(schema.players.secretHash, myHash)));
      if (!caller || caller.publicId !== room.hostGuest) return emptySnapshot("nothost");
      // Rematch is a podium action: a host may not wipe a live race (or
      // reset the lobby) by calling it mid-match. Return the untouched
      // snapshot so the caller's UI simply stays where it is.
      if (room.status !== "finished") {
        const ticked = await tickWorld(ctx, room);
        return buildSnapshot(ctx, await maybeFinishRoom(ctx, ticked), myHash);
      }
      const now = Date.now();
      await db
        .delete(schema.players)
        .where(and(eq(schema.players.roomId, room.id), eq(schema.players.isNpc, 1)));
      const humans = await db
        .select()
        .from(schema.players)
        .where(and(eq(schema.players.roomId, room.id), eq(schema.players.isNpc, 0)));
      for (const h of humans) {
        await db
          .update(schema.players)
          .set({ progress: 0, lane: 0, speed: 0, balloon: 6.139, madness: 50, finishedMs: null, cagedUntil: null, slowedUntil: null, captures: 0, rescues: 0, pokes: 0, agentSpeed: 0, agentLane: 0, lastAct: 0, emote: null, emoteAt: null, sticker: null, stickerAt: null, trapReadyAt: 0, offRouteSince: null, matchParticipant: 0, posAt: now })
          .where(eq(schema.players.id, h.id));
      }
      await db
        .update(schema.rooms)
        .set({ status: "lobby", startAt: null, winner: null, finishedAt: null, escapeRes: 0, guardRes: 0, escapeCapIntegral: 0, guardCapIntegral: 0, traps: "[]", nodes: JSON.stringify(NODE_DEFS.map(() => ({ owner: null, progress: 0, esc: 0, grd: 0 }))) })
        .where(eq(schema.rooms.id, room.id));
      ctx.invalidateQueries();
      const [freshRoom] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, room.id));
      return buildSnapshot(ctx, freshRoom ?? room, myHash);
    },
  }),

  leaderboard: defineAction({
    description: "Season leaderboards split by human players, agent players, and faction wins.",
    request: z.object({}),
    response: z.object({
      human: z.array(z.object({
        name: z.string(), color: z.string(), icon: z.string(),
        bestMs: z.number().nullable(), wins: z.number(), races: z.number(),
        lastFaction: z.enum(["escape", "guard"]), stickers: z.number(),
      })),
      agent: z.array(z.object({
        name: z.string(), color: z.string(), icon: z.string(),
        bestMs: z.number().nullable(), wins: z.number(), races: z.number(),
        lastFaction: z.enum(["escape", "guard"]), stickers: z.number(),
      })),
      escapeWins: z.number(),
      guardWins: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      // Per-kind queries with a full tie-break chain: the old single
      // "60 fastest overall, then split" starved one board whenever the
      // other kind filled the 60, and equal best times ordered arbitrarily.
      // Timed rows first (best time, then wins, then fewer races, then
      // earliest update); untimed rows (e.g. guard-only players) follow by
      // wins. NPCs never have score rows, and kind is only human/agent.
      const board = async (kind: "human" | "agent") => {
        const timed = await db.select().from(schema.scores)
          .where(and(eq(schema.scores.kind, kind), isNotNull(schema.scores.bestMs)))
          .orderBy(asc(schema.scores.bestMs), desc(schema.scores.wins),
            asc(schema.scores.races), asc(schema.scores.updatedAt), asc(schema.scores.guestId))
          .limit(20);
        const untimed = timed.length >= 20 ? [] : await db.select().from(schema.scores)
          .where(and(eq(schema.scores.kind, kind), isNull(schema.scores.bestMs)))
          .orderBy(desc(schema.scores.wins), asc(schema.scores.races),
            asc(schema.scores.updatedAt), asc(schema.scores.guestId))
          .limit(20 - timed.length);
        return [...timed, ...untimed].map((r) => ({
          name: r.name, color: r.color, icon: r.icon, bestMs: r.bestMs,
          wins: r.wins, races: r.races, lastFaction: r.lastFaction, stickers: r.stickers,
        }));
      };
      const counters = await db.select().from(schema.meta);
      const counter = (key: string) => counters.find((c) => c.key === key)?.value ?? 0;
      return {
        human: await board("human"),
        agent: await board("agent"),
        escapeWins: counter("escape_wins"),
        guardWins: counter("guard_wins"),
      };
    },
  }),

  chooseFaction: defineAction({
    description: "Pick a faction in the lobby: escape 🍮 or guard 🎈. Auto-balance blocks stacking one side.",
    request: z.object({ roomId: z.number().int().positive(), guestId, faction: z.enum(["escape", "guard"]) }),
    response: roomSnapshot,
    async handler(ctx, args): Promise<RoomSnapshot> {
      const db = ctx.db<typeof schema>();
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, args.roomId));
      if (!room) return emptySnapshot("gone");
      const myHash = await hashSecret(args.guestId);
      const ps = await db.select().from(schema.players).where(eq(schema.players.roomId, room.id));
      const me = ps.find((p) => p.secretHash === myHash);
      if (!me || me.kind === "spectator") return emptySnapshot("notmember");
      if (room.status === "lobby" && me.faction !== args.faction) {
        const target = ps.filter((p) => p.isNpc === 0 && p.kind !== "spectator" && p.faction === args.faction).length;
        const other = ps.filter((p) => p.isNpc === 0 && p.kind !== "spectator" && p.faction !== args.faction).length;
        // After the switch the sides are target+1 vs other-1; that may
        // differ by at most one (a 2v2 lobby cannot become 3v1).
        if (target >= other) return buildSnapshot(ctx, room, myHash);
        await db.update(schema.players).set({ faction: args.faction }).where(eq(schema.players.id, me.id));
        ctx.invalidateQueries();
      }
      return buildSnapshot(ctx, room, myHash);
    },
  }),

  placeTrap: defineAction({
    description: "Guard faction (human/agent racers only, not spectators): drop a fake sign 🪧 at your position that slows escapees who cross it. 18s cooldown.",
    request: z.object({ roomId: z.number().int().positive(), guestId }),
    response: roomSnapshot,
    async handler(ctx, args): Promise<RoomSnapshot> {
      const db = ctx.db<typeof schema>();
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, args.roomId));
      if (!room) return emptySnapshot("gone");
      const myHash = await hashSecret(args.guestId);
      const [me] = await db.select().from(schema.players)
        .where(and(eq(schema.players.roomId, args.roomId), eq(schema.players.secretHash, myHash)));
      if (!me || me.isNpc === 1) return emptySnapshot("notmember");
      if (me.kind !== "spectator") {
        await db.update(schema.players).set({ lastSeen: Date.now() })
          .where(eq(schema.players.id, me.id));
      }
      // Tick first so the trap lands at the current simulated position
      // (agent guards move server-side between commands), then re-read
      // both rows: the tick may have finished the room or moved the guard.
      const ticked = await maybeFinishRoom(ctx, await tickWorld(ctx, room));
      const [freshMe] = await db.select().from(schema.players)
        .where(eq(schema.players.id, me.id));
      const roomNow = freshMe ? await placeTrapInternal(ctx, ticked, freshMe) : ticked;
      return buildSnapshot(ctx, roomNow, myHash);
    },
  }),

  sendSticker: defineAction({
    description: "Gift a sticker to another racer after the match: finished rooms only, sender and target must both have raced this match, never to yourself, once per sender/target/match (icon-only social, no text chat).",
    request: z.object({
      roomId: z.number().int().positive(), guestId,
      toPublicId: z.string().min(3).max(40), sticker: z.enum(STICKERS),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, args.roomId));
      if (!room || room.status !== "finished" || !room.finishedAt) return { ok: false };
      const myHash = await hashSecret(args.guestId);
      const ps = await db.select().from(schema.players).where(eq(schema.players.roomId, args.roomId));
      const me = ps.find((p) => p.secretHash === myHash);
      const target = ps.find((p) => p.publicId === args.toPublicId);
      if (!me || !target || target.id === me.id) return { ok: false };
      // Both sides must be racers of this match: no spectators (including
      // a spectator who flipped to player on the podium), no NPCs.
      const racer = (p: PlayerRow) =>
        p.isNpc === 0 && p.matchParticipant === 1 &&
        (p.kind === "human" || p.kind === "agent");
      if (!racer(me) || !racer(target)) return { ok: false };
      const now = Date.now();
      // The ledger insert is the atomic once-per-match claim: a repeat
      // (or a concurrent duplicate) conflicts and gifts nothing.
      const claimed = await db.insert(schema.stickerGifts).values({
        roomId: room.id,
        matchFinishedAt: room.finishedAt,
        senderHash: me.secretHash,
        targetHash: target.secretHash,
        createdAt: now,
      }).onConflictDoNothing().returning();
      if (claimed.length === 0) return { ok: false };
      await db.update(schema.players).set({ sticker: args.sticker, stickerAt: now }).where(eq(schema.players.id, target.id));
      const [score] = await db.select().from(schema.scores).where(eq(schema.scores.guestId, target.secretHash));
      if (score) {
        await db.update(schema.scores).set({ stickers: score.stickers + 1 })
          .where(eq(schema.scores.guestId, target.secretHash));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  agentJoin: defineAction({
    description: "Agent entry point: join as an AI player (badge 🦾) by room code or quick-match, optionally choosing a faction. Refreshes presence; returns full structured match state.",
    request: z.object({ ...profile, code: z.string().trim().min(4).max(8).optional() }),
    response: roomSnapshot,
    async handler(ctx, args): Promise<RoomSnapshot> {
      const agentProfile: Profile = { ...args, kind: "agent" };
      if (args.code) {
        const db = ctx.db<typeof schema>();
        const code = args.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
        const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.code, code));
        if (!room) return emptySnapshot("notfound");
        return joinRoomRow(ctx, room, agentProfile);
      }
      const myHash = await hashSecret(args.guestId);
      await housekeep(ctx, myHash);
      // Reconnect first, exactly like quickJoin: without this an agent
      // rejoining after a disconnect landed in a different lobby (or a
      // brand-new room), duplicating its identity and losing its
      // faction/score in the original match.
      const reconnect = await findReconnectRoom(ctx, myHash);
      if (reconnect) return joinRoomRow(ctx, reconnect, agentProfile);
      const db = ctx.db<typeof schema>();
      const lobbies = await db.select().from(schema.rooms)
        .where(and(eq(schema.rooms.status, "lobby"), eq(schema.rooms.isPrivate, 0)))
        .orderBy(desc(schema.rooms.createdAt)).limit(30);
      if (lobbies.length > 0) {
        const ps = await db.select({ roomId: schema.players.roomId, isNpc: schema.players.isNpc, kind: schema.players.kind })
          .from(schema.players)
          .where(inArray(schema.players.roomId, lobbies.map((r) => r.id)));
        for (const room of lobbies) {
          const humans = ps.filter((p) => p.roomId === room.id && p.isNpc === 0 && p.kind !== "spectator").length;
          if (humans > 0 && humans < MAX_PLAYERS) return joinRoomRow(ctx, room, agentProfile);
        }
      }
      return createRoomRow(ctx, agentProfile);
    },
  }),

  agentMove: defineAction({
    description: "Agent movement intent: set target speed (0-210, server caps by faction level) and lane (-1.4..1.4). Refreshes presence: the server keeps simulating this target for 90s after your last agent command, so polling every ~30s is safe. Returns structured state.",
    request: z.object({
      roomId: z.number().int().positive(), guestId,
      speedTarget: z.number().min(0).max(210),
      laneTarget: z.number().min(-1.4).max(1.4),
    }),
    response: roomSnapshot,
    async handler(ctx, args): Promise<RoomSnapshot> {
      const db = ctx.db<typeof schema>();
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, args.roomId));
      if (!room) return emptySnapshot("gone");
      const myHash = await hashSecret(args.guestId);
      const [me] = await db.select().from(schema.players)
        .where(and(eq(schema.players.roomId, args.roomId), eq(schema.players.secretHash, myHash)));
      if (!me || me.kind !== "agent") return emptySnapshot("notmember");
      const now = Date.now();
      // Presence refreshes on every call; only the target change is throttled.
      await db.update(schema.players).set({
        lastSeen: now,
        ...(now - me.lastAct >= 180
          ? { agentSpeed: args.speedTarget, agentLane: args.laneTarget, lastAct: now }
          : {}),
      }).where(eq(schema.players.id, me.id));
      const ticked = await tickWorld(ctx, room);
      return buildSnapshot(ctx, await maybeFinishRoom(ctx, ticked), myHash);
    },
  }),

  agentAct: defineAction({
    description: "Agent action: send an icon emote or (guard faction) place a fake-sign trap. Refreshes presence (90s simulation grace) and returns current structured state. Icon-only communication, no free text.",
    request: z.object({
      roomId: z.number().int().positive(), guestId,
      act: z.enum(["emote", "trap"]),
      emote: z.enum(EMOTES).optional(),
    }),
    response: roomSnapshot,
    async handler(ctx, args): Promise<RoomSnapshot> {
      const db = ctx.db<typeof schema>();
      const [room] = await db.select().from(schema.rooms).where(eq(schema.rooms.id, args.roomId));
      if (!room) return emptySnapshot("gone");
      const myHash = await hashSecret(args.guestId);
      const [me] = await db.select().from(schema.players)
        .where(and(eq(schema.players.roomId, args.roomId), eq(schema.players.secretHash, myHash)));
      if (!me || me.kind !== "agent") return emptySnapshot("notmember");
      const now = Date.now();
      // Every act is a heartbeat first, so the tick below simulates this
      // agent up to now before a trap is placed at its real position.
      await db.update(schema.players).set({
        lastSeen: now,
        ...(args.act === "emote" && args.emote ? { emote: args.emote, emoteAt: now } : {}),
      }).where(eq(schema.players.id, me.id));
      ctx.invalidateQueries();
      const ticked = await maybeFinishRoom(ctx, await tickWorld(ctx, room));
      let roomNow = ticked;
      if (args.act === "trap") {
        const [freshMe] = await db.select().from(schema.players)
          .where(eq(schema.players.id, me.id));
        if (freshMe) roomNow = await placeTrapInternal(ctx, ticked, freshMe);
      }
      return buildSnapshot(ctx, roomNow, myHash);
    },
  }),

  quickSpectate: defineAction({
    description: "Join as a spectator 👁️ to watch the busiest live match: standings, faction resources, balloon sizes.",
    request: z.object(profile),
    response: roomSnapshot,
    async handler(ctx, args): Promise<RoomSnapshot> {
      const db = ctx.db<typeof schema>();
      const spec: Profile = { ...args, kind: "spectator" };
      const racing = await db.select().from(schema.rooms)
        .where(and(eq(schema.rooms.status, "racing"), eq(schema.rooms.isPrivate, 0)))
        .orderBy(desc(schema.rooms.createdAt)).limit(20);
      const lobbies = await db.select().from(schema.rooms)
        .where(and(eq(schema.rooms.status, "lobby"), eq(schema.rooms.isPrivate, 0)))
        .orderBy(desc(schema.rooms.createdAt)).limit(20);
      const target = racing[0] ?? lobbies[0];
      if (target) return joinRoomRow(ctx, target, spec);
      return createRoomRow(ctx, { ...args, kind: "human" });
    },
  }),
} satisfies ActionsModule;
