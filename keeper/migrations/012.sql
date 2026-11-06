-- H17: operator resume of a lane halted by second-sender evidence.
-- The API and the operator CLI run outside the process that owns the lane, so a
-- resume is a durable REQUEST. Only the owning lane applies it, on its own
-- serial queue, after re-reading the live nonce and checking that it equals the
-- nonce the operator acknowledged. Every request ends applied or refused; a
-- refused request is never retried — the operator files a new one.
CREATE TABLE lane_resume_requests (
 id           INTEGER PRIMARY KEY,
 chain_id     INTEGER NOT NULL,
 wallet       TEXT    NOT NULL CHECK (wallet = lower(wallet) AND length(wallet) = 42),
 ack_nonce    INTEGER NOT NULL CHECK (ack_nonce >= 0),
 reason       TEXT    NOT NULL CHECK (length(reason) >= 8),
 operator     TEXT    NOT NULL CHECK (length(operator) >= 1),
 state        TEXT    NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'applied', 'refused')),
 requested_at INTEGER NOT NULL,
 resolved_at  INTEGER,
 detail       TEXT,
 CHECK ((state = 'pending') = (resolved_at IS NULL))
) STRICT;
-- At most one open request per wallet: two operators cannot race two acknowledgements.
CREATE UNIQUE INDEX lane_resume_one_pending ON lane_resume_requests(chain_id, wallet) WHERE state = 'pending';
