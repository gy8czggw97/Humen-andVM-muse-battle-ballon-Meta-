import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const rooms = sqliteTable("rooms", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  code: text("code").notNull().unique(),
  status: text("status", { enum: ["lobby", "racing", "finished"] })
    .notNull()
    .default("lobby"),
  hostGuest: text("host_guest").notNull(),
  hostPublicId: text("host_public_id").notNull().default(""),
  startAt: integer("start_at"),
  createdAt: integer("created_at").notNull(),
  nodes: text("nodes").notNull().default("[]"),
  traps: text("traps").notNull().default("[]"),
  escapeRes: real("escape_res").notNull().default(0),
  guardRes: real("guard_res").notNull().default(0),
  winner: text("winner", { enum: ["escape", "guard"] }),
  finishedAt: integer("finished_at"),
  nodeTick: integer("node_tick").notNull().default(0),
  // Rooms created via createRoom are invite-code-only and excluded from
  // quickJoin/agentJoin/quickSpectate matchmaking. Matchmaking-created
  // rooms (and every pre-existing room) stay public.
  isPrivate: integer("is_private").notNull().default(0),
  // Integral of each faction's speed cap over race time (units), advanced
  // whenever nodeTick advances: the cumulative distance ceiling a human
  // report may not exceed, with level bonuses counted only from when the
  // level was actually reached.
  escapeCapIntegral: real("escape_cap_integral").notNull().default(0),
  guardCapIntegral: real("guard_cap_integral").notNull().default(0),
});

export const players = sqliteTable("players", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  roomId: integer("room_id").notNull(),
  guestId: text("guest_id").notNull(),
  publicId: text("public_id").notNull().default(""),
  secretHash: text("secret_hash").notNull().default(""),
  name: text("name").notNull(),
  color: text("color").notNull(),
  icon: text("icon").notNull(),
  isNpc: integer("is_npc").notNull().default(0),
  npcSpeed: real("npc_speed").notNull().default(0),
  npcPhase: real("npc_phase").notNull().default(0),
  progress: real("progress").notNull().default(0),
  lane: real("lane").notNull().default(0),
  speed: real("speed").notNull().default(0),
  balloon: real("balloon").notNull().default(6.139),
  madness: real("madness").notNull().default(50),
  finishedMs: integer("finished_ms"),
  emote: text("emote"),
  emoteAt: integer("emote_at"),
  lastSeen: integer("last_seen").notNull(),
  posAt: integer("pos_at").notNull(),
  joinedAt: integer("joined_at").notNull(),
  faction: text("faction", { enum: ["escape", "guard"] }).notNull().default("escape"),
  kind: text("kind", { enum: ["human", "agent", "spectator", "npc"] }).notNull().default("human"),
  cagedUntil: integer("caged_until"),
  captures: integer("captures").notNull().default(0),
  rescues: integer("rescues").notNull().default(0),
  pokes: integer("pokes").notNull().default(0),
  slowedUntil: integer("slowed_until"),
  trapReadyAt: integer("trap_ready_at").notNull().default(0),
  agentSpeed: real("agent_speed").notNull().default(0),
  agentLane: real("agent_lane").notNull().default(0),
  lastAct: integer("last_act").notNull().default(0),
  sticker: text("sticker"),
  stickerAt: integer("sticker_at"),
  // Server-side off-route timer for updatePos rewind enforcement.
  offRouteSince: integer("off_route_since"),
  // 1 only for seats that actually raced the current match (set at race
  // start, cleared on rematch): podium sticker senders/targets must be
  // participants, so a spectator who flips to player on the podium cannot
  // gift or be gifted for a match they only watched.
  matchParticipant: integer("match_participant").notNull().default(0),
});

/** One sticker gift per sender/target/match, enforced by the unique index:
 *  the insert is the atomic claim, so concurrent repeats cannot inflate
 *  the persistent leaderboard sticker count. */
export const stickerGifts = sqliteTable("sticker_gifts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  roomId: integer("room_id").notNull(),
  matchFinishedAt: integer("match_finished_at").notNull(),
  senderHash: text("sender_hash").notNull(),
  targetHash: text("target_hash").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const meta = sqliteTable("meta", {
  key: text("key").primaryKey(),
  value: integer("value").notNull().default(0),
});

export const scores = sqliteTable("scores", {
  guestId: text("guest_id").primaryKey(),
  name: text("name").notNull(),
  color: text("color").notNull(),
  icon: text("icon").notNull(),
  bestMs: integer("best_ms"),
  wins: integer("wins").notNull().default(0),
  races: integer("races").notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
  kind: text("kind", { enum: ["human", "agent"] }).notNull().default("human"),
  lastFaction: text("last_faction", { enum: ["escape", "guard"] }).notNull().default("escape"),
  stickers: integer("stickers").notNull().default(0),
});

/** Room chat: short text + optional emote, same-room only. Stores only the
 *  public seat identity (publicId/name/icon/color/faction/kind) shown in
 *  snapshots — never guestId, secret hash, or personal info. Rows are
 *  pruned by age in housekeep and capped per room on insert. */
export const chatMessages = sqliteTable("chat_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  roomId: integer("room_id").notNull(),
  senderPublicId: text("sender_public_id").notNull(),
  senderName: text("sender_name").notNull(),
  senderIcon: text("sender_icon").notNull(),
  senderColor: text("sender_color").notNull(),
  faction: text("faction", { enum: ["escape", "guard"] }).notNull(),
  kind: text("kind", { enum: ["human", "agent", "spectator"] }).notNull(),
  body: text("body").notNull(),
  emote: text("emote"),
  createdAt: integer("created_at").notNull(),
});
