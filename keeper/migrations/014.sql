-- H22b: P9 monitor cursor recovery. A monitor cursor whose block hash left the canonical chain
-- is rewound to the newest still-canonical checkpoint of its stream, and the state derived from
-- the orphaned range is rolled back in the same transaction.
-- Recent committed scan ends per stream (a bounded ring; the walk for a canonical ancestor).
CREATE TABLE p9_monitor_checkpoints (
 stream TEXT    NOT NULL,
 block  INTEGER NOT NULL,
 hash   TEXT    NOT NULL,
 PRIMARY KEY (stream, block)
) STRICT;
-- Per-block evidence behind the aggregates (p9_monitor_activity, identity:<key> state, identity
-- claim alerts). `grp` is the rollback group: 'identity' or 'buys:<token>'.
-- identity: key '<tx>:<logIndex>', subject = keccak(provider, subject), value {recipient, block, index}
-- buys:     key '<tx>:<kind>:<actor>', subject = actor,                   value {kind, at}
CREATE TABLE p9_monitor_evidence (
 grp     TEXT    NOT NULL,
 key     TEXT    NOT NULL,
 block   INTEGER NOT NULL,
 subject TEXT    NOT NULL,
 value   TEXT    NOT NULL,
 PRIMARY KEY (grp, key)
) STRICT;
CREATE INDEX p9_monitor_evidence_block ON p9_monitor_evidence(grp, block);
