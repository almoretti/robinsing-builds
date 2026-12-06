CREATE TABLE IF NOT EXISTS bananas (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  duration REAL NOT NULL,
  lyrics TEXT NOT NULL,         -- how its words were timed, or cdg / video
  files TEXT NOT NULL,          -- JSON: the names of this banana's files in the bucket
  added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
