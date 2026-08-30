"use client";

import {useId, useRef, useState} from "react";
import {formatUsd} from "@/lib/arc";

/* ------------------------------------------------------------------ *
 * PLACEHOLDER DATA. No contracts are wired yet. Field shapes match what
 * a real read would hand back, so swapping each one for a wagmi hook is
 * a one-line change rather than a refactor.
 * ------------------------------------------------------------------ */
const PLACEHOLDER = {
  /// From useAccount(). null while the wallet is disconnected.
  connectedWallet: "0x8F3cA1b9De4477E0Ba2c9d1E7bC0a4F2D6531aB7" as `0x${string}` | null,
  /// Skimmed by the protocol before the creator's split is applied.
  protocolFeeBps: 100,
  /// USDC at 6dp, the scale lib/arc.ts formats. Arc's gas token is USDC.
  launchFeeUsdc6: 5_000_000n,
};

/// Taxes on The Ark are permanent. There is no expiry, so this is a constant
/// the write path passes through, never a control on this screen.
const TAX_DURATION_SECONDS = 0;

const MAX_TAX = 10;
/// Every launch carries a tax. The contract only requires buy + sell > 0, so
/// this floor is a product decision rather than a constraint: a token with a 0%
/// leg is a plain token wearing the tax launch mode, and the mode should not
/// offer that shape. Both legs therefore start AT the floor, so the default is
/// the gentlest real configuration rather than the loudest one.
const MIN_TAX = 1;

type Alloc = {creator: number; buyback: number; dividends: number};

type FormState = {
  name: string;
  ticker: string;
  website: string;
  x: string;
  buyTax: number;
  sellTax: number;
  alloc: Alloc;
  creatorWallet: string;
  minShareBalance: string;
};

