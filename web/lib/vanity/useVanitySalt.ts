"use client";

/**
 * Mines a CREATE2 salt so a launch lands on a `0x7a70…` address, and hands the
 * create form the salt to submit. See {@link ./mine} for the derivation.
 *
 * The grind runs on the main thread in yielded chunks, not in a Web Worker.
 * Four hex chars is ~65k expected tries, well under a second of one core, and a
 * worker here was actively worse: Turbopack emitted the worker module as a raw
 * .ts asset rather than compiling it, which fails at runtime in a way that looks
 * exactly like "the grind just has not landed yet". Keep the target cheap enough
 * to stay here rather than reaching for a worker.
 *
 * Two properties this hook exists to guarantee:
 *
 *  1. It NEVER blocks or breaks a launch. Missing wallet, unreadable factory, a
 *     grind that has not landed yet: every one of those paths falls back to the
 *     fresh random salt the form used before, so the worst case is an ordinary
 *     un-branded address.
 *  2. The salt it returns always matches the launch actually being submitted.
 *     `initCodeHash` folds in name/symbol/isReward, so a salt mined for "Foo"
 *     is worthless for "Foob". Because the on-chain read is debounced, the live
 *     form can be ahead of what was mined, so {@link VanitySalt.resolveSalt}
 *     re-checks the live inputs and falls back rather than submitting a stale
 *     salt (which would still launch, just without the prefix).
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { bytesToHex } from "viem";
import { useReadContract } from "wagmi";
import { potatoCurvePadAbi } from "@/lib/abi";
import { createContext, mineChunk, toHex, type MineContext } from "./mine";

/** Only the one view the miner needs off PotatoTokenFactory. */
const tokenFactoryAbi = [
  {
    type: "function",
    name: "initCodeHash",
    stateMutability: "view",
    inputs: [
      { name: "name", type: "string" },
      { name: "symbol", type: "string" },
      { name: "isReward", type: "bool" },
    ],
    outputs: [{ name: "", type: "bytes32" }],
  },
] as const;

/**
 * ~2k salts is roughly one frame of work, so the form never visibly janks, and
 * the expected grind is only ~33 of these.
 */
const CHUNK = 2_000;

/**
 * Grind ceiling. The target lands in well under a second on any machine, so this
 * only exists to stop a pathological run from spinning a laptop fan; hitting it
 * just means the launch uses a random salt.
 */
const BUDGET_MS = 15_000;

const randomSalt = (): `0x${string}` => bytesToHex(crypto.getRandomValues(new Uint8Array(32)));

function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/**
 * Which token line the pad will deploy.
 *
 * A union rather than an `isReward` bool because the third line the pad
 * supports, Give-the-Poor (`kind == 2`), deploys from a DIFFERENT factory
 * (`poorTokenFactory`) with a two-argument `initCodeHash`. Mining that one as a
 * reward launch would compile fine and silently drop the prefix on every poor
 * launch, which is the exact failure the runtime factory read exists to stop.
 * The switch in {@link useVanitySalt} is exhaustive, so adding a line here has
 * to be a deliberate decision about which factory it mines against.
 */
export type LaunchKind = "plain" | "reward";

export type VanitySalt = {
  /** Salt to submit: the mined one when it still matches the live launch, else random. */
  resolveSalt: () => `0x${string}`;
};

export type UseVanitySaltOptions = {
  /** The curve pad being launched through. */
  pad: `0x${string}`;
  /** Launching wallet, i.e. the pad's msg.sender. */
  creator?: `0x${string}`;
  name: string;
  symbol: string;
  kind: LaunchKind;
  enabled: boolean;
};

type Mined = {
  salt: `0x${string}`;
  /** Identity of the launch this was mined for. */
  job: string;
};

/** The tuple a salt is only valid for: creator, deployer, and the initcode inputs. */
function jobKeyOf(
  creator: string | undefined,
  factory: string | undefined,
  name: string,
  symbol: string,
  isReward: boolean,
): string | null {
  if (!creator || !factory) return null;
  // Length-prefix the name so no separator choice can make ("a|b","c") key the
  // same launch as ("a","b|c").
  return `${creator.toLowerCase()}|${factory.toLowerCase()}|${name.length}:${name}|${symbol}|${isReward}`;
}

