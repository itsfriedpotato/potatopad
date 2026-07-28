"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Coins, HandHeart, ImageIcon, Loader2, Lock, Wallet } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { bytesToHex, decodeEventLog } from "viem";
import { useAccount, useReadContracts, useSignMessage } from "wagmi";
import { potatoCurvePadAbi } from "@/lib/abi";
import { SITE_URL, ZERO_ADDRESS } from "@/lib/config";
import { usePad, useTx } from "@/lib/hooks";
import { useAncientTokens } from "@/lib/ancient";
import { DESCRIPTION_MAX, tokenDescriptionHash } from "@/lib/feedback/message";
import { signAction } from "@/lib/feedback/sign";
import { formatEth, normalizeSocialUrl, resolveImageUri, tryParseEther } from "@/lib/format";
import { ConnectGate } from "@/components/ConnectGate";
import { NotDeployed } from "@/components/NotDeployed";
import { TxStatus } from "@/components/TxStatus";

/**
 * The treasury always takes half the WETH fees; the other half is the creator's.
 * A holder-rewards launch splits THAT half between the creator and holders, so
 * the creator's cut of total fees runs 0…50%.
 */
const CREATOR_HALF_PCT = 50;
/**
 * Largest creator cut a reward launch accepts. The pad rejects exactly
 * CREATOR_HALF_PCT (`creatorFeeBps >= CREATOR_FEE_SHARE_BPS -> InvalidConfig`),
 * because that pays holders zero while the token still carries the holder-rewards
 * badge. Keep the slider strictly inside the contract's bound so the form cannot
 * offer a launch that reverts.
 */
const MAX_CREATOR_CUT_PCT = CREATOR_HALF_PCT - 5;

const inputCls =
  "w-full rounded-lg border border-[#373433] bg-[#100E0D] px-4 py-3 text-sm text-[#E8E1DF] placeholder-[#78716C] outline-none transition-colors focus:border-[#EAB308] focus:ring-1 focus:ring-[#EAB308]/40";
const labelCls =
  "text-[11px] font-medium uppercase tracking-wider text-[#D3C5AC] font-mono";

// "Give the Poor" now launches a flat CASHBACK token (holder-rewards with the
// creator locked to 0 — no tiers, no 9x, no keeper), so it works without any
// off-chain infrastructure and is safe to show live. Set this back to
// `process.env.NODE_ENV !== "production"` to hide it in production again.
const SHOW_POOR_OPTION = true;

