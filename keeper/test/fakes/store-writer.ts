/**
 * Child process for the crash/reopen test. Opens the store and commits forever:
 * each transaction writes 10 tx_journal rows sharing one nonce and moves a
 * cursor to that nonce, then prints the nonce on stdout AFTER COMMIT. The
 * parent SIGKILLs it at a random moment.
 */
import { Store } from "../../src/core/store/index.ts";

const store = Store.open(process.argv[2]!);
let n = (store.getCursor("test", "topic", "crash") ?? 0) + 1;
for (;;) {
  store.tx((db) => {
    for (let i = 0; i < 10; i++)
      db.run(
        `INSERT INTO tx_journal (chain_id, wallet, nonce, hash, raw, state, created_at, updated_at,
                                 module, kind, action_id, to_addr, calldata, gas, gas_price, out, send_status)
         VALUES (1, ?, ?, ?, ?, 'pending', ?, ?, 'test', 'crash', ?, '0xto', '0x', 21000, '1', 1, 'unknown')`,
        `0xwallet${i}`, n, `0x${n.toString(16)}-${i}`, "0x" + "00".repeat(100), n, n, `a-${n}-${i}`,
      );
    store.setCursor("test", "topic", "crash", n, n);
  });
  process.stdout.write(`${n}\n`);
  n++;
}
