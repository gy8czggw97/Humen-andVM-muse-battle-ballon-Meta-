CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
INSERT INTO meta (key, value) VALUES ('escape_wins', (SELECT COUNT(*) FROM rooms WHERE status = 'finished' AND winner = 'escape'));
--> statement-breakpoint
INSERT INTO meta (key, value) VALUES ('guard_wins', (SELECT COUNT(*) FROM rooms WHERE status = 'finished' AND winner = 'guard'));
