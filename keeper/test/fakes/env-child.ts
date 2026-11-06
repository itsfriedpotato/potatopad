/**
 * Audit B-3 fake: a child run under superviseServices that records the lease
 * generation variables it was given, one line per run, then exits 1 (so it is
 * restarted) until it has run `runs` times. argv: <log> <runs>.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const [log, runs] = process.argv.slice(2) as [string, string];
appendFileSync(log, `${JSON.stringify({ generation: process.env.KEEPER_LEASE_GENERATION ?? null, dead: process.env.KEEPER_LEASE_DEAD_GENERATIONS ?? null })}\n`);
const done = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").length : 0;
process.exitCode = done >= Number(runs) ? 0 : 1;
