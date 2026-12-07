CREATE TABLE IF NOT EXISTS bananas (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  duration REAL NOT NULL,
  lyrics TEXT NOT NULL,         -- how its words were timed, or cdg / video
  files TEXT NOT NULL,          -- JSON: the names of this banana's files in the bucket
  added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  made_at TEXT,                 -- when it was peeled (UTC), so that a banana peeled afresh replaces the older one
  removed_at TEXT,              -- when it was thrown away; its files are kept a month after that
  stats TEXT                    -- JSON: how it was peeled (the models), so a kitchen can tell an old one
);

-- The saved lists: one set, shared by every kitchen.
CREATE TABLE IF NOT EXISTS lists (id INTEGER PRIMARY KEY CHECK (id = 1), body TEXT NOT NULL, at INTEGER NOT NULL);

-- What the bowl turned away, and what the kitchens say went wrong on their side.
CREATE TABLE IF NOT EXISTS log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  kitchen TEXT NOT NULL,
  what TEXT NOT NULL,
  status INTEGER NOT NULL,
  why TEXT NOT NULL
);
