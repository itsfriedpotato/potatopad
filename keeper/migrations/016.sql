-- Q1 (M's ruling, 2026-10-06d): a P9 reorg can keep the same token at the same index but change its
-- record (for example positionId). H22c quarantines that as `replaced` by itself, and the keyless
-- clear compares against the OLD record, so it could never apply. Such a launch now clears by token,
-- but ONLY when the operator acknowledges the change (`--ack-record-change`). The acknowledgment is
-- bound to the keccak-256 of the NEW record the operator was shown: the crank applies the request
-- only if the canonical record at the index still hashes to it. NULL for every other request.
ALTER TABLE registry_quarantine_clears ADD COLUMN ack_record_hash TEXT
  CHECK (ack_record_hash IS NULL OR (module = 'p9' AND length(ack_record_hash) = 66 AND ack_record_hash = lower(ack_record_hash)));
