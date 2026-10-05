-- 001: the GK-PRD §8 tables. SQLite, WAL, STRICT.
--
-- Conventions:
--   * addresses and hashes are lowercase 0x-hex TEXT;
--   * block numbers, nonces and unix-millisecond times are INTEGER (int64 is enough);
--   * token amounts and uint256 values are decimal TEXT, never REAL;
--   * USD values are REAL: they are display and gating figures, never accounting.

-- Registry rows (GK-PRD §6.3). One row per launch per module.
CREATE TABLE launches (
  module           TEXT    NOT NULL,
  token            TEXT    NOT NULL,
  portal           TEXT    NOT NULL,
  locker           TEXT,
  splitter         TEXT,
  escrow           TEXT,
  tracker          TEXT,
  quote            TEXT,
  creator          TEXT,
  pool_id          TEXT,
  shard            INTEGER NOT NULL DEFAULT 0,
  discovered_block INTEGER NOT NULL,
  extra            TEXT    NOT NULL DEFAULT '{}',   -- JSON: module-specific registry fields
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  PRIMARY KEY (module, token)
) STRICT;
CREATE INDEX launches_portal ON launches (portal);
CREATE INDEX launches_shard  ON launches (shard);

-- Per module and topic: scannedTo. Per portal: tokenCount seen.
CREATE TABLE cursors (
  module     TEXT    NOT NULL,
  kind       TEXT    NOT NULL CHECK (kind IN ('topic', 'portal')),
  name       TEXT    NOT NULL,                     -- topic0, or the portal address
  value      INTEGER NOT NULL CHECK (value >= 0),  -- scannedTo block, or tokenCount
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (module, kind, name)
) STRICT;

-- (tracker or escrow, holder) -> last share or balance change.
CREATE TABLE holders (
  source        TEXT    NOT NULL,
  holder        TEXT    NOT NULL,
  share         TEXT    NOT NULL,                  -- uint256 as decimal
  changed_block INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (source, holder)
) STRICT;

CREATE TABLE dirty (
  module TEXT    NOT NULL,
  token  TEXT    NOT NULL,
  bucket TEXT    NOT NULL,
  since  INTEGER NOT NULL,
  PRIMARY KEY (module, token, bucket)
) STRICT;

-- The work queue.
CREATE TABLE targets (
  id               INTEGER PRIMARY KEY,
  module           TEXT    NOT NULL,
  kind             TEXT    NOT NULL,
  token            TEXT    NOT NULL,
  calldata         TEXT,
  value_usd        REAL    NOT NULL DEFAULT 0,
  next_eligible_at INTEGER NOT NULL,
  attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error       TEXT,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  UNIQUE (module, kind, token)
) STRICT;
CREATE INDEX targets_due ON targets (next_eligible_at, value_usd);

-- One row per signed transaction. Several rows may share (wallet, nonce): replacements.
CREATE TABLE tx_journal (
  id         INTEGER PRIMARY KEY,
  wallet     TEXT    NOT NULL,
  nonce      INTEGER NOT NULL CHECK (nonce >= 0),
  hash       TEXT    NOT NULL UNIQUE,
  raw        TEXT    NOT NULL,
  targets    TEXT    NOT NULL DEFAULT '[]',        -- JSON array of target ids
  state      TEXT    NOT NULL CHECK (state IN ('pending', 'included', 'dropped', 'replaced')),
  block      INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX tx_journal_wallet_nonce ON tx_journal (wallet, nonce);
CREATE INDEX tx_journal_open ON tx_journal (state) WHERE state = 'pending';

CREATE TABLE prices (
  asset  TEXT NOT NULL,                            -- quote or token address
  source TEXT NOT NULL,                            -- pool | defillama | last-good
  price  REAL NOT NULL CHECK (price >= 0),
  at     INTEGER NOT NULL,
  PRIMARY KEY (asset, source)
) STRICT;

CREATE TABLE heartbeats (
  process TEXT    PRIMARY KEY,
  pid     INTEGER NOT NULL,
  at      INTEGER NOT NULL,
  info    TEXT    NOT NULL DEFAULT '{}'
) STRICT;

-- Alert dedup: one row per alert key.
CREATE TABLE alerts (
  key      TEXT    PRIMARY KEY,
  severity TEXT    NOT NULL,
  state    TEXT    NOT NULL CHECK (state IN ('firing', 'resolved')),
  first_at INTEGER NOT NULL,
  last_at  INTEGER NOT NULL,
  sent_at  INTEGER,
  count    INTEGER NOT NULL DEFAULT 1,
  payload  TEXT    NOT NULL DEFAULT '{}'
) STRICT;
