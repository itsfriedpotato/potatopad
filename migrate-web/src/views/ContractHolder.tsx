/**
 * R9-16: the read-only panel for a holder the page can't send for: a Safe, an ERC-4337 account or any other contract (an address with
 * code that isn't an EIP-7702 delegated EOA), connected or typed in. It shows the leaf, the proof, and the exact approve and deposit calls
 * (to, value 0, data) to submit through the contract's own wallet. It builds no transaction, asks no wallet and signs nothing: its only
 * network use is reads through the configured RPC.
 */
import { useEffect, useMemo, useState } from "react";
import { getAddress, isAddress, type Address, type Hex, type PublicClient } from "viem";
import type { PageConfig } from "../config";
import { ERC20_ABI, MIGRATION_ABI, PHASE } from "../lib/abi";
import { contractHolderWarning, contractHolderCalls, holderKind, type ContractHolderCalls, type HolderKind } from "../lib/contract-holder";
import { explainError } from "../lib/errors";
import { amount as fmt, parseAmount } from "../lib/format";
import type { MigrationState } from "../lib/reads";
import { checkEligibility } from "../lib/safety";
import { standardLeaf } from "@tools/open-check-lib.js";

interface Props {
  m: MigrationState;
  config: PageConfig;
  read: PublicClient;
  snapshotText: string | null;
  snapshotError: string | null;
  /** A connected wallet that is itself a contract: the panel opens on it. */
  connected?: Address | null;
  /** M1.10 audit: the owner-only refusal (a pending owner, for example). Set, the panel gives out no calls, as the buttons give none. */
  ownerProblem?: string | null;
}

export interface Looked {
  holder: Address;
  kind: HolderKind;
  deposited: bigint;
  balance: bigint;
}

const KIND_TEXT: Record<HolderKind, string> = {
  contract: "a contract (a Safe, a smart account or another contract): this page can't send for it",
  "eip-7702": "an EIP-7702 delegated account: it still has a key, so it can use this page's buttons",
  "key-held": "a key-held address: it can use this page's buttons",
};

/**
 * The calls the panel offers, or why it offers none. M1.10 audit: an owner problem (the page's owner-only verdict, such as a pending
 * owner who could accept ownership and withdraw the deposits) offers no calls at all, exactly as the page's own buttons offer none.
 */
export function contractHolderOffer(o: { depositOpen: boolean; ownerProblem: string | null; eligibility: ReturnType<typeof checkEligibility> | null; looked: Looked | null; amountText: string; migration: Address; oldToken: Address; decimals: number }): { calls: ContractHolderCalls | null; problem: string | null } {
  if (!o.looked || o.eligibility?.kind !== "eligible") return { calls: null, problem: null };
  if (o.ownerProblem) return { calls: null, problem: `No calls: deposits are not offered while this stands: ${o.ownerProblem}` };
  // M1.10 audit round 2 (L-1): the calls only while deposits are open; any other time they revert, and a lone approve would dangle.
  if (!o.depositOpen) return { calls: null, problem: "No calls: the deposit window isn't open, so a deposit would revert." };
  const e = o.eligibility;
  const room = e.snapshotBalance - o.looked.deposited;
  const parsed = o.amountText.trim() === "" ? room : parseAmount(o.amountText, o.decimals);
  if (room <= 0n) return { calls: null, problem: "This address has deposited its whole snapshot balance." };
  if (parsed === null) return { calls: null, problem: "That isn't an amount." };
  try {
    return { calls: contractHolderCalls({ migration: o.migration, oldToken: o.oldToken, holder: o.looked.holder, snapshotBalance: e.snapshotBalance, proof: e.proof, amount: parsed, alreadyDeposited: o.looked.deposited }), problem: null };
  } catch (err) {
    return { calls: null, problem: `No calls: ${err instanceof Error ? err.message : String(err)}.` };
  }
}

/**
 * R10-25: the typed address, or why it isn't one. viem's getAddress doesn't check a mixed-case checksum, so the "wrong checksum" sentence
 * was unreachable; the strict check makes it reachable. All lower case (no checksum to get wrong) is accepted.
 */
export function parseHolderAddress(raw: string): { ok: true; holder: Address } | { ok: false; problem: string } {
  const t = raw.trim();
  if (!isAddress(t, { strict: false })) return { ok: false, problem: "That isn't an address." };
  if (!isAddress(t, { strict: true })) return { ok: false, problem: "That address has a wrong checksum: copy it again, or type it all in lower case." };
  return { ok: true, holder: getAddress(t) };
}