export default function CreatePage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  // Curve pad is the PRIMARY launcher: every new launch (plain or holder-rewards)
  // goes here. The direct pad stays read-only for coins already launched on it.
  const { curvePad, chainId, canLaunch } = usePad();
  const tx = useTx();
  const { tokens: ancientTokens } = useAncientTokens();
  const { address: userAddress } = useAccount();
  const { signMessageAsync } = useSignMessage();

  // Dev-buy cap. The atomic creator buy runs in the launch block (anti-snipe
  // active) and the creator is NOT exempt, so buying > MAX_WALLET reverts the
  // launch with DevBuyExceedsCap. MAX_WALLET is TOTAL_SUPPLY / 50 — 2% of
  // supply, i.e. 20M tokens. We estimate the ETH that buys 20M tokens off the
  // single-sided-v3 curve (starting at the opening price) so the form can warn
  // before submitting. Read the per-deployment start FDV on-chain.
  const { data: curveConsts } = useReadContracts({
    allowFailure: true,
    contracts: [
      { address: curvePad, abi: potatoCurvePadAbi, functionName: "actualStartFdv" },
      // Whether THIS pad supports Give-the-Poor (its registry is wired). Older
      // pads return zero / revert, so the option is hidden rather than offered
      // and then reverting the launch.
      { address: curvePad, abi: potatoCurvePadAbi, functionName: "poorRegistry" },
    ],
    query: { enabled: canLaunch },
  });
  const poorSupported = useMemo(() => {
    const reg = curveConsts?.[1]?.result as string | undefined;
    return !!reg && /^0x[0-9a-fA-F]{40}$/.test(reg) && reg !== ZERO_ADDRESS;
  }, [curveConsts]);
  const maxDevBuyWei = useMemo<bigint | undefined>(() => {
    const startFdv = curveConsts?.[0]?.result as bigint | undefined;
    if (startFdv === undefined || startFdv === 0n) return undefined;
    // Whole-token curve math (floats are fine for a UI bound). The FULL 1B supply
    // is single-sided liquidity L over [p_floor, p_top] (p_top = 256x the start FDV
    // for the 80/20 split); buying M tokens from the floor costs L·(√p1 − √p_floor)
    // where 1/√p1 = 1/√p_floor − M/L.
    const SUPPLY = 1e9,
      M = 2e7; // MAX_WALLET = TOTAL_SUPPLY / 50, i.e. 2% of supply
    const startEth = Number(startFdv) / 1e18;
    const pFloor = startEth / SUPPLY;
    const pTop = (startEth * 256) / SUPPLY; // outer FDV = 256x start
    const sf = Math.sqrt(pFloor),
      st = Math.sqrt(pTop);
    const L = SUPPLY / (1 / sf - 1 / st);
    const inv1 = 1 / sf - M / L;
    if (!(inv1 > 0)) return undefined; // M exceeds capacity (shouldn't happen)
    const wethMax = L * (1 / inv1 - sf); // ETH to buy exactly M tokens
    if (!(wethMax > 0) || !Number.isFinite(wethMax)) return undefined;
    // Gross up 1% fee, then a small haircut so the buy stays under the strict cap.
    const capEth = wethMax * 1.01 * 0.98;
    return BigInt(Math.floor(capEth * 1e18));
  }, [curveConsts]);

  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [image, setImage] = useState("");
  const [website, setWebsite] = useState("");
  const [twitter, setTwitter] = useState("");
  const [telegram, setTelegram] = useState("");
  // Social links live inside Basic Info as a collapsible, closed by default.
  const [socialsOpen, setSocialsOpen] = useState(false);
  const [description, setDescription] = useState("");
  const [devBuy, setDevBuy] = useState("");
  const [uploading, setUploading] = useState(false);
  // Object URL of the just-picked file: instant preview while IPFS propagates.
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  const [uploadErr, setUploadErr] = useState("");

  // Holder rewards: share the creator's half of the fees with everyone holding.
  const [rewardsOn, setRewardsOn] = useState(false);
  // Give the Poor Mode: poor wallets hold 2.5% and earn holder fees at a 9x
  // weight; everyone else is capped at 1% and earns at 1x. Both tiers earn — the
  // poor just earn 9x per token. Implies the holder-rewards fee split.
  const [poorOn, setPoorOn] = useState(false);
  // Pads that don't support Give-the-Poor must never have it selected.
  useEffect(() => {
    if (!poorSupported && poorOn) setPoorOn(false);
  }, [poorSupported, poorOn]);
  // True when the server reports a newer pad than this bundle was built with.
  const [staleClient, setStaleClient] = useState(false);
  const [creatorCutPct, setCreatorCutPct] = useState(0);
  const holderCutPct = CREATOR_HALF_PCT - creatorCutPct;

  async function handleUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadErr("");
    setUploading(true);
    // Preview the LOCAL file instantly. The pinned ipfs:// URI is what goes
    // on-chain, but a fresh pin takes minutes to propagate to public gateways,
    // so previewing via the URI showed a blank square right after upload.
    setLocalPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body: fd });
      const data = (await res.json()) as { uri?: string; error?: string };
      if (!res.ok || !data.uri) throw new Error(data.error || "upload failed");
      setImage(data.uri);
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : "upload failed");
    } finally {
      setUploading(false);
    }
  }

  const devBuyWei = devBuy.trim() === "" ? 0n : tryParseEther(devBuy);
  // A requested dev-buy is "too large" if it exceeds the cap — or if the cap
  // hasn't loaded yet (fail closed so a race can't submit an over-cap buy).
  const devBuyTooLarge =
    devBuyWei !== undefined &&
    devBuyWei > 0n &&
    (maxDevBuyWei === undefined || devBuyWei > maxDevBuyWei);

  // Anti-vampire shield: block names/tickers of every curated ancient (matches the
  // on-chain seed) plus a few blue-chips, so copycats can't vamp the originals.
  const blacklist = useMemo(() => {
    const s = new Set<string>([
      "doge", "pepe", "shib", "bonk", "wif", "trump", "eth", "weth", "usdc", "usdt", "usdg",
    ]);
    for (const t of ancientTokens) {
      if (t.symbol) s.add(t.symbol.trim().toLowerCase());
      if (t.name) s.add(t.name.trim().toLowerCase());
    }
    return s;
  }, [ancientTokens]);
  const nameBlocked = name.trim().length > 0 && blacklist.has(name.trim().toLowerCase());
  const symbolBlocked = symbol.trim().length > 0 && blacklist.has(symbol.trim().toLowerCase());
  const vampBlocked = nameBlocked || symbolBlocked;

  const formValid =
    name.trim().length > 0 &&
    symbol.trim().length > 0 &&
    image.trim().length > 0 &&
    !vampBlocked &&
    devBuyWei !== undefined &&
    !devBuyTooLarge;

  useEffect(() => {
    if (!tx.confirmed || !tx.receipt) return;
    let target = "/";
    let launchedToken: string | undefined;
    for (const log of tx.receipt.logs) {
      try {
        const event = decodeEventLog({
          abi: potatoCurvePadAbi,
          eventName: "TokenCreated",
          data: log.data,
          topics: log.topics,
        });
        launchedToken = event.args.token as string;
        // Carry the chain: without it the token page resolves against the default
        // chain and a localhost/Arc launch would land on "not found" (looking like
        // the redirect failed). Same param the Discover cards pass.
        target = `/token/${launchedToken}?chain=${chainId}`;
        break;
      } catch {
        // not a TokenCreated log (e.g. a dev-buy's Buy log) — keep scanning
      }
    }
    // Save the description off-chain (gasless, creator-signed). Best-effort: the
    // token is fully launched regardless, so a declined signature or a failed
    // write just means no description, never a lost token. The redirect waits a
    // moment for the signature prompt but never blocks on it.
    const trimmedDesc = description.trim();
    if (launchedToken && trimmedDesc && userAddress) {
      const tokenAddr = launchedToken;
      void (async () => {
        try {
          const subject = tokenDescriptionHash({ token: tokenAddr, description: trimmedDesc });
          const { nonce, issuedAt, signature } = await signAction(
            userAddress,
            "token-description",
            subject,
            (message) => signMessageAsync({ message }),
          );
          await fetch("/api/token-meta", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              address: userAddress,
              token: tokenAddr,
              description: trimmedDesc,
              nonce,
              issuedAt,
              signature,
            }),
          });
        } catch {
          // creator declined the signature or the write failed — token is fine
        }
      })();
    }
    // Kick the Discover/profile feed so "My profile" / planter pages pick up the
    // new plant sooner (server cache may still lag one TTL).
    void queryClient.invalidateQueries({ queryKey: ["launch-activity"] });
    // Give the optional description-signature prompt room to appear before we
    // navigate; the save continues even after the redirect either way.
    const timer = setTimeout(() => router.push(target), trimmedDesc ? 2500 : 800);
    return () => clearTimeout(timer);
    // description/userAddress/signMessageAsync are read once at confirmation;
    // intentionally not deps so a later keystroke can't re-fire the save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tx.confirmed, tx.receipt, router, queryClient, chainId]);

  if (!canLaunch) {
    return <NotDeployed chainId={chainId} />;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!formValid || devBuyWei === undefined) return;
    // Stale-client guard. The pad address is baked into this bundle at build
    // time; a tab left open across a repoint keeps writing to the RETIRED pad
    // (that is exactly how DeepFryer/FROG/POND launched onto the old
    // bounded-range pad hours after the curve pad shipped). Ask the server for
    // its current pad right before submitting and refuse on mismatch. Fail
    // open on network error: this guards a known hazard, it must not brick
    // launches when the config endpoint itself hiccups.
    try {
      const res = await fetch("/api/config", { cache: "no-store" });
      const cfg = (await res.json()) as { curvePad?: string | null };
      if (cfg.curvePad && cfg.curvePad.toLowerCase() !== curvePad.toLowerCase()) {
        setStaleClient(true);
        return;
      }
    } catch {
      // config check unavailable — proceed, the wallet still simulates the tx
    }
    // Random CREATE2 salt: makes the token address unpredictable so a griefer
    // can't pre-initialize its Uniswap pool to brick the launch.
    const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
    const meta = {
      imageURI: image.trim(),
      // Normalize creator-typed links BEFORE they're baked immutably on-chain:
      // bare domains gain https://, handles become profile URLs, protocol typos
      // are repaired, junk becomes "". A coin with no (usable) site of its own
      // gets Potato Pad as its website, so explorers and aggregators reading
      // this launch metadata link somewhere real instead of rendering a blank.
      website: normalizeSocialUrl(website, "website") ?? SITE_URL,
      twitter: normalizeSocialUrl(twitter, "twitter") ?? "",
      telegram: normalizeSocialUrl(telegram, "telegram") ?? "",
    };
    const common = { address: curvePad, abi: potatoCurvePadAbi, value: devBuyWei } as const;
    const trimmedName = name.trim();
    const ticker = symbol.trim();

    // Both entry points launch identically — same locked LP, same treasury cut.
    // createRewardToken additionally splits the creator half with holders;
    // createPoorToken does that plus tiered buy caps (Give the Poor Mode).
    if (poorOn) {
      // "Give the Poor" now launches a FLAT cashback token: a holder-rewards launch
      // with the creator locked to 0, so all fees go to holders and everyone is equal.
      // This replaces the tiered poor token — its permanent 1% wallet cap is gone.
      // Cashback tokens inherit the windowed anti-snipe cap (2% for the launch window,
      // then unrestricted), with no tiers and no keeper.
      tx.writeContract({
        ...common,
        functionName: "createRewardToken",
        args: [trimmedName, ticker, meta, salt, 0],
      });
      return;
    }
    if (rewardsOn) {
      tx.writeContract({
        ...common,
        functionName: "createRewardToken",
        args: [trimmedName, ticker, meta, salt, creatorCutPct * 100],
      });
      return;
    }
    tx.writeContract({
      ...common,
      functionName: "createToken",
      args: [trimmedName, ticker, meta, salt],
    });
  }

  const previewSrc = localPreview ?? resolveImageUri(image);
  const submitLabel = tx.isPending
    ? "Confirm in wallet…"
    : tx.isConfirming
      ? "Planting…"
      : tx.confirmed
        ? "Planted"
        : vampBlocked
          ? "Deployment restricted"
          : "Plant token";

  return (
    <div className="w-full">
      <ConnectGate>
        <div className="mb-8">
          <h1 className="text-3xl font-extrabold tracking-tight text-[#E8E1DF] md:text-4xl">
            Plant Token
          </h1>
          <p className="mt-2 text-sm text-[#D3C5AC] md:text-base">
            Deploy a fixed-supply token straight into permanently locked liquidity.
          </p>
        </div>

        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
          {/* LEFT: the form, split into section cards */}
          <form id="plant-form" onSubmit={onSubmit} className="space-y-6 lg:col-span-8">
            {/* SECTION 1: Basic Info */}
            <section className="space-y-5 rounded-xl border border-[#373433]/60 bg-[#1D1B1A] p-6">
              <h3 className="text-lg font-bold text-[#E8E1DF]">Basic Info</h3>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="name" className={labelCls}>
                    Token name
                  </label>
                  <input
                    id="name"
                    className={`${inputCls} ${nameBlocked ? "border-rose-900/60 bg-rose-950/10 text-rose-300" : ""}`}
                    placeholder="Mashed Potato"
                    value={name}
                    maxLength={48}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="symbol" className={labelCls}>
                    Symbol / ticker
                  </label>
                  <input
                    id="symbol"
                    className={`${inputCls} font-mono ${symbolBlocked ? "border-rose-900/60 bg-rose-950/10 text-rose-300" : ""}`}
                    placeholder="MASH"
                    value={symbol}
                    maxLength={12}
                    onChange={(e) => setSymbol(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className={labelCls}>Logo art</label>
                <label className="flex cursor-pointer items-center gap-4 rounded-xl border border-dashed border-[#373433] bg-[#100E0D] p-4 transition-colors hover:border-[#EAB308]/50">
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#373433] bg-[#0C0A09]">
                    {previewSrc ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={previewSrc} alt="" className="h-full w-full object-cover" />
                    ) : uploading ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[#78716C]" />
                    ) : (
                      <ImageIcon className="h-5 w-5 text-[#4F4633]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <span className="block text-sm font-semibold text-[#E8E1DF]">
                      {uploading ? "Uploading…" : "Upload image"}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-snug text-[#78716C]">
                      PNG, JPG, GIF, WebP or SVG · up to 10 MB · animated GIFs play.
                    </span>
                  </div>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
                    className="hidden"
                    disabled={uploading}
                    onChange={handleUpload}
                  />
                </label>
                {uploadErr && <p className="text-xs text-rose-400">{uploadErr}</p>}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="description" className={labelCls}>
                    Description (optional)
                  </label>
                  <span className="font-mono text-[10px] text-[#78716C]">
                    {description.length}/{DESCRIPTION_MAX}
                  </span>
                </div>
                <textarea
                  id="description"
                  rows={3}
                  maxLength={DESCRIPTION_MAX}
                  className={`${inputCls} resize-none`}
                  placeholder="What's the coin about?"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
                <p className="text-[10px] leading-relaxed text-[#78716C]">
                  Shown on your coin&apos;s page. You&apos;ll sign a free message after launch to
                  save it (no gas).
                </p>
              </div>

              {/* Social links — collapsed by default to keep the form short. The
                  values persist in state whether open or closed. */}
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={() => setSocialsOpen((v) => !v)}
                  aria-expanded={socialsOpen}
                  className="flex w-full items-center justify-between rounded-lg border border-[#373433]/60 bg-[#100E0D] px-4 py-2.5 text-left transition-colors hover:border-[#4F4633]"
                >
                  <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-[#D3C5AC]">
                    Social links (optional)
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 text-[#78716C] transition-transform ${socialsOpen ? "rotate-180" : ""}`}
                  />
                </button>
                {socialsOpen && (
                  <div className="space-y-4">
                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="space-y-1.5">
                        <label htmlFor="twitter" className={labelCls}>
                          X / Twitter
                        </label>
                        <input
                          id="twitter"
                          className={inputCls}
                          placeholder="x.com/yourhandle"
                          value={twitter}
                          onChange={(e) => setTwitter(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="telegram" className={labelCls}>
                          Telegram
                        </label>
                        <input
                          id="telegram"
                          className={inputCls}
                          placeholder="t.me/yourgroup"
                          value={telegram}
                          onChange={(e) => setTelegram(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="website" className={labelCls}>
                        Website (optional)
                      </label>
                      <input
                        id="website"
                        className={inputCls}
                        placeholder="yourproject.xyz"
                        value={website}
                        onChange={(e) => setWebsite(e.target.value)}
                      />
                      <p className="text-[10px] leading-relaxed text-[#78716C]">
                        Leave blank and your coin links to {SITE_URL.replace(/^https?:\/\//, "")}.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* SECTION 2: Tokenomics */}
            <section className="space-y-5 rounded-xl border border-[#373433]/60 bg-[#1D1B1A] p-6">
              <h3 className="text-lg font-bold text-[#E8E1DF]">Tokenomics</h3>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="devbuy" className={labelCls}>
                    Initial dev buy (ETH)
                  </label>
                  <button
                    type="button"
                    disabled={maxDevBuyWei === undefined}
                    onClick={() => maxDevBuyWei !== undefined && setDevBuy(formatEth(maxDevBuyWei))}
                    className="font-mono text-[10px] text-[#78716C] transition-colors hover:text-[#F7BE1D] disabled:hover:text-[#78716C]"
                    title="Fill the max dev buy"
                  >
                    Max {maxDevBuyWei !== undefined ? formatEth(maxDevBuyWei) : "…"} ETH
                  </button>
                </div>
                <input
                  id="devbuy"
                  className={`${inputCls} font-mono tabular-nums`}
                  placeholder="0.00"
                  inputMode="decimal"
                  value={devBuy}
                  onChange={(e) => setDevBuy(e.target.value)}
                />
                {devBuy.trim() !== "" && devBuyWei === undefined && (
                  <p className="text-xs text-rose-400">Enter a valid ETH amount.</p>
                )}
                {devBuyTooLarge && (
                  <p className="text-xs text-rose-400">
                    {maxDevBuyWei !== undefined
                      ? `Capped at ${formatEth(maxDevBuyWei)} ETH (5% of supply) during the anti-snipe window.`
                      : "Loading the dev-buy cap…"}
                  </p>
                )}
                {poorOn && (
                  <p className="text-xs text-amber-400/90">
                    Give to the Poor: all fees go to holders and everyone shares equally —
                    no tiers, no wallet-status limits.
                  </p>
                )}
              </div>

              <div className="space-y-3 border-t border-[#373433]/60 pt-5">
                <div className="flex items-baseline justify-between">
                  <label className={labelCls}>Fee model</label>
                  <span className="text-[10px] text-[#78716C]">Standard unless you pick one</span>
                </div>

                <div className="space-y-2">
                  {/* Give to the Poor (dev-only): flat cashback — all fees to holders, creator locked at 0%, everyone equal (no tiers/9x). Launches a reward token, not the poor token. */}
                  {poorSupported && SHOW_POOR_OPTION && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = !poorOn;
                        setPoorOn(next);
                        if (next) setRewardsOn(false);
                      }}
                      className={`flex w-full items-center gap-3 rounded-xl border p-4 text-left transition-colors ${
                        poorOn
                          ? "border-[#CCFF00] bg-[#CCFF00]/10"
                          : "border-[#373433] bg-[#100E0D] hover:border-[#4F4633]"
                      }`}
                    >
                      <HandHeart className={`h-5 w-5 shrink-0 ${poorOn ? "text-[#CCFF00]" : "text-[#78716C]"}`} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-bold text-[#E8E1DF]">Give to the Poor</span>
                        <span className="block text-[10px] leading-tight text-[#78716C]">
                          All fees go to holders — flat cashback, everyone equal.
                        </span>
                      </span>
                      <span
                        aria-hidden
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                          poorOn ? "bg-[#CCFF00]" : "bg-[#373433]"
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-[#0C0A09] transition-transform ${
                            poorOn ? "translate-x-4" : "translate-x-0.5"
                          }`}
                        />
                      </span>
                    </button>
                  )}

                  {/* Holder rewards: holders earn the fees; the creator can keep a cut (default 0). */}
                  <button
                    type="button"
                    onClick={() => {
                      const next = !(rewardsOn && !poorOn);
                      setRewardsOn(next);
                      if (next) setPoorOn(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-xl border p-4 text-left transition-colors ${
                      rewardsOn && !poorOn
                        ? "border-[#EAB308] bg-[#EAB308]/10"
                        : "border-[#373433] bg-[#100E0D] hover:border-[#4F4633]"
                    }`}
                  >
                    <Coins className={`h-5 w-5 shrink-0 ${rewardsOn && !poorOn ? "text-[#EAB308]" : "text-[#78716C]"}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold text-[#E8E1DF]">Holder rewards</span>
                      <span className="block text-[10px] leading-tight text-[#78716C]">
                        Holders earn the fees, in ETH. You can keep a cut.
                      </span>
                    </span>
                    <span
                      aria-hidden
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        rewardsOn && !poorOn ? "bg-[#EAB308]" : "bg-[#373433]"
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-[#0C0A09] transition-transform ${
                          rewardsOn && !poorOn ? "translate-x-4" : "translate-x-0.5"
                        }`}
                      />
                    </span>
                  </button>
                </div>

                {/* Give to the Poor: fixed, all fees to holders. */}
                {poorOn && (
                  <div className="rounded-xl border border-[#373433]/60 bg-[#100E0D] p-4">
                    <div className="flex items-center justify-between">
                      <span className={labelCls}>Fee split</span>
                      <span className="font-mono text-xs font-semibold tabular-nums text-emerald-400">
                        100% to holders
                      </span>
                    </div>
                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-emerald-500" />
                  </div>
                )}

                {/* Holder rewards: the creator sets their cut (default 0, all to holders). */}
                {rewardsOn && !poorOn && (
                  <div className="space-y-3 rounded-xl border border-[#373433]/60 bg-[#100E0D] p-4">
                    <div className="flex items-baseline justify-between">
                      <label htmlFor="creatorcut" className={labelCls}>Your cut</label>
                      <span className="font-mono text-xs tabular-nums text-[#D3C5AC]">
                        You keep {creatorCutPct * 2}%
                      </span>
                    </div>
                    <input
                      id="creatorcut"
                      type="range"
                      min={0}
                      max={MAX_CREATOR_CUT_PCT * 2}
                      step={10}
                      value={creatorCutPct * 2}
                      onChange={(e) => setCreatorCutPct(Number(e.target.value) / 2)}
                      className="w-full accent-[#EAB308]"
                    />
                    <div className="flex h-1.5 overflow-hidden rounded-full bg-[#221F1E]">
                      <div className="bg-[#EAB308]" style={{ width: `${creatorCutPct * 2}%` }} />
                      <div className="bg-emerald-500" style={{ width: `${100 - creatorCutPct * 2}%` }} />
                    </div>
                    <dl className="grid grid-cols-2 gap-2 text-center">
                      {[
                        ["You", `${creatorCutPct * 2}%`, "bg-[#EAB308]"],
                        ["Holders", `${100 - creatorCutPct * 2}%`, "bg-emerald-500"],
                      ].map(([label, pct, dot]) => (
                        <div key={label}>
                          <dt className="flex items-center justify-center gap-1 text-[9px] uppercase tracking-wider text-[#78716C]">
                            <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
                            {label}
                          </dt>
                          <dd className="mt-0.5 font-mono text-xs tabular-nums text-[#E8E1DF]">{pct}</dd>
                        </div>
                      ))}
                    </dl>
                    <p className="text-[10px] leading-relaxed text-[#78716C]">
                      Fixed at launch. Holders earn pro-rata as trades happen and keep it even if they
                      sell before harvesting.
                    </p>
                  </div>
                )}
              </div>
            </section>
          </form>

          {/* RIGHT: preview + submit, shield, stale-client, tx status */}
          <div className="space-y-6 lg:col-span-4 lg:sticky lg:top-24">
            {/* (a) Your Token preview + submit */}
            <div className="space-y-5 rounded-xl border border-white/[0.08] bg-[#1C1917] p-6">
              <h3 className="text-[11px] font-medium uppercase tracking-wider text-[#D3C5AC] font-mono">
                Your Token
              </h3>

              <div className="flex items-center gap-4">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#373433] bg-[#100E0D]">
                  {previewSrc ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={previewSrc} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <ImageIcon className="h-5 w-5 text-[#4F4633]" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-base font-bold text-[#E8E1DF]">
                    {name || "Your Token"}
                  </div>
                  <div className="truncate font-mono text-sm font-bold text-[#EAB308]">
                    {symbol || "TICKER"}
                  </div>
                </div>
              </div>

              <dl className="space-y-2.5 border-t border-white/[0.06] pt-4 text-xs">
                <div className="flex items-center justify-between">
                  <dt className="text-[#D3C5AC]">Fee model</dt>
                  <dd className="font-medium text-[#E8E1DF]">
                    {poorOn ? "Give to the Poor" : rewardsOn ? "Holder rewards" : "Standard"}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-[#D3C5AC]">Liquidity</dt>
                  <dd className="flex items-center gap-1 font-medium text-[#E8E1DF]">
                    <Lock className="h-3.5 w-3.5 text-[#EAB308]" />
                    Locked
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-[#D3C5AC]">Dev buy</dt>
                  <dd className="font-mono font-medium text-[#E8E1DF]">
                    {devBuy.trim() || "0"} ETH
                  </dd>
                </div>
              </dl>

              <button
                type="submit"
                form="plant-form"
                disabled={!formValid || tx.busy || tx.confirmed || staleClient}
                className={`w-full rounded-xl py-3.5 text-sm font-bold transition-all ${
                  formValid && !tx.busy && !tx.confirmed && !staleClient
                    ? "bg-[#EAB308] text-[#0C0A09] hover:bg-[#F7BE1D]"
                    : "cursor-not-allowed border border-[#373433] bg-[#221F1E] text-[#78716C]"
                }`}
              >
                {submitLabel}
              </button>
            </div>

            {/* (b) Anti-vampire shield — only surfaces when a name/symbol is blocked */}
            {vampBlocked && (
              <div className="space-y-1.5 rounded-xl border border-rose-900/40 bg-rose-950/10 p-4">
                <h4 className="font-mono text-xs font-bold uppercase tracking-wider text-rose-400">
                  Anti-vampire shield · blocked
                </h4>
                <p className="text-[11px] leading-relaxed text-rose-300/80">
                  {nameBlocked ? "Name" : "Symbol"}{" "}
                  <span className="font-mono font-bold text-white">
                    {(nameBlocked ? name : symbol).trim()}
                  </span>{" "}
                  matches a protected ancient runner. Duplicate launches are rejected on-chain — pick
                  an original.
                </p>
              </div>
            )}

            {/* (c) Stale-client warning */}
            {staleClient && (
              <div className="space-y-2 rounded-xl border border-amber-900/50 bg-amber-950/20 p-4">
                <h4 className="font-mono text-xs font-bold uppercase tracking-wider text-amber-400">
                  New version available
                </h4>
                <p className="text-[11px] leading-relaxed text-[#D3C5AC]">
                  The launchpad contract was upgraded since this page loaded. Launching from this
                  tab would plant your token on the retired contract. Reload to launch on the
                  current one — your form entries will be lost, so copy anything you need first.
                </p>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="w-full rounded-lg bg-amber-500 py-2 text-[11px] font-bold uppercase tracking-widest text-[#0C0A09] hover:bg-amber-400"
                >
                  Reload page
                </button>
              </div>
            )}

            {/* (d) Tx status */}
            <TxStatus tx={tx} chainId={chainId} successLabel="Token planted, taking you to its page…" />
          </div>
        </div>
      </ConnectGate>
    </div>
  );
}