/// Fresh copy every call so Reset can never hand back a mutated object.
function initialState(): FormState {
  return {
    name: "",
    ticker: "",
    website: "",
    x: "",
    // Both start at the floor: the smallest configuration that is still a tax
    // token. A creator who wants more moves the slider deliberately, which is
    // the right way round for a number that can never be raised after launch.
    buyTax: MIN_TAX,
    sellTax: MIN_TAX,
    alloc: {creator: 50, buyback: 25, dividends: 25},
    // Prefilled from the connected wallet. Without this the page would load with
    // submit already disabled and no visible cause, since creator allocation > 0.
    creatorWallet: PLACEHOLDER.connectedWallet ?? "",
    minShareBalance: "1000",
  };
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/// A bare domain is what people actually type, so assume https rather than
/// rejecting it. Returns "" for empty input; both fields are optional.
const normaliseUrl = (raw: string): string => {
  const v = raw.trim();
  if (v === "") return "";
  return /^https?:\/\//i.test(v) ? v : `https://${v}`;
};

/// Reduces @name, name, x.com/name and twitter.com/name to the bare handle, so
/// whatever the creator pastes indexes the same way.
const normaliseHandle = (raw: string): string => {
  const v = raw.trim().replace(/^@/, "");
  if (v === "") return "";
  const m = v.match(/^(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/@?([A-Za-z0-9_]{1,15})/i);
  return m ? m[1] : v;
};
const round = (n: number, dp: number) => Number(n.toFixed(dp));

/* ------------------------------------------------------------------ */

export default function CreatePage() {
  const [form, setForm] = useState<FormState>(initialState);
  const [image, setImage] = useState<{name: string; url: string} | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({...f, [key]: value}));

  const setAlloc = (key: keyof Alloc, value: number) =>
    setForm((f) => ({...f, alloc: {...f.alloc, [key]: value}}));

  /// Object URLs are revoked here rather than in an effect cleanup: React
  /// StrictMode runs mount cleanups immediately in dev, which would revoke a
  /// live preview the instant it appeared.
  const applyFile = (file: File | null) => {
    setImage((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return file ? {name: file.name, url: URL.createObjectURL(file)} : null;
    });
  };

  const reset = () => {
    setForm(initialState());
    applyFile(null);
    setShowAdvanced(false);
    if (fileInput.current) fileInput.current.value = "";
  };

  const allocTotal = form.alloc.creator + form.alloc.buyback + form.alloc.dividends;
  const allocError = allocTotal !== 100;
  const taxError = form.buyTax + form.sellTax <= 0; // the SUM, not each side
  const walletRequired = form.alloc.creator > 0;
  const walletMissing = walletRequired && form.creatorWallet.trim() === "";
  const walletMalformed =
    form.creatorWallet.trim() !== "" && !/^0x[0-9a-fA-F]{40}$/.test(form.creatorWallet.trim());
  const basicsMissing = form.name.trim() === "" || form.ticker.trim() === "";

  const blocked =
    allocError || taxError || walletMissing || walletMalformed || basicsMissing;

  /// Name and ticker have no inline error of their own, so on a fresh page the
  /// generic line would point at errors that are not on screen yet. Naming the
  /// blocker keeps the disabled button from being a dead end.
  const blockReason = basicsMissing
    ? "Name and ticker are required."
    : blocked
      ? "Resolve the errors above to launch."
      : null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (blocked) return;
    const payload = {
      name: form.name.trim(),
      ticker: form.ticker.trim(),
      // Socials ride along in the launch event for indexers rather than being
      // stored on the token, which is how potato.fm's TokenMeta already works.
      // Normalised once here so an indexer never has to guess what "@name" vs
      // "x.com/name" meant.
      website: normaliseUrl(form.website),
      x: normaliseHandle(form.x),
      // Basis points on chain; the UI talks in whole percent.
      buyTaxBps: Math.round(form.buyTax * 100),
      sellTaxBps: Math.round(form.sellTax * 100),
      taxDurationSeconds: TAX_DURATION_SECONDS,
      allocationBps: {
        creator: form.alloc.creator * 100,
        buyback: form.alloc.buyback * 100,
        dividends: form.alloc.dividends * 100,
      },
      creatorFundsWallet: form.creatorWallet.trim(),
      minShareBalance: form.minShareBalance.trim(),
    };
    // Contracts are not wired yet. The write call replaces this line.
    console.info("[create] submit", payload);
  };

  return (
    <main className="mx-auto max-w-[720px] px-4 sm:px-10 pb-24 pt-14">
      <header className="mb-10">
        <p className="mb-3 text-[10px] uppercase tracking-[0.09em] text-gold-lo">Board the ark</p>
        <h1 className="font-display text-[40px] leading-[1.05] text-bone">Launch a token</h1>
        <p className="mt-3 text-[15px] text-muted">Every idea gets a seat.</p>
        {/* The LP fee split, stated where a creator decides whether to launch
            rather than left in the docs. It is a Portal IMMUTABLE, so it is the
            same for every token on this pad and cannot be changed under anyone:
            lockerTreasuryBps = 1000, read back off the deployed Portal at
            0x31198FF00ADE358Ce533e8eA728e25E4810d5756. */}
        <p className="mt-4 inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[6px] border border-line bg-nav px-3 py-2 text-[13px] text-muted">
          <span className="text-gold">10%</span> to treasury
          <span className="text-muted/40">/</span>
          <span className="text-gold">90%</span> to creators
          <span className="text-[11px] text-muted/60">on locked LP fees, fixed at launch</span>
        </p>
      </header>

      <form onSubmit={handleSubmit} className="space-y-6" noValidate>
        {/* 1 ---------------------------------------------------------- */}
        <Section step="One" title="Token basics">
          <div className="grid gap-5 sm:grid-cols-[1fr_180px]">
            <Field label="Name">
              <input
                type="text"
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                placeholder="Grumpy Cat"
                maxLength={32}
                className={inputClass}
              />
            </Field>
            <Field label="Ticker">
              <input
                type="text"
                value={form.ticker}
                // Uppercased and whitespace-stripped at the source. Tickers are
                // shouted everywhere the site renders them, and a ticker
                // containing a space is not a ticker.
                onChange={(e) => set("ticker", e.target.value.toUpperCase().replace(/\s/g, ""))}
                placeholder="GRUMPY"
                maxLength={10}
                className={`${inputClass} font-display text-[17px] tracking-[0.04em]`}
              />
            </Field>
          </div>

          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <Field label="Website (optional)">
              <input
                type="text"
                inputMode="url"
                value={form.website}
                onChange={(e) => set("website", e.target.value.trim())}
                placeholder="grumpycat.fun"
                maxLength={100}
                className={inputClass}
              />
            </Field>
            <Field label="X (optional)">
              <input
                type="text"
                value={form.x}
                // Accepts @handle, a bare handle, or a full URL; normalising is
                // left to submit so the field never fights the person typing.
                onChange={(e) => set("x", e.target.value.trim())}
                placeholder="@grumpycat"
                maxLength={100}
                className={inputClass}
              />
            </Field>
          </div>

          <Field label="Token image" className="mt-5">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                applyFile(e.dataTransfer.files[0] ?? null);
              }}
              // Wraps rather than crushing the filename to a few pixels once the
              // 64px thumb and both buttons have taken their width on a phone.
              className={`flex flex-wrap items-center gap-4 rounded-[6px] border border-dashed p-4 transition-colors ${
                dragging ? "border-gold bg-page" : "border-line bg-page"
              }`}
            >
              {image ? (
                // eslint-disable-next-line @next/next/no-img-element -- blob: preview of a
                // local file, never a remote asset, so next/image has nothing to optimise.
                <img
                  src={image.url}
                  alt=""
                  className="h-16 w-16 shrink-0 rounded-[4px] object-cover"
                />
              ) : (
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[4px] border border-line bg-card text-[20px] text-gold-lo">
                  &#9633;
                </div>
              )}

              {/* A real min-width, not min-w-0: shrinking to nothing would let the
                  row stay on one line and truncate the filename to a few pixels
                  instead of wrapping the buttons underneath it. */}
              <div className="min-w-[150px] flex-1">
                <p className="truncate text-[14px] text-bone">
                  {image ? image.name : "Drop an image, or choose a file"}
                </p>
                <p className="mt-0.5 text-[12px] text-muted">
                  PNG, JPG or WebP, square, at least 400px.
                </p>
              </div>

              <div className="flex shrink-0 gap-3">
                <button type="button" onClick={() => fileInput.current?.click()} className={ghostBtn}>
                  {image ? "Replace" : "Choose"}
                </button>
                {image && (
                  <button
                    type="button"
                    onClick={() => {
                      applyFile(null);
                      if (fileInput.current) fileInput.current.value = "";
                    }}
                    className={ghostBtn}
                  >
                    Remove
                  </button>
                )}
              </div>

              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => applyFile(e.target.files?.[0] ?? null)}
              />
            </div>
          </Field>
        </Section>

        {/* 2 ---------------------------------------------------------- */}
        <Section step="Two" title="Tax">
          {/* Rates and allocation are one decision, not two: the split is
              meaningless until there is a rate, and a rate with nowhere to go is
              not a configuration. They were two cards and read as two unrelated
              steps. Order is rates then allocation, which is the order the
              creator actually decides in. */}
          <h3 className="mb-4 text-[11px] uppercase tracking-[0.09em] text-gold-lo">Rates</h3>
          <div className="space-y-6">
            <SliderField
              label="Buy tax"
              value={form.buyTax}
              onChange={(v) => set("buyTax", v)}
              min={MIN_TAX}
              max={MAX_TAX}
              step={0.1}
              decimals={1}
            />
            <SliderField
              label="Sell tax"
              value={form.sellTax}
              onChange={(v) => set("sellTax", v)}
              min={MIN_TAX}
              max={MAX_TAX}
              step={0.1}
              decimals={1}
              hint="Best effort. Some routes leave nothing to charge against."
            />
          </div>
          {taxError && <ErrorLine>Set a buy or sell tax above 0%.</ErrorLine>}

          <hr className="my-7 border-0 border-t border-gold-lo/20" />

          <h3 className="mb-2 text-[11px] uppercase tracking-[0.09em] text-gold-lo">Allocation</h3>
          <p className="mb-6 text-[12px] leading-relaxed text-muted">
            A {PLACEHOLDER.protocolFeeBps / 100}% protocol fee is taken first. These shares divide
            what remains.
          </p>

          <div className="flex flex-col-reverse gap-8 sm:flex-row sm:items-center">
            <div className="flex-1 space-y-6">
              <SliderField
                label="Creator Funds Wallet"
                swatch="bg-gold"
                value={form.alloc.creator}
                onChange={(v) => setAlloc("creator", v)}
                max={100}
                step={1}
                decimals={0}
              />
              <SliderField
                label="Buyback and Burn"
                swatch="bg-bone"
                value={form.alloc.buyback}
                onChange={(v) => setAlloc("buyback", v)}
                max={100}
                step={1}
                decimals={0}
              />
              <SliderField
                label="Dividends"
                swatch="bg-gold-hi"
                value={form.alloc.dividends}
                onChange={(v) => setAlloc("dividends", v)}
                max={100}
                step={1}
                decimals={0}
              />
            </div>

            <div className="shrink-0 self-center">
              <AllocationDonut alloc={form.alloc} total={allocTotal} />
            </div>
          </div>

          {allocError && <ErrorLine>Total allocation must be 100%</ErrorLine>}
        </Section>

        {/* 3 ---------------------------------------------------------- */}
        <Section step="Three" title="Creator funds wallet">
          <Field label="Address">
            <input
              type="text"
              value={form.creatorWallet}
              onChange={(e) => set("creatorWallet", e.target.value)}
              placeholder="Prefilled from your connected wallet"
              spellCheck={false}
              autoComplete="off"
              className={inputClass}
            />
          </Field>
          {walletMissing && <ErrorLine>Add an address to receive the creator share.</ErrorLine>}
          {walletMalformed && <ErrorLine>That is not a valid 0x address.</ErrorLine>}
          {!walletRequired && (
            <p className="mt-2 text-[12px] text-muted">
              Not required while the creator share is 0%.
            </p>
          )}
        </Section>

        {/* 5 ---------------------------------------------------------- */}
        <section className="rounded-card border border-line bg-card">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            aria-expanded={showAdvanced}
            className="flex w-full items-center gap-3 px-6 py-4 text-left"
          >
            <span className="font-display text-[17px] text-bone">Advanced</span>
            <span className="ml-auto text-[12px] text-muted">{showAdvanced ? "Hide" : "Show"}</span>
          </button>

          {showAdvanced && (
            <div className="border-t border-line px-6 py-6">
              <Field label="Minimum share balance">
                <input
                  type="text"
                  inputMode="numeric"
                  value={form.minShareBalance}
                  onChange={(e) => set("minShareBalance", e.target.value.replace(/[^\d]/g, ""))}
                  className={`${inputClass} sm:max-w-[220px]`}
                />
              </Field>
              <p className="mt-2 text-[12px] leading-relaxed text-muted">
                Wallets holding less than this are skipped when dividends are paid. A dust filter:
                without one, distribution gas is spent on balances too small to pay out.
              </p>
            </div>
          )}
        </section>

        {/* submit ----------------------------------------------------- */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-2">
          <button
            type="submit"
            disabled={blocked}
            className="rounded-[6px] bg-gold px-7 py-3 text-[15px] font-medium text-gold-on transition-colors hover:bg-gold-hi disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-gold"
          >
            Launch token
          </button>

          <button
            type="button"
            onClick={reset}
            className="text-[13px] text-muted underline-offset-4 transition-colors hover:text-bone hover:underline"
          >
            Reset
          </button>

          <span className="ml-auto text-[12px] text-muted">
            {blockReason ?? `Launch cost ${formatUsd(PLACEHOLDER.launchFeeUsdc6)}`}
          </span>
        </div>
      </form>
    </main>
  );
}