export function ContractHolder({ m, config, read, snapshotText, snapshotError, connected, ownerProblem = null }: Props) {
  const [text, setText] = useState(connected ?? "");
  const [looked, setLooked] = useState<Looked | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [amountText, setAmountText] = useState("");
  useEffect(() => {
    if (connected) setText(connected);
  }, [connected]);

  const lookUp = async (raw: string) => {
    setError(null);
    setLooked(null);
    const parsed = parseHolderAddress(raw);
    if (!parsed.ok) return setError(parsed.problem);
    const holder = parsed.holder;
    // R10-25: every click on Show re-reads the code, the deposit and the balance at the head, so a deposit made since shows.
    try {
      const [code, deposited, balance] = await Promise.all([
        read.getCode({ address: holder }),
        read.readContract({ address: config.migration, abi: MIGRATION_ABI, functionName: "deposited", args: [holder] }) as Promise<bigint>,
        read.readContract({ address: m.oldToken, abi: ERC20_ABI, functionName: "balanceOf", args: [holder] }),
      ]);
      setLooked({ holder, kind: holderKind(code), deposited, balance });
      setAmountText("");
    } catch (e) {
      setError(explainError(e));
    }
  };
  useEffect(() => {
    if (connected) void lookUp(connected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  const eligibility = useMemo(() => (looked && snapshotText !== null ? checkEligibility(snapshotText, { chainId: m.chainId, merkleRoot: m.merkleRoot, snapshotBlock: m.snapshotBlock, oldToken: m.oldToken }, looked.holder) : null), [looked, snapshotText, m.chainId, m.merkleRoot, m.snapshotBlock, m.oldToken]);
  const depositOpen = m.phase === PHASE.Open && m.now < m.depositEnd;

  const { calls, problem: amountProblem } = contractHolderOffer({ depositOpen, ownerProblem, eligibility, looked, amountText, migration: config.migration, oldToken: m.oldToken, decimals: m.old.decimals });

  return (
    <section data-testid="contract-holder">
      <h2>Holding {m.old.symbol} in a Safe or a smart account?</h2>
      <p className="warn" data-testid="contract-holder-warning">{contractHolderWarning(m.snapshotBlock, m.old.symbol)}</p>
      <p className="muted">
        Type the holding address to see its snapshot entry and the two calls its own wallet would submit. This panel is read-only: it builds no transaction, asks no wallet and signs nothing.
      </p>
      <label>
        Holding address
        <input data-testid="contract-holder-address" className="mono" value={text} onChange={(e) => setText(e.target.value)} placeholder="0x…" spellCheck={false} />
      </label>
      <button data-testid="contract-holder-show" onClick={() => void lookUp(text)}>
        Show its entry and calls
      </button>
      {error && <p className="refused" data-testid="contract-holder-error">{error}</p>}
      {looked && (
        <div className="contract-holder-result">
          <p data-testid="contract-holder-kind">
            <span className="mono">{looked.holder}</span> is {KIND_TEXT[looked.kind]}.
          </p>
          {snapshotError && <p className="refused">{snapshotError}</p>}
          {snapshotText === null && !snapshotError && <p>Loading the snapshot file…</p>}
          {eligibility?.kind === "refused" && <p className="refused">Snapshot refused: {eligibility.reason}</p>}
          {eligibility?.kind === "not-in-snapshot" && <p data-testid="contract-holder-not-in-snapshot">This address isn't in the snapshot taken at block {m.snapshotBlock.toString()}, so it has nothing to deposit.</p>}
          {eligibility?.kind === "eligible" && (
            <>
              <dl className="grid">
                <dt>Snapshot balance</dt>
                <dd data-testid="contract-holder-balance" data-raw={eligibility.snapshotBalance.toString()}>{fmt(eligibility.snapshotBalance, m.old.decimals, m.old.symbol)}</dd>
                <dt>Already deposited</dt>
                <dd>{fmt(looked.deposited, m.old.decimals, m.old.symbol)}</dd>
                <dt>Holds now</dt>
                <dd>{fmt(looked.balance, m.old.decimals, m.old.symbol)}</dd>
              </dl>
              <h3>Its leaf and proof</h3>
              <p className="muted">The leaf is OpenZeppelin's standard leaf, keccak256(keccak256(abi.encode(address, snapshotBalance))), and the proof verifies against the migration's on-chain root {m.merkleRoot}.</p>
              <pre className="mono calldata" data-testid="contract-holder-leaf">{standardLeaf(looked.holder, eligibility.snapshotBalance)}</pre>
              <pre className="mono calldata" data-testid="contract-holder-proof">{JSON.stringify(eligibility.proof, null, 1)}</pre>
              {!depositOpen && <p className="warn" data-testid="contract-holder-closed">The deposit window isn't open, so a deposit would revert now. No calls are shown outside it.</p>}
              <label>
                Amount to deposit ({m.old.symbol}, blank for everything it can still deposit)
                <input data-testid="contract-holder-amount" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
              </label>
              {amountProblem && <p className={ownerProblem ? "refused" : "warn"} data-testid="contract-holder-problem">{amountProblem}</p>}
              {calls && (
                <>
                  {looked.balance < calls.amount && <p className="warn">This address holds less than that amount now, so the deposit would revert until it holds it.</p>}
                  <p>
                    Submit these two calls, in this order, through the holding contract's own wallet, so that the contract itself is the sender: the migration only credits the address that sends the deposit. The approval is for exactly {fmt(calls.amount, m.old.decimals, m.old.symbol)}, never more.
                  </p>
                  <CallBox n={1} what={`approve: ${m.old.symbol}.approve(migration, amount)`} call={calls.approve} testid="ch-approve" />
                  <CallBox n={2} what="deposit: migration.deposit(amount, snapshotBalance, proof)" call={calls.deposit} testid="ch-deposit" />
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function CallBox({ n, what, call, testid }: { n: number; what: string; call: { to: Address; value: 0n; data: Hex }; testid: string }) {
  return (
    <div className="calldata-box" data-testid={testid}>
      <h4>
        {n}. {what}
      </h4>
      <dl className="grid">
        <dt>to</dt>
        <dd className="mono" data-testid={`${testid}-to`}>{call.to}</dd>
        <dt>value</dt>
        <dd className="mono" data-testid={`${testid}-value`}>{call.value.toString()}</dd>
        <dt>data</dt>
        <dd>
          <pre className="mono calldata" data-testid={`${testid}-data`}>{call.data}</pre>
        </dd>
      </dl>
    </div>
  );
}
