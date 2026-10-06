-- Persist successful census scheduling and first-observed registry gaps.
CREATE TABLE registry_schedule (
 module TEXT PRIMARY KEY,
 tail_at INTEGER,
 full_at INTEGER,
 gap_since INTEGER,
 head_gap INTEGER NOT NULL DEFAULT 0 CHECK(head_gap IN (0,1))
) STRICT;
-- Enumeration identity: duplicate pages and replacements cannot certify a cursor.
CREATE TABLE registry_positions (
 module TEXT NOT NULL,
 portal TEXT NOT NULL,
 idx INTEGER NOT NULL CHECK(idx >= 0),
 token TEXT NOT NULL,
 PRIMARY KEY(module, portal, idx),
 UNIQUE(module, token),
 FOREIGN KEY(module, token) REFERENCES launches(module, token)
) STRICT;
