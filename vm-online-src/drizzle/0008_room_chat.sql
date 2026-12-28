CREATE TABLE chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL,
  sender_public_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_icon TEXT NOT NULL,
  sender_color TEXT NOT NULL,
  faction TEXT NOT NULL,
  kind TEXT NOT NULL,
  body TEXT NOT NULL,
  emote TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX chat_messages_room_idx ON chat_messages (room_id, id);
