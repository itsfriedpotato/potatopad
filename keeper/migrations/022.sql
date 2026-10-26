-- Keeper audit-final run B13 (2026-10-26), item 1: the AF-25 cutover preflight is set-based, not count-based.
-- One row per Portal 8 launch the crank's P8 job has seen (`first_seen_at`), and when it was last planned with the
-- gate open inside the CURRENT live window (`planned_at`; NULL once the window breaks: gate closed, a stall, a
-- module-gated P8 nonce, a stale record). The preflight (src/modules/p8/operations.ts p8CutoverReadiness) says the
-- old keeper is stoppable only when every launch the registry knows has a planned_at. A restart cannot shorten the
-- pass (the rows persist) and cannot inflate it (only a planned tick writes planned_at). Item 2: a launch found after
-- the verdict has no planned_at, so the verdict is false again until it is planned, and `p8:launch-unplanned:<token>`
-- (warn) fires when it stays unplanned for a whole pass window.
CREATE TABLE p8_pass_launches (
  token         TEXT    PRIMARY KEY,
  first_seen_at INTEGER NOT NULL,
  planned_at    INTEGER
) STRICT;