/* ------------------------------------------------------------------ *
 * Pieces
 * ------------------------------------------------------------------ */

const inputClass =
  "w-full rounded-[6px] border border-line bg-page px-3 py-2.5 text-[15px] text-bone " +
  "placeholder:text-muted/50 focus:border-gold focus:outline-none transition-colors";

const ghostBtn =
  "rounded-[5px] border border-line bg-card px-3 py-1.5 text-[12px] text-bone " +
  "transition-colors hover:border-gold hover:text-gold";

function Section({step, title, children}: {step: string; title: string; children: React.ReactNode}) {
  return (
    <section className="rounded-card border border-line bg-card px-6 py-6">
      <div className="mb-5 flex items-baseline gap-3">
        <h2 className="font-display text-[21px] leading-none text-bone">{title}</h2>
        <span className="ml-auto text-[10px] uppercase tracking-[0.09em] text-gold-lo">{step}</span>
      </div>
      {children}
    </section>
  );
}

function Field({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-2 block text-[12px] text-muted">{label}</span>
      {children}
    </label>
  );
}

function ErrorLine({children}: {children: React.ReactNode}) {
  return (
    <p role="alert" className="mt-4 text-[13px] text-loss">
      {children}
    </p>
  );
}

/* ------------------------------------------------------------------ */