export function useVanitySalt(opts: UseVanitySaltOptions): VanitySalt {
  const { pad, creator, name, symbol, kind, enabled } = opts;

  // Exhaustive on purpose: see {@link LaunchKind}. Both lines below deploy from
  // the pad's `tokenFactory`, they only differ in the initcode this flag selects.
  let isReward: boolean;
  switch (kind) {
    case "plain":
      isReward = false;
      break;
    case "reward":
      isReward = true;
      break;
    default: {
      const unhandled: never = kind;
      throw new Error(`useVanitySalt: unhandled launch kind ${String(unhandled)}`);
    }
  }

  // The pad trims before it hashes, so mine against the trimmed strings the
  // submit path actually sends.
  const liveName = name.trim();
  const liveSymbol = symbol.trim();
  const minedName = useDebounced(liveName, 400);
  const minedSymbol = useDebounced(liveSymbol, 400);

  // Read the deployer off the pad rather than hardcoding it: the curve pad owns
  // its factories, so a repointed pad brings a new one and a stale constant
  // would silently mine addresses that never get used.
  const { data: factory } = useReadContract({
    address: pad,
    abi: potatoCurvePadAbi,
    functionName: "tokenFactory",
    query: { enabled: enabled && !!pad, staleTime: Infinity },
  });

  const canRead =
    enabled && !!creator && !!factory && minedName.length > 0 && minedSymbol.length > 0;

  const { data: initCodeHash } = useReadContract({
    address: factory,
    abi: tokenFactoryAbi,
    functionName: "initCodeHash",
    args: [minedName, minedSymbol, isReward],
    query: { enabled: canRead, staleTime: Infinity },
  });

  const job = useMemo(
    () => (canRead ? jobKeyOf(creator, factory, minedName, minedSymbol, isReward) : null),
    [canRead, creator, factory, minedName, minedSymbol, isReward],
  );

  // The grind's only observable is the salt it lands on. Nothing tracks "is it
  // still running", so the create form re-renders once per launch rather than
  // once per state transition of a miner nobody is watching.
  const [mined, setMined] = useState<Mined | null>(null);

  useEffect(() => {
    if (!job || !initCodeHash || !creator || !factory) return;

    setMined(null);

    let ctx: MineContext;
    try {
      ctx = createContext({
        creator,
        factory,
        initCodeHash,
        saltSeed: crypto.getRandomValues(new Uint8Array(32)),
      });
    } catch {
      // Malformed input from a read we did not expect. Stay quiet and let
      // resolveSalt fall back: a launch must never depend on the miner.
      return;
    }

    let cancelled = false;
    let cursor = 0;
    const deadline = Date.now() + BUDGET_MS;
    let timer: ReturnType<typeof setTimeout>;

    const step = () => {
      if (cancelled) return;
      const result = mineChunk(ctx, cursor, CHUNK);
      cursor = result.next;
      if (result.hit) {
        setMined({ salt: toHex(result.hit.salt), job });
        return;
      }
      // Budget spent without a hit. Give up silently; the launch takes a random
      // salt and lands on an ordinary address.
      if (Date.now() >= deadline) return;
      timer = setTimeout(step, 0);
    };
    timer = setTimeout(step, 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [job, initCodeHash, creator, factory]);

  // A salt is only usable if it was mined for exactly the launch on screen right
  // now. The debounce means the form can be ahead of the miner, and a stale salt
  // would launch fine but land on an unbranded address, so treat it as a miss.
  const liveJob = jobKeyOf(creator, factory, liveName, liveSymbol, isReward);
  const inSync = !!mined && !!liveJob && mined.job === liveJob;

  const resolveSalt = useCallback(
    () => (inSync && mined ? mined.salt : randomSalt()),
    [inSync, mined],
  );

  return { resolveSalt };
}
