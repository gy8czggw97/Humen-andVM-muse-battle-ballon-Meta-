DROP TABLE entries;
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
CREATE TABLE rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'lobby',
  host_guest TEXT NOT NULL,
  start_at INTEGER,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL,
  guest_id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  icon TEXT NOT NULL,
  is_npc INTEGER NOT NULL DEFAULT 0,
  npc_speed REAL NOT NULL DEFAULT 0,
  npc_phase REAL NOT NULL DEFAULT 0,
  progress REAL NOT NULL DEFAULT 0,
  lane REAL NOT NULL DEFAULT 0,
  speed REAL NOT NULL DEFAULT 0,
  balloon REAL NOT NULL DEFAULT 6.139,
  madness REAL NOT NULL DEFAULT 50,
  finished_ms INTEGER,
  emote TEXT,
  emote_at INTEGER,
  last_seen INTEGER NOT NULL,
  pos_at INTEGER NOT NULL,
  joined_at INTEGER NOT NULL,
  UNIQUE(room_id, guest_id)
);
--> statement-breakpoint
CREATE INDEX players_room_idx ON players(room_id);
--> statement-breakpoint
CREATE TABLE scores (
  guest_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  icon TEXT NOT NULL,
  best_ms INTEGER,
  wins INTEGER NOT NULL DEFAULT 0,
  races INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
