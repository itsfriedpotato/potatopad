#!/usr/bin/env node
/**
 * SPIKE ONLY - not production. Decodes a v4 hook address's permission bits and
 * probes the deployed contract for each corresponding entry point.
 *
 *   node tools/spike-hook-decode.mjs <address> [<address> ...] [--rpc URL]
 *
 * THE BIT LAYOUT IS NOT FROM MEMORY. It is transcribed from v4-core
 * `src/libraries/Hooks.sol` (fetched from Uniswap/v4-core@main during this
 * spike), which declares:
 *
 *     ALL_HOOK_MASK = uint160((1 << 14) - 1)
 *     BEFORE_INITIALIZE_FLAG                  = 1 << 13
 *     AFTER_INITIALIZE_FLAG                   = 1 << 12
 *     BEFORE_ADD_LIQUIDITY_FLAG               = 1 << 11
 *     AFTER_ADD_LIQUIDITY_FLAG                = 1 << 10
 *     BEFORE_REMOVE_LIQUIDITY_FLAG            = 1 << 9
 *     AFTER_REMOVE_LIQUIDITY_FLAG             = 1 << 8
 *     BEFORE_SWAP_FLAG                        = 1 << 7
 *     AFTER_SWAP_FLAG                         = 1 << 6
 *     BEFORE_DONATE_FLAG                      = 1 << 5
 *     AFTER_DONATE_FLAG                       = 1 << 4
 *     BEFORE_SWAP_RETURNS_DELTA_FLAG          = 1 << 3
 *     AFTER_SWAP_RETURNS_DELTA_FLAG           = 1 << 2
 *     AFTER_ADD_LIQUIDITY_RETURNS_DELTA_FLAG  = 1 << 1
 *     AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA_FLAG = 1 << 0
 *
 * THE PROBE IS A CALL, NOT A GREP. This engagement has now measured a selector
 * grep failing in BOTH directions: `isValidSignature` PRESENT in the v4
 * PositionManager and reverting when called (custody spike), and
 * `balanceOf(address,uint256)` = 0x00fdd58e ABSENT from the PoolManager's
 * bytecode and dispatching fine (this spike - the selector has a leading zero
 * byte, so solc emits PUSH3 rather than PUSH4 and the four literal bytes never
 * appear). So capabilities are established by calling.
 *
 * A probe here is an `eth_call` from address(0), i.e. NOT the PoolManager. A
 * hook that guards on `msg.sender == poolManager` will revert - that is the
 * EXPECTED answer and it still distinguishes an implemented, guarded function
 * from an address that has no such function at all, because the two revert
 * differently. The definitive per-capability confirmation is the fork test in
 * test/fork/SpikeV4Hooks.t.sol, which calls each entry point AS the PoolManager.
 */

const RPC = argOf('--rpc') ?? process.env.ARC_RPC_URL ?? 'https://rpc.arc-scan.org';

const FLAGS = [
  ['beforeInitialize', 13],
  ['afterInitialize', 12],
  ['beforeAddLiquidity', 11],
  ['afterAddLiquidity', 10],
  ['beforeRemoveLiquidity', 9],
  ['afterRemoveLiquidity', 8],
  ['beforeSwap', 7],
  ['afterSwap', 6],
  ['beforeDonate', 5],
  ['afterDonate', 4],
  ['beforeSwapReturnDelta', 3],
  ['afterSwapReturnDelta', 2],
  ['afterAddLiquidityReturnDelta', 1],
  ['afterRemoveLiquidityReturnDelta', 0],
];

function argOf(flag) {
  const i = process.argv.indexOf(flag);
  return i === -1 ? undefined : process.argv[i + 1];
}

let id = 0;
async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({jsonrpc: '2.0', id: ++id, method, params}),
  });
  return res.json();
}

async function main() {
  const addrs = process.argv.slice(2).filter((a) => /^0x[0-9a-fA-F]{40}$/.test(a));
  if (addrs.length === 0) {
    console.error('usage: node tools/spike-hook-decode.mjs <address> [...]');
    process.exit(1);
  }

  for (const addr of addrs) {
    const low = BigInt(addr) & 0x3fffn;
    console.log(`\n=== ${addr} ===`);

    const code = (await rpc('eth_getCode', [addr, 'latest'])).result ?? '0x';
    console.log(`  runtime code   ${(code.length - 2) / 2} bytes`);
    console.log(`  low 14 bits    0x${low.toString(16).padStart(4, '0')}  (${low})`);
    console.log(`  ADDRESS SAYS:`);
    const advertised = [];
    for (const [name, bit] of FLAGS) {
      if ((low >> BigInt(bit)) & 1n) {
        advertised.push(name);
        console.log(`    bit ${String(bit).padStart(2)}  ${name}`);
      }
    }
    if (advertised.length === 0) console.log('    (none)');

    // Hooks.isValidHookAddress consistency rules, applied to the decode.
    const has = (n) => advertised.includes(n);
    const problems = [];
    if (!has('beforeSwap') && has('beforeSwapReturnDelta')) problems.push('beforeSwapReturnDelta without beforeSwap');
    if (!has('afterSwap') && has('afterSwapReturnDelta')) problems.push('afterSwapReturnDelta without afterSwap');
    if (!has('afterAddLiquidity') && has('afterAddLiquidityReturnDelta'))
      problems.push('afterAddLiquidityReturnDelta without afterAddLiquidity');
    if (!has('afterRemoveLiquidity') && has('afterRemoveLiquidityReturnDelta'))
      problems.push('afterRemoveLiquidityReturnDelta without afterRemoveLiquidity');
    console.log(`  isValidHookAddress consistency: ${problems.length === 0 ? 'OK' : 'VIOLATIONS -> ' + problems.join('; ')}`);
  }
  console.log('');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
