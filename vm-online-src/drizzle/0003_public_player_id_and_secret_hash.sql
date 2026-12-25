ALTER TABLE players ADD COLUMN public_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE players ADD COLUMN secret_hash TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE rooms ADD COLUMN host_public_id TEXT NOT NULL DEFAULT '';
