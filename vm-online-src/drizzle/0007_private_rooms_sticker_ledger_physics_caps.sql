ALTER TABLE rooms ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE rooms ADD COLUMN escape_cap_integral REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE rooms ADD COLUMN guard_cap_integral REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN off_route_since INTEGER;
--> statement-breakpoint
ALTER TABLE players ADD COLUMN match_participant INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE sticker_gifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL,
  match_finished_at INTEGER NOT NULL,
  sender_hash TEXT NOT NULL,
  target_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX sticker_gifts_once_idx ON sticker_gifts (room_id, match_finished_at, sender_hash, target_hash);
--> statement-breakpoint
UPDATE players SET match_participant = 1
WHERE is_npc = 0 AND kind IN ('human', 'agent')
  AND room_id IN (SELECT id FROM rooms WHERE status IN ('racing', 'finished'));
--> statement-breakpoint
UPDATE rooms SET
  escape_cap_integral = (175 + 7 * MIN(5, CAST(escape_res / 36 AS INTEGER)))
    * MAX(0, (CAST(strftime('%s', 'now') AS INTEGER) * 1000 - start_at) / 1000.0),
  guard_cap_integral = (168 + 6 * MIN(5, CAST(guard_res / 36 AS INTEGER)))
    * MAX(0, (CAST(strftime('%s', 'now') AS INTEGER) * 1000 - start_at) / 1000.0),
  node_tick = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE status = 'racing' AND start_at IS NOT NULL;
