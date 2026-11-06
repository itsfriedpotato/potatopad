-- 002: GK-2 sender pool + transaction journal (GK-PRD R-SND-1, R-SND-2, R-SND-3b).
--
-- tx_journal is REBUILT rather than altered, so the journal's invariants live in the
-- schema as table CHECKs and partial unique indexes, not only in code:
--
--   * one INCLUDED row per (chain, wallet, nonce): two included rows at one nonce
--     is impossible on chain, so the store refuses to record it;
--   * one INCLUDED row per action_id: a send request lands at most once;
--   * a hash appears in at most one row that is not dropped;
--   * DROPPED only when the row never reached a node (out = 0). A transaction
--     that may be in some mempool can only be resolved by its nonce being
--     consumed (included / replaced), never written off;
--   * INCLUDED carries its block and receipt status; REPLACED names what took
--     the nonce (our replacement's hash, or 'foreign').
--
-- GK-1 never wrote tx_journal outside tests. Rows from that era have no chain id,
-- so the copy below fails the chain_id CHECK and the migration aborts instead of
-- inventing one.

CREATE TABLE tx_journal_v2 (
  id                INTEGER PRIMARY KEY,
  chain_id          INTEGER NOT NULL CHECK (chain_id > 0),
  wallet            TEXT    NOT NULL,
  nonce             INTEGER NOT NULL CHECK (nonce >= 0),
  hash              TEXT    NOT NULL,                        -- unique among live rows (index below)
  raw               TEXT    NOT NULL,
  targets           TEXT    NOT NULL DEFAULT '[]',          -- JSON array of target ids
  state             TEXT    NOT NULL CHECK (state IN ('pending', 'included', 'dropped', 'replaced')),
  block             INTEGER,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  module            TEXT    NOT NULL,
  kind              TEXT    NOT NULL,                        -- the action kind, or 'cancel'
  action_id         TEXT    NOT NULL,                        -- one send request; its replacements share it
  to_addr           TEXT    NOT NULL,
  calldata          TEXT    NOT NULL,
  gas               INTEGER NOT NULL CHECK (gas > 0),
  gas_price         TEXT    NOT NULL,                        -- wei, decimal
  proof             TEXT    NOT NULL DEFAULT '[]',           -- JSON ProofRequirement[]
  replaces          INTEGER,                                 -- id of the row this one fee-bumps
  out               INTEGER NOT NULL CHECK (out IN (0, 1)),  -- 1: may have reached a node
  send_status       TEXT    NOT NULL CHECK (send_status IN ('unknown', 'accepted', 'rejected')),
  broadcasts        INTEGER NOT NULL DEFAULT 0 CHECK (broadcasts >= 0),
  last_broadcast_at INTEGER,
  nonce_passed_at   INTEGER,
  replaced_by       TEXT,
  receipt_status    INTEGER CHECK (receipt_status IN (0, 1)),
  verdict           TEXT    CHECK (verdict IN ('proved', 'partial', 'no-proof', 'reverted', 'cancel')),
  verify            TEXT,                                    -- JSON {proved, unproved}
  note              TEXT,
  CHECK (state <> 'dropped' OR out = 0),
  CHECK ((state = 'included') = (block IS NOT NULL AND receipt_status IS NOT NULL AND verdict IS NOT NULL)),
  CHECK ((state = 'replaced') = (replaced_by IS NOT NULL))
) STRICT;

INSERT INTO tx_journal_v2 (id, chain_id, wallet, nonce, hash, raw, targets, state, block, created_at, updated_at,
                           module, kind, action_id, to_addr, calldata, gas, gas_price, out, send_status)
SELECT id, 0, wallet, nonce, hash, raw, targets, state, block, created_at, updated_at,
       '', '', '', '', '', 1, '0', 1, 'unknown'
FROM tx_journal;

DROP TABLE tx_journal;
ALTER TABLE tx_journal_v2 RENAME TO tx_journal;

CREATE INDEX tx_journal_wallet_nonce ON tx_journal (chain_id, wallet, nonce);
-- A hash is unique among rows that are not dropped. Legacy signatures are
-- deterministic (RFC 6979): re-sending a dropped action with the same nonce, gas
-- and price produces the SAME bytes. The dropped row keeps its history; the live
-- row is the one a receipt resolves.
CREATE UNIQUE INDEX tx_journal_hash_live ON tx_journal (hash) WHERE state <> 'dropped';
CREATE INDEX tx_journal_hash ON tx_journal (hash);
CREATE INDEX tx_journal_open ON tx_journal (wallet) WHERE state = 'pending';
CREATE INDEX tx_journal_action ON tx_journal (action_id);
CREATE UNIQUE INDEX tx_journal_one_included ON tx_journal (chain_id, wallet, nonce) WHERE state = 'included';
CREATE UNIQUE INDEX tx_journal_action_once ON tx_journal (action_id) WHERE state = 'included';

-- R-SND-1: a key is owned by exactly one process. A lease is taken in one
-- BEGIN IMMEDIATE transaction; a live owner heartbeats it; another process may
-- take it only once the heartbeat is older than the TTL.
CREATE TABLE wallet_leases (
  chain_id     INTEGER NOT NULL,
  wallet       TEXT    NOT NULL,
  owner        TEXT    NOT NULL,
  pid          INTEGER NOT NULL,
  host         TEXT    NOT NULL,
  acquired_at  INTEGER NOT NULL,
  heartbeat_at INTEGER NOT NULL,
  PRIMARY KEY (chain_id, wallet)
) STRICT;

-- Nonces below `nonce` are accounted for outside this journal: consumed by
-- transactions an operator has looked at and acknowledged (Lane.resume after a
-- second-sender halt). Without it, a lane that saw foreign nonces at idle would
-- re-halt forever, because the chain stays ahead of the journal.
CREATE TABLE wallet_nonce_floor (
  chain_id INTEGER NOT NULL,
  wallet   TEXT    NOT NULL,
  nonce    INTEGER NOT NULL CHECK (nonce >= 0),
  set_at   INTEGER NOT NULL,
  reason   TEXT    NOT NULL,
  PRIMARY KEY (chain_id, wallet)
) STRICT;
