-- Run B7 (B6 found-not-fixed #2): the block a P9 crank group's hold was decided at. A crank receipt from an older
-- block (settled late) must not shorten a hold decided at a newer one (src/modules/p9/module.ts receipt). NULL for a
-- hold written before this migration: no receipt is ignored against it.
ALTER TABLE p9_groups ADD COLUMN hold_block INTEGER CHECK(hold_block IS NULL OR hold_block >= 0);
