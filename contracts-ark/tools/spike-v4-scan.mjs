#!/usr/bin/env node
/**
 * SPIKE ONLY - not production. Measures v4 PoolManager activity on Arc mainnet.
 *
 *   node tools/spike-v4-scan.mjs --from N --to N [--rpc URL]
 *
 * WHY UNFILTERED. Ground rule: an absence is only a finding if the measurement
 * could detect a presence. So this asks the node for EVERY log emitted by the
 * PoolManager over a range and tallies topic0 itself, rather than filtering on
 * a topic0 computed from an event signature typed from memory. If the signature
 * were wrong, a topic-filtered scan would return an empty set that looks exactly
 * like "no activity". The tally cannot lie that way: whatever the real topic0s
 * are, they show up in the histogram and get named or reported as unrecognised.
 *
 * MEASURED, and it is not what the spike brief said: the node bounds
 * `toBlock - fromBlock <= 10_000`, i.e. 10,001 blocks INCLUSIVE is accepted and
 * 10,002 is rejected with "eth_getLogs is limited to a 10,000 range". The brief
 * claimed exactly 10,001 blocks was rejected; it is not. This walk uses
 * 10,000-block inclusive windows, comfortably inside the real bound, and a
 * REJECTED WINDOW IS REPORTED, never silently counted as empty.
 */

const RPC = argOf('--rpc') ?? process.env.ARC_RPC_URL ?? 'https://rpc.arc-scan.org';
const POOL_MANAGER = '0x8366a39cc670b4001a1121b8f6a443a643e40951';
const WINDOW = 10_000;

// Recognition table only. These are keccak(signature) computed by `cast keccak`;
// a topic0 that is NOT in here is printed as unrecognised rather than dropped.
const KNOWN = {
  '0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438': 'Initialize',
  '0xf208f4912782fd25c7f114ca3723a2d5dd6f3bcc3ac8db5af63baa85f711d5ec': 'ModifyLiquidity',
  '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f': 'Swap',
};

function argOf(flag) {
  const i = process.argv.indexOf(flag);
  return i === -1 ? undefined : process.argv[i + 1];
}

let rpcId = 0;
async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({jsonrpc: '2.0', id: ++rpcId, method, params}),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${method}: ${json.error.message}`);
  return json.result;
}

const hex = (n) => '0x' + n.toString(16);

async function main() {
  const head = parseInt(await rpc('eth_blockNumber', []), 16);
  const from = parseInt(argOf('--from') ?? String(head - 200_000), 10);
  const to = parseInt(argOf('--to') ?? String(head), 10);

  console.log(`rpc            ${RPC}`);
  console.log(`head           ${head}`);
  console.log(`scanning       ${from} .. ${to}  (${to - from + 1} blocks)`);
  console.log('');

  const byTopic = new Map();
  const initializes = [];
  const modifies = [];
  let windows = 0;
  let rejected = 0;

  for (let lo = from; lo <= to; lo += WINDOW) {
    const hi = Math.min(lo + WINDOW - 1, to);
    let logs;
    try {
      logs = await rpc('eth_getLogs', [{address: POOL_MANAGER, fromBlock: hex(lo), toBlock: hex(hi)}]);
    } catch (e) {
      rejected++;
      console.log(`  WINDOW REJECTED ${lo}..${hi}: ${e.message}`);
      continue;
    }
    windows++;
    for (const log of logs) {
      const t0 = log.topics[0];
      byTopic.set(t0, (byTopic.get(t0) ?? 0) + 1);
      if (KNOWN[t0] === 'Initialize') initializes.push(log);
      if (KNOWN[t0] === 'ModifyLiquidity') modifies.push(log);
    }
  }

  console.log(`windows ok     ${windows}`);
  console.log(`windows reject ${rejected}`);
  console.log('');
  console.log('topic0 histogram (unfiltered - this is the measurement):');
  for (const [t0, n] of [...byTopic.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(5)}  ${t0}  ${KNOWN[t0] ?? '*** UNRECOGNISED ***'}`);
  }
  if (byTopic.size === 0) console.log('  (none)');

  // Initialize topics: [sig, poolId, currency0, currency1]
  console.log('');
  console.log(`Initialize logs: ${initializes.length}`);
  for (const l of initializes) {
    const poolId = l.topics[1];
    const c0 = '0x' + l.topics[2].slice(26);
    const c1 = '0x' + l.topics[3].slice(26);
    // data: fee(uint24) tickSpacing(int24) hooks(address) sqrtPriceX96 tick
    const d = l.data.slice(2);
    const word = (i) => d.slice(i * 64, (i + 1) * 64);
    const fee = parseInt(word(0), 16);
    const spacing = parseInt(word(1), 16);
    const hooks = '0x' + word(2).slice(24);
    console.log(
      `  blk ${parseInt(l.blockNumber, 16)}  pool ${poolId}\n` +
        `      c0 ${c0}  c1 ${c1}  fee ${fee}  spacing ${spacing}  hooks ${hooks}`,
    );
  }

  // ModifyLiquidity topics: [sig, poolId, sender, salt]
  console.log('');
  console.log(`ModifyLiquidity logs: ${modifies.length}`);
  const senders = new Map();
  for (const l of modifies) {
    const sender = '0x' + l.topics[2].slice(26);
    senders.set(sender, (senders.get(sender) ?? 0) + 1);
  }
  console.log('  by sender:');
  for (const [s, n] of [...senders.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${String(n).padStart(4)}  ${s}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
