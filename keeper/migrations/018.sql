-- Keeper audit step 3b (2026-10-06), phase 5: storage (F-1, F-2) and the C-4 dispatch reads.
--
-- F-1 / F-2: every per-pass journal query is O(new work), not O(history).
-- `seq` is a monotonic change sequence: every insert and every update of a journal row stamps it with
-- the next value (one writer at a time, so seq follows commit order). Each consumer keeps a high-water
-- mark in `cursors` and reads only rows with seq above it; a row that changes again is seen again.
CREATE TABLE journal_seq (id INTEGER PRIMARY KEY CHECK (id = 1), n INTEGER NOT NULL) STRICT;
ALTER TABLE tx_journal ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
UPDATE tx_journal SET seq = id;
INSERT INTO journal_seq (id, n) VALUES (1, (SELECT coalesce(max(id), 0) FROM tx_journal));
CREATE INDEX tx_journal_seq ON tx_journal (seq);
CREATE TRIGGER tx_journal_seq_insert AFTER INSERT ON tx_journal BEGIN
  UPDATE journal_seq SET n = n + 1 WHERE id = 1;
  UPDATE tx_journal SET seq = (SELECT n FROM journal_seq WHERE id = 1) WHERE id = NEW.id;
END;
CREATE TRIGGER tx_journal_seq_update AFTER UPDATE ON tx_journal WHEN NEW.seq = OLD.seq BEGIN
  UPDATE journal_seq SET n = n + 1 WHERE id = 1;
  UPDATE tx_journal SET seq = (SELECT n FROM journal_seq WHERE id = 1) WHERE id = NEW.id;
END;

-- A-3: the pool's head high-water when the row was signed. A nonce that the chain's count AT THAT BLOCK already
-- shows consumed was taken before we signed (a stale-low count read), not by a second sender racing us.
ALTER TABLE tx_journal ADD COLUMN signed_head INTEGER;

-- In-flight rows (IN_FLIGHT in src/core/journal): the per-target in-flight checks read only these.
CREATE INDEX tx_journal_in_flight ON tx_journal (id) WHERE state = 'pending' OR (state = 'included' AND settled = 0);
-- C-4: "included after the plan block" reads only recent inclusions.
CREATE INDEX tx_journal_included_block ON tx_journal (block) WHERE state = 'included';
-- The monitor's "newest proved P9 inclusion" and the burn report's last-day window.
CREATE INDEX tx_journal_proved_at ON tx_journal (module, updated_at) WHERE state = 'included' AND verdict = 'proved';
CREATE INDEX tx_journal_included_at ON tx_journal (updated_at) WHERE state = 'included';
-- keeper_runtime rows by write time: the burn report reads only gas costs written in the last day.
CREATE INDEX keeper_runtime_at ON keeper_runtime (at);
