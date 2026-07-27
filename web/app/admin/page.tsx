"use client";

import { Check, Loader2, Lock, Plus, Shield, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useAccount } from "wagmi";
import { isAdmin, TOKEN_DESCRIPTION_OVERRIDES } from "@/lib/config";
import { useNarratives, useNarrativeAdmin } from "@/lib/admin/useNarratives";

// Warm-gold styling to match the rest of the app.
const input =
  "w-full rounded-lg border border-white/[0.08] bg-[#0C0A09] px-3 py-2.5 text-sm text-[#E8E1DF] placeholder-[#78716C] outline-none focus:border-[#EAB308]/60";
const inputMono = `${input} font-mono text-xs`;

function short(addr: string): string {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

/** The gate lives here too: an unconnected wallet or any non-admin never sees the
 *  editor below, only this notice. The server enforces the same gate (403). */
export default function AdminPage() {
  const { address } = useAccount();

  if (!isAdmin(address)) {
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center px-4 text-center">
        <div className="rounded-2xl border border-white/[0.08] bg-[#1C1917] px-8 py-10">
          <Lock className="mx-auto mb-3 h-8 w-8 text-[#78716C]" />
          <h1 className="text-lg font-bold text-[#E8E1DF]">Not authorized</h1>
          <p className="mt-1 max-w-xs text-xs text-[#A8A29E]">
            This page is restricted to the treasury wallet. Connect the admin wallet to manage token
            narratives.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8 px-4 py-8">
      <header className="border-b border-white/[0.08] pb-4">
        <div className="flex items-center gap-2">
          <Shield className="h-5 w-5 text-[#EAB308]" />
          <h1 className="text-2xl font-bold tracking-tight text-[#E8E1DF]">Token Narratives</h1>
        </div>
        <p className="mt-1 text-xs text-[#A8A29E]">
          Add or edit the one-line narrative shown on the Trending Now cards. Every action is signed with
          the admin wallet (gasless, no transaction).
        </p>
        <p className="mt-2 font-mono text-[10px] uppercase tracking-widest text-[#78716C]">
          Signed in as {short(address!)}
        </p>
      </header>

      <AddNarrative />
      <SeedRows />
      <ExistingNarratives />
    </div>
  );
}

/** New narrative form: token address + text, signs "set-narrative" and POSTs. */
function AddNarrative() {
  const { save } = useNarrativeAdmin();
  const [token, setToken] = useState("");
  const [narrative, setNarrative] = useState("");
  const [ok, setOk] = useState(false);

  const submit = () => {
    setOk(false);
    save.mutate(
      { token, narrative },
      {
        onSuccess: () => {
          setOk(true);
          setToken("");
          setNarrative("");
        },
      },
    );
  };

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#1C1917] p-5">
      <h2 className="mb-4 font-mono text-[11px] font-bold uppercase tracking-widest text-[#EAB308]">
        Add a narrative
      </h2>
      <div className="space-y-3">
        <input
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="0x token address"
          className={inputMono}
        />
        <input
          value={narrative}
          onChange={(e) => setNarrative(e.target.value)}
          placeholder="one-line narrative"
          className={input}
        />
        <button
          type="button"
          onClick={submit}
          disabled={save.isPending || !token.trim() || !narrative.trim()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#EAB308] px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-widest text-[#0C0A09] transition-colors hover:bg-[#F7BE1D] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {save.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          Save
        </button>
        {ok && <p className="font-mono text-[10px] tracking-wide text-[#84CC16]">Saved.</p>}
        {save.error && (
          <p className="font-mono text-[10px] tracking-wide text-rose-400">{(save.error as Error).message}</p>
        )}
      </div>
    </section>
  );
}

/** Quick-add rows for the hardcoded TOKEN_DESCRIPTION_OVERRIDES seeds, prefilled so
 *  the admin can persist each into the DB in one click. Hides tokens already saved. */
function SeedRows() {
  const { narratives } = useNarratives();
  const { save } = useNarrativeAdmin();
  const seeds = useMemo(
    () => Object.entries(TOKEN_DESCRIPTION_OVERRIDES).filter(([token]) => !narratives[token.toLowerCase()]),
    [narratives],
  );

  if (seeds.length === 0) return null;

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#1C1917] p-5">
      <h2 className="mb-1 font-mono text-[11px] font-bold uppercase tracking-widest text-[#EAB308]">
        Seed from curated fallbacks
      </h2>
      <p className="mb-4 text-[11px] text-[#78716C]">
        These narratives ship hardcoded. Persist them to the database so they are managed here going forward.
      </p>
      <div className="space-y-2">
        {seeds.map(([token, text]) => (
          <div key={token} className="flex items-center gap-2 rounded-lg border border-white/[0.06] bg-[#0C0A09] p-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate font-mono text-[10px] text-[#78716C]">{short(token)}</p>
              <p className="truncate text-xs text-[#E8E1DF]">{text}</p>
            </div>
            <button
              type="button"
              onClick={() => save.mutate({ token, narrative: text })}
              disabled={save.isPending}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#EAB308]/30 bg-[#EAB308]/10 px-2.5 py-1.5 font-mono text-[10px] font-bold uppercase tracking-widest text-[#EAB308] transition-colors hover:bg-[#EAB308]/20 disabled:opacity-50"
            >
              <Plus className="h-3 w-3" /> Save to DB
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Every persisted narrative, each with an inline edit + a delete. */
function ExistingNarratives() {
  const { narratives, isLoading } = useNarratives();
  const entries = Object.entries(narratives).sort(([a], [b]) => a.localeCompare(b));

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#1C1917] p-5">
      <h2 className="mb-4 font-mono text-[11px] font-bold uppercase tracking-widest text-[#EAB308]">
        Saved narratives
      </h2>
      {isLoading ? (
        <div className="h-16 animate-pulse rounded-lg border border-white/[0.06] bg-[#0C0A09]" />
      ) : entries.length === 0 ? (
        <p className="rounded-lg border border-white/[0.06] bg-[#0C0A09] px-4 py-8 text-center text-xs text-[#78716C]">
          No narratives saved yet.
        </p>
      ) : (
        <div className="space-y-2">
          {entries.map(([token, text]) => (
            <NarrativeRow key={token} token={token} initial={text} />
          ))}
        </div>
      )}
    </section>
  );
}

function NarrativeRow({ token, initial }: { token: string; initial: string }) {
  const { save, remove } = useNarrativeAdmin();
  const [text, setText] = useState(initial);
  const dirty = text.trim() !== initial.trim();

  return (
    <div className="rounded-lg border border-white/[0.06] bg-[#0C0A09] p-2.5">
      <p className="mb-1.5 truncate font-mono text-[10px] text-[#78716C]">{short(token)}</p>
      <div className="flex items-center gap-2">
        <input value={text} onChange={(e) => setText(e.target.value)} className={`${input} py-1.5`} />
        <button
          type="button"
          onClick={() => save.mutate({ token, narrative: text })}
          disabled={save.isPending || !dirty || !text.trim()}
          title="Save changes"
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#EAB308]/30 bg-[#EAB308]/10 px-2.5 py-2 font-mono text-[10px] font-bold uppercase tracking-widest text-[#EAB308] transition-colors hover:bg-[#EAB308]/20 disabled:opacity-40"
        >
          <Check className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => remove.mutate({ token })}
          disabled={remove.isPending}
          title="Delete narrative"
          className="inline-flex shrink-0 items-center rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-rose-400 transition-colors hover:bg-rose-500/20 disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
      {(save.error || remove.error) && (
        <p className="mt-1.5 font-mono text-[10px] tracking-wide text-rose-400">
          {((save.error || remove.error) as Error).message}
        </p>
      )}
    </div>
  );
}
