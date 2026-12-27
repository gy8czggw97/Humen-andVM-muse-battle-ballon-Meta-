ALTER TABLE players ADD COLUMN faction TEXT NOT NULL DEFAULT 'escape';
--> statement-breakpoint
ALTER TABLE players ADD COLUMN kind TEXT NOT NULL DEFAULT 'human';
--> statement-breakpoint
ALTER TABLE players ADD COLUMN caged_until INTEGER;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN captures INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN rescues INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN pokes INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN slowed_until INTEGER;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN trap_ready_at INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN agent_speed REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN agent_lane REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN last_act INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN sticker TEXT;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN sticker_at INTEGER;
--> statement-breakpoint
ALTER TABLE rooms ADD COLUMN nodes TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE rooms ADD COLUMN traps TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE rooms ADD COLUMN escape_res REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE rooms ADD COLUMN guard_res REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE rooms ADD COLUMN winner TEXT;
--> statement-breakpoint
ALTER TABLE rooms ADD COLUMN finished_at INTEGER;
--> statement-breakpoint
ALTER TABLE rooms ADD COLUMN node_tick INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE scores ADD COLUMN kind TEXT NOT NULL DEFAULT 'human';
--> statement-breakpoint
ALTER TABLE scores ADD COLUMN last_faction TEXT NOT NULL DEFAULT 'escape';
--> statement-breakpoint
ALTER TABLE scores ADD COLUMN stickers INTEGER NOT NULL DEFAULT 0;
