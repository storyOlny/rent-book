export const schema = `
CREATE TABLE rent_journal(
  revision INTEGER PRIMARY KEY NOT NULL,
  account TEXT NOT NULL,
  author TEXT NOT NULL,
  recorded TEXT NOT NULL,
  change TEXT NOT NULL
);
CREATE TABLE rent_members(
  id TEXT PRIMARY KEY NOT NULL,
  label TEXT NOT NULL,
  nickname TEXT,
  invited INTEGER NOT NULL,
  invite_hash TEXT UNIQUE,
  expires INTEGER NOT NULL,
  revoked INTEGER
);
CREATE TABLE rent_devices(
  digest TEXT PRIMARY KEY NOT NULL,
  member_id TEXT NOT NULL REFERENCES rent_members(id),
  expires INTEGER NOT NULL
);
CREATE TABLE owner_sessions(
  digest TEXT PRIMARY KEY NOT NULL,
  expires INTEGER NOT NULL
);
`
