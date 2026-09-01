"use client";

import { txUrl } from "@/lib/config";
import type { TxState } from "@/lib/hooks";

function errorMessage(error: unknown): string {
  if (error && typeof error === "object" && "shortMessage" in error) {
    return String((error as { shortMessage: unknown }).shortMessage);
  }
  if (error instanceof Error) return error.message;
  return "Transaction failed";
}

/** Inline transaction lifecycle indicator for a useTx() flow. */
export function TxStatus({
  tx,
  chainId,
  successLabel = "Transaction confirmed",
}: {
  tx: TxState;
  chainId: number;
  successLabel?: string;
}) {
  const { hash, isPending, isConfirming, confirmed, reverted, error } = tx;
  if (!isPending && !isConfirming && !confirmed && !reverted && !error) return null;

  const link = hash ? txUrl(chainId, hash) : undefined;

  let body: React.ReactNode = null;
  // Arc's palette has no green, so a confirmed transaction cannot be a green
  // pill. It takes validator-blue and a failure takes burnt-block, the same up
  // and down this product uses for a buy and a sell, so one vocabulary covers
  // both. The words already say which is which; the colour only agrees with them.
  let tone = "border-[#D5E0E7] bg-[#F4F6F8] text-[#41464C]";

  if (isPending) {
    body = "Confirm the transaction in your wallet…";
  } else if (isConfirming) {
    body = "Transaction submitted, waiting for confirmation…";
  } else if (reverted) {
    tone = "border-[#702718]/30 bg-[#702718]/[0.06] text-[#702718]";
    body = "Transaction reverted on-chain.";
  } else if (confirmed) {
    tone = "border-[#2F578C]/30 bg-[#2F578C]/[0.06] text-[#2F578C]";
    body = successLabel;
  } else if (error) {
    tone = "border-[#702718]/30 bg-[#702718]/[0.06] text-[#702718]";
    body = errorMessage(error);
  }

  return (
    <div className={`mt-3 break-words rounded-lg border px-3 py-2 text-xs ${tone}`}>
      {body}
      {link && (
        <>
          {" "}
          <a href={link} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            View on explorer
          </a>
        </>
      )}
    </div>
  );
}
