/**
 * Run B13 item 4 (Andrew's round-6 finding): Arc's per-transaction gas cap, 16,777,216 (2^24). A send signed above it
 * is refused by every Arc node, so a ceiling above it would make every Portal 9 send (signed at KEEPER_MAX_GAS, O-15)
 * fail. Every gas limit the keeper sets or derives is bounded by it: KEEPER_MAX_GAS (loadConfig, handoff-check), the
 * planner's ceiling (the GasPlanner constructor), the per-send gas (`gasFor`: estimate × margin, never above the ceiling; a P9
 * send's floor `minGas` is the ceiling), the P9 simulator's gas, the Multicall3 read batches' eth_call gas, and the hub
 * top-ups (planned through the same planner: 21,000 × margin).
 */
export const ARC_MAX_TX_GAS = 16_777_216n;
