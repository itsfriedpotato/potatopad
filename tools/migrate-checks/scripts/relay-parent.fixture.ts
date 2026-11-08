/**
 * Fixture for relay-process.test.ts, never run by hand: a parent that starts the relay, says its pid, and waits to be killed
 * outright, so none of its own cleanup can run. ARC_RPC_URL here is the test's loopback stand-in, never a real endpoint.
 */
import { startRelayProcess } from "./relay-process.js";

const relay = await startRelayProcess(process.env.ARC_RPC_URL ?? "");
console.log(`relay pid ${relay.pid}`);
setInterval(() => undefined, 1 << 30);
