-- Keeper audit-final run B13 (2026-10-26), item 7: /healthz and /status must not scan the whole journal
-- (Andrew's round-6 finding: they slowed down as history grew).
--
-- `sends` (per-wallet attempts and proved sends) is kept as counters maintained by triggers on every insert, delete
-- and verdict change of tx_journal, so /status reads one small table instead of grouping the journal. The counts are
-- exactly what `SELECT wallet,count(*),sum(verdict='proved') FROM tx_journal GROUP BY wallet` gives at any moment
-- (retention's deletes are counted down too). Seeded from the journal as it stands.
CREATE TABLE tx_journal_wallet_stats (
  wallet   TEXT    PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  proved   INTEGER NOT NULL DEFAULT 0 CHECK (proved >= 0)
) STRICT;
INSERT INTO tx_journal_wallet_stats (wallet, attempts, proved)
  SELECT wallet, count(*), coalesce(sum(verdict = 'proved'), 0) FROM tx_journal GROUP BY wallet;
CREATE TRIGGER tx_journal_stats_insert AFTER INSERT ON tx_journal BEGIN
  INSERT INTO tx_journal_wallet_stats (wallet, attempts, proved) VALUES (NEW.wallet, 1, NEW.verdict IS 'proved')
    ON CONFLICT (wallet) DO UPDATE SET attempts = attempts + 1, proved = proved + (NEW.verdict IS 'proved');
END;
CREATE TRIGGER tx_journal_stats_delete AFTER DELETE ON tx_journal BEGIN
  UPDATE tx_journal_wallet_stats SET attempts = attempts - 1, proved = proved - (OLD.verdict IS 'proved') WHERE wallet = OLD.wallet;
  DELETE FROM tx_journal_wallet_stats WHERE wallet = OLD.wallet AND attempts = 0;
END;
CREATE TRIGGER tx_journal_stats_update AFTER UPDATE OF wallet, verdict ON tx_journal BEGIN
  UPDATE tx_journal_wallet_stats SET attempts = attempts - 1, proved = proved - (OLD.verdict IS 'proved') WHERE wallet = OLD.wallet;
  INSERT INTO tx_journal_wallet_stats (wallet, attempts, proved) VALUES (NEW.wallet, 1, NEW.verdict IS 'proved')
    ON CONFLICT (wallet) DO UPDATE SET attempts = attempts + 1, proved = proved + (NEW.verdict IS 'proved');
  DELETE FROM tx_journal_wallet_stats WHERE attempts = 0;
END;
-- The 10-minute success window reads only rows resolved in the window, one partial index per state (included rows
-- already have tx_journal_included_at); partial, so no other query's plan changes (a plain (state, updated_at) index
-- made the planner walk every included row for the per-pass in-flight and receipt queries). The "last proved send"
-- reads the newest proved inclusion from a one-column partial index.
CREATE INDEX tx_journal_dropped_at ON tx_journal (updated_at) WHERE state = 'dropped';
CREATE INDEX tx_journal_replaced_at ON tx_journal (updated_at) WHERE state = 'replaced';
CREATE INDEX tx_journal_proved_updated ON tx_journal (updated_at) WHERE state = 'included' AND verdict = 'proved';