type SliderFieldProps = {
  label: string;
  value: number;
  onChange: (n: number) => void;
  /// Floor. Defaults to 0 so the allocation sliders are unaffected; the tax
  /// sliders pass MIN_TAX.
  min?: number;
  max: number;
  step: number;
  decimals: number;
  hint?: string;
  swatch?: string;
};

function SliderField({label, value, onChange, min = 0, max, step, decimals, hint, swatch}: SliderFieldProps) {
  const id = useId();
  /// Non-null only while the user is typing. Without a raw draft the field
  /// reformats on every keystroke and "0." collapses to "0", making a value
  /// like 0.5 impossible to type.
  ///
  /// `pushed` records the value this draft last sent upward. The draft is only
  /// honoured while the prop still equals it, so any change that did NOT come
  /// from this field wins: Reset while the box is focused would otherwise leave
  /// a stale "7" in the input with the thumb parked at 10.
  const [draft, setDraft] = useState<{raw: string; pushed: number} | null>(null);

  const commit = (raw: string) => {
    const n = Number(raw);
    if (raw.trim() !== "" && Number.isFinite(n)) {
      const next = round(clamp(n, min, max), decimals);
      setDraft({raw, pushed: next});
      onChange(next);
    } else {
      // Unparseable so far ("", "0.", "-"). Keep the text, pin it to the value
      // already on screen so an outside change still overrides it.
      setDraft({raw, pushed: value});
    }
  };

  const shown = draft && draft.pushed === value ? draft.raw : value.toFixed(decimals);
  // Fill measured from the floor, not from zero, or a slider sitting at its
  // minimum shows a stub of gold that reads as "nearly nothing" when it is
  // actually the lowest legal value.
  const pct = ((value - min) / (max - min)) * 100;

  return (
    <div>
      <div className="mb-2 flex items-center gap-2.5">
        {swatch && <span className={`h-2.5 w-2.5 shrink-0 rounded-[2px] ${swatch}`} aria-hidden />}
        <label htmlFor={id} className="text-[13px] text-bone">
          {label}
        </label>

        <div className="relative ml-auto w-[86px]">
          <input
            type="text"
            inputMode="decimal"
            value={shown}
            onChange={(e) => commit(e.target.value)}
            onBlur={() => setDraft(null)}
            aria-label={`${label} percent`}
            className="w-full rounded-[5px] border border-line bg-page py-1.5 pl-3 pr-7 text-right text-[14px] tabular-nums text-bone focus:border-gold focus:outline-none transition-colors"
          />
          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[13px] text-muted">
            %
          </span>
        </div>
      </div>

      <div className="relative flex h-5 items-center rounded-[3px] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-gold">
        {/* The brand's gold bar is the slider track, so the control matches the
            BOARDING bar it sits next to elsewhere on the site. */}
        <div className="ark-bar pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2" aria-hidden>
          <i style={{width: `${pct}%`}} />
        </div>
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          // A live draft would otherwise keep showing the typed number while the
          // thumb moves underneath it.
          onChange={(e) => {
            setDraft(null);
            onChange(Number(e.target.value));
          }}
          className="relative w-full cursor-pointer appearance-none bg-transparent focus:outline-none
            [&::-webkit-slider-runnable-track]:h-5 [&::-webkit-slider-runnable-track]:bg-transparent
            [&::-webkit-slider-thumb]:mt-[2.5px] [&::-webkit-slider-thumb]:h-[15px] [&::-webkit-slider-thumb]:w-[15px]
            [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full
            [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-card [&::-webkit-slider-thumb]:bg-gold
            [&::-moz-range-track]:h-5 [&::-moz-range-track]:border-none [&::-moz-range-track]:bg-transparent
            [&::-moz-range-thumb]:h-[15px] [&::-moz-range-thumb]:w-[15px] [&::-moz-range-thumb]:rounded-full
            [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-card [&::-moz-range-thumb]:bg-gold"
        />
      </div>

      {hint && <p className="mt-2 text-[12px] text-muted">{hint}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ */

/// Gold, ash and pale gold. All three clear 3:1 against the card, which matters
/// more than hue variety here: a segment that sinks into the background reads as
/// a gap, and the chart's whole job is showing that the parts close into a whole.
const SEGMENTS: {key: keyof Alloc; stroke: string}[] = [
  {key: "creator", stroke: "stroke-gold"},
  {key: "buyback", stroke: "stroke-bone"},
  {key: "dividends", stroke: "stroke-gold-hi"},
];

/// Arc gap in pathLength units. Gold and pale gold are the weak adjacent pair;
/// separating every arc reads as deliberate and matte rather than fixing it with
/// a hue that would leave the warm palette.
const GAP = 1.4;

function AllocationDonut({alloc, total}: {alloc: Alloc; total: number}) {
  // A ring cannot draw more than one turn, so an over-100 split is scaled to fit.
  // The true numbers stay visible in the centre readout and the error line.
  const scale = total > 100 ? 100 / total : 1;

  let cursor = 0;
  const arcs = SEGMENTS.map((seg) => {
    const drawn = alloc[seg.key] * scale;
    const start = cursor;
    cursor += drawn;
    // Keep a sliver visible for tiny shares rather than letting the gap eat them.
    return {...seg, start, len: drawn > 0 ? Math.max(drawn - GAP, 0.6) : 0};
  });

  return (
    <div className="relative w-[172px]">
      <svg viewBox="0 0 120 120" className="w-full" role="img" aria-label={`Allocation total ${total}%`}>
        {/* The empty ring, so a total of 0 reads as unallocated, not as broken. */}
        <circle cx="60" cy="60" r="46" fill="none" strokeWidth="14" className="stroke-line" />
        <g transform="rotate(-90 60 60)">
          {arcs
            .filter((a) => a.len > 0)
            .map((a) => (
              <circle
                key={a.key}
                cx="60"
                cy="60"
                r="46"
                fill="none"
                strokeWidth="14"
                // Round caps overlap their neighbours and misreport proportions.
                strokeLinecap="butt"
                // pathLength normalises the circumference so dashes are percentages.
                pathLength={100}
                strokeDasharray={`${a.len} ${100 - a.len}`}
                strokeDashoffset={-a.start}
                className={a.stroke}
              />
            ))}
        </g>
      </svg>

      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <div
          className={`text-[26px] leading-none tabular-nums ${total === 100 ? "text-gold" : "text-loss"}`}
        >
          {total}%
        </div>
        <div className="mt-1.5 text-[10px] uppercase tracking-[0.09em] text-gold-lo">Allocated</div>
      </div>
    </div>
  );
}
