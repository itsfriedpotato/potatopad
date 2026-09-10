"use client";

/**
 * THE PANEL A PROFILE'S OWNER EDITS THEIR PAGE IN.
 *
 * 🔴 THE BUTTON IS A DISPLAY DECISION AND NOTHING MORE. It appears when the
 * connected wallet matches the profile address, which is a courtesy so that
 * strangers are not shown a control they cannot use. It is NOT the
 * authorisation: `app/api/profile/route.ts` verifies a signature against the
 * values it is about to write and compares the recovered address against the
 * row it is about to overwrite. Deleting this component would remove a
 * convenience, not a defence.
 *
 * WALLETS ARE HAND ROLLED HERE. `useWallet()` owns the connection (EIP-6963
 * discovery, one shared account, the picker when several extensions are
 * installed) and `walletClient(chosen?.provider)` is what signs. wagmi and
 * rainbowkit are in package.json and deliberately unwired; lib/swap.ts explains
 * why and that decision stands.
 *
 * TWO SIGNATURES, NOT ONE, AND THE SPLIT IS IN THE MESSAGE FORMAT RATHER THAN
 * HERE. `ProfileValues` covers the name, the bio and the picture; the private
 * flag has its own `visibility` action. So Save signs the fields, and the
 * toggle signs itself as it is flipped. Folding them together would mean
 * changing a frozen message format and invalidating every signature taken over
 * it.
 */

import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {useRouter} from "next/navigation";
import {BaseError, UserRejectedRequestError} from "viem";

import {
  driverNote,
  hyphenHint,
  hyphenSuggestion,
  profileSubjectValues,
  visibilitySubjectValues,
  type DriverName,
  type ProfileRow,
} from "@/lib/profile/edit";
import {BIO_MAX, USERNAME_MAX, usernameError} from "@/lib/profile/name";
import {useWallet} from "@/lib/wallet";
import {SESSION_PROMISE, SESSION_WAITING, useWalletSession} from "@/lib/profile/useSession";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-hi";

const inputClass =
  "w-full rounded-[6px] border border-line bg-page px-3 py-2.5 text-[15px] text-bone " +
  "placeholder:text-hint focus:border-gold focus:outline-none transition-colors";

const ghostBtn =
  "rounded-[5px] border border-line bg-card px-3 py-1.5 text-[12px] text-bone " +
  "transition-colors hover:border-gold hover:text-gold disabled:opacity-40";

/// The four types `app/api/upload` pins. Stated here so the file picker does not
/// offer a format the route will refuse after the upload has already run.
const ACCEPT = "image/png,image/jpeg,image/gif,image/webp";

export type EditProfileProps = {
  /// The profile being edited, lowercase.
  address: string;
  /// The row as the server read it, or null when this wallet has never saved.
  initial: ProfileRow | null;
  /// The name to offer when nothing is claimed: the derived name, or its first
  /// free numbered variant. Computed on the server, where the store is.
  suggested: string;
  /// The stored picture, already resolved to something a browser can fetch.
  storedAvatar: string | null;
  /// The face this address is assigned when it has no picture of its own.
  defaultAvatar: string | null;
  driver: DriverName;
  note: string | null;
};

/// Declining a wallet prompt is a decision, not a failure, and every injected
/// wallet reports it the same way. The panel goes quiet rather than showing an
/// error for something the user chose.
function rejected(e: unknown): boolean {
  if (e instanceof BaseError && e.walk((x) => x instanceof UserRejectedRequestError)) return true;
  const code = (e as {code?: unknown} | null)?.code;
  return code === 4001 || /user rejected|user denied/i.test(String((e as Error)?.message ?? ""));
}

export function EditProfile(props: EditProfileProps) {
  const {address, initial, suggested, storedAvatar, defaultAvatar, driver, note} = props;
  const router = useRouter();
  const {account} = useWallet();
  const {willPrompt, ensureSession} = useWalletSession();

  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState(initial?.username ?? suggested);
  const [bio, setBio] = useState(initial?.bio ?? "");
  const [avatarUrl, setAvatarUrl] = useState(initial?.avatar_url ?? "");
  const [isPrivate, setPrivate] = useState(initial?.is_private ?? false);

  /// The bytes the user just picked, previewed from the file itself rather than
  /// from a gateway. A freshly pinned CID is servable but this needs no network
  /// at all, and it shows exactly what was chosen.
  const [picked, setPicked] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  /// 🔴 `showModal()` IS THE ONLY THING THAT MAKES A <dialog> MODAL. Rendering
  /// it with the `open` attribute instead produces a non modal dialog: no top
  /// layer, no focus trap, no Escape, no backdrop. So the element is driven
  /// imperatively from state, and the effect is idempotent because calling
  /// showModal on an already open dialog throws.
  const dialog = useRef<HTMLDialogElement>(null);

  const [busy, setBusy] = useState<null | "save" | "upload" | "private">(null);

  /// WHICH LEG OF A TWO LEG ACTION IS RUNNING.
  ///
  /// 🔴 A LABEL THAT NAMES THE WRONG LEG IS HOW A SIGNATURE GETS READ AS THE
  /// ACTION ITSELF. `save()` opens a wallet dialog before it saves anything, and
  /// while that dialog sat open this button read "Saving...". Somebody looking
  /// at a signature request in front of a page that claims to be saving
  /// concludes the signature IS the save, which is the confusion reported
  /// against the Connect X button in the same words: "it opens a trx? thats
  /// confusing. we shouldn't sign a trx for these."
  ///
  /// Nothing was actually wrong with the request. The page was describing it
  /// wrongly, which is the cheaper bug to have and the harder one to notice.
  const [phase, setPhase] = useState<null | "signing" | "working">(null);

  /// Run the session leg with the label telling the truth about it.
  ///
  /// The phase starts at "working" when no dialog is coming, so somebody who
  /// signed last week is never told to check a wallet that stays shut. That is
  /// why `willPrompt` has to be the session hook's own comparison rather than a
  /// second guess made here.
  const withSession = useCallback(
    async <T,>(run: () => Promise<T>): Promise<T> => {
      setPhase(willPrompt ? "signing" : "working");
      await ensureSession();
      setPhase("working");
      return run();
    },
    [willPrompt, ensureSession],
  );
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  // Object URLs are a leak until they are revoked, and one per picked file adds
  // up over a session of trying pictures.
  useEffect(() => () => {
    if (picked) URL.revokeObjectURL(picked);
  }, [picked]);

  // 🔴 A COURTESY, NOT A GATE, and it was hardcoded true while this was built.
  // Left that way it shows every visitor an Edit button over a stranger's
  // profile, prefilled with that stranger's values, and the refusal only
  // arrives after they have signed something. The API is what authorises; this
  // is what stops the page offering a control nobody but the owner can use.
  const isOwner = account !== null && account.toLowerCase() === address.toLowerCase();

  const preview = picked ?? (avatarUrl ? storedAvatar : defaultAvatar) ?? defaultAvatar;
  /// The handle this wallet has PROVED it owns, or null. Read off the row the
  /// server rendered with, and it is the same value `editError` reads on the
  /// way in, so the field cannot show green on a name the route will refuse.
  const provedX = initial?.x_verified ? (initial.x_handle ?? null) : null;

  const nameFault = useMemo(() => usernameError(username, provedX), [username, provedX]);

  /// The way out, when the hyphen rule is what bit and nothing else is wrong.
  ///
  /// 🔴 THE BROWSER KNOWS NOTHING ABOUT WHAT IS TAKEN, so the default empty set
  /// is passed and the offer may name something somebody already holds. The save
  /// then refuses with "That name is taken.", which is one visible step rather
  /// than a debounced lookup on every keystroke. Same degradation `SUGGEST_DEPTH`
  /// documents for the server's own suggestion.
  const hyphenOffer = useMemo(
    () => hyphenSuggestion(username, undefined, provedX),
    [username, provedX],
  );

  /* The sign-once session lives in `lib/profile/useSession.ts` rather than
     here, because the Connect X button needs exactly the same thing and shipped
     without it: a connected wallet is a browser fact and a session is a server
     one, and only this file knew the difference. */

  const post = useCallback(async (payload: Record<string, unknown>) => {
    const res = await fetch("/api/profile", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(payload),
    });
    const body = (await res.json().catch(() => ({}))) as {error?: string};
    if (!res.ok) throw new Error(body.error || `Save failed (HTTP ${res.status}).`);
  }, []);

  /* ------------------------------ the picture ----------------------------- */

  const upload = useCallback(async (file: File) => {
    setError("");
    setSaved(false);
    setBusy("upload");
    try {
      const fd = new FormData();
      fd.append("file", file);
      // `kind=avatar` is read from the query rather than the form, because the
      // route decides the rate limit before it buffers the body. Avatars have
      // their own budget so churn here cannot starve a launch on /create.
      const res = await fetch("/api/upload?kind=avatar", {method: "POST", body: fd});
      const body = (await res.json().catch(() => ({}))) as {uri?: string; error?: string};
      if (!res.ok || !body.uri) throw new Error(body.error || `Upload failed (HTTP ${res.status}).`);
      setAvatarUrl(body.uri);
      setPicked((old) => {
        if (old) URL.revokeObjectURL(old);
        return URL.createObjectURL(file);
      });

      // 🔴 PRE-WARM THE GATEWAY, AND THIS IS WHY THE SAVED FACE USED TO FLICKER.
      // The modal previews from the local file, so the picture here is instant
      // and looks finished. What is NOT warm is the gateway copy, and that is
      // the one the PAGE and the NAV render after saving: the profile stores the
      // bare `ipfs://CID`, `resolveLogo` turns it into a Pinata gateway URL, and
      // the browser then fetches a freshly-pinned CID for the very first time -
      // cold, from a gateway that has never been asked for it. Reported as
      // "saved a new pfp, saved. it flickered. took some time to update".
      //
      // Asking for it HERE moves that fetch into the seconds the user spends
      // looking at the modal and deciding to save, so by the time the page
      // re-renders the object is in the browser's HTTP cache and the gateway has
      // it hot. It does not make the first fetch faster; it makes it happen
      // somewhere nobody is waiting.
      //
      // Fire and forget on purpose: `new Image()` starts the request and needs
      // no await, no state and no cleanup, and a failure here must never surface
      // as an upload error - the upload SUCCEEDED, this is only about latency.
      // The transformation mirrors `resolveLogo` in lib/board.ts, inlined rather
      // than imported because that module pulls the chain client into what is a
      // small client component. If the gateway there ever changes, change it
      // here too; there is no third copy.
      if (typeof window !== "undefined" && body.uri.startsWith("ipfs://")) {
        const cid = body.uri.slice("ipfs://".length).replace(/^ipfs\//, "");
        if (cid) new window.Image().src = `https://gateway.pinata.cloud/ipfs/${cid}`;
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(null);
      // Cleared so picking the same file twice fires a change event again.
      if (fileRef.current) fileRef.current.value = "";
    }
  }, []);

  const useDefault = useCallback(() => {
    setAvatarUrl("");
    setPicked((old) => {
      if (old) URL.revokeObjectURL(old);
      return null;
    });
    setSaved(false);
  }, []);

  /* -------------------------------- saving -------------------------------- */

  const save = useCallback(async () => {
    if (!account) return;
    setError("");
    setSaved(false);
    setBusy("save");
    try {
      const edit = {username, bio, avatarUrl};
      // Signed over the SAME values that are sent, produced by the same function
      // the route calls on the values it is about to write.
      const values = profileSubjectValues(account, edit);
      await withSession(() =>
        post({
          action: "profile",
          address: account,
          username: values.displayName,
          bio: values.bio,
          avatarUrl: values.avatarUrl,
        }),
      );
      setSaved(true);
      setPicked((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });
      router.refresh();
    } catch (e) {
      if (!rejected(e)) setError(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setBusy(null);
      setPhase(null);
    }
  }, [account, username, bio, avatarUrl, withSession, post, router]);

  const togglePrivate = useCallback(
    async (next: boolean) => {
      if (!account) return;
      setError("");
      setSaved(false);
      setBusy("private");
      try {
        await withSession(() =>
          post({action: "visibility", address: account, isPrivate: next}),
        );
        setPrivate(next);
        router.refresh();
      } catch (e) {
        if (!rejected(e)) setError(e instanceof Error ? e.message : "Could not change that.");
      } finally {
        setBusy(null);
        setPhase(null);
      }
    },
    [account, withSession, post, router],
  );

  /* ------------------------------- rendering ------------------------------ */

  if (!isOwner) return null;

  const working = busy !== null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${ghostBtn} ${FOCUS} px-4 py-2 text-[13px]`}
      >
        Edit profile
      </button>

      {/* 🔴 A NATIVE <dialog>, NOT A DIV WITH A HIGH z-index. `showModal` is
          what makes this a modal rather than a rectangle drawn over the page:
          the browser puts it in the top layer, moves focus into it, TRAPS focus
          there, makes everything behind it inert to a screen reader, and closes
          it on Escape. Rebuilding that by hand is where hand rolled modals leak
          focus to the page underneath and strand a keyboard user.

          `onCancel` is Escape and `onClose` covers every route out, so React
          state cannot drift from what the element is actually doing. The
          backdrop click is a coordinate test rather than a wrapper div, because
          the backdrop is ::backdrop and there is no element to hang a handler
          on. */}
      <dialog
        ref={dialog}
        onClose={() => setOpen(false)}
        onCancel={() => setOpen(false)}
        onMouseDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const inside =
            e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
          if (!inside) setOpen(false);
        }}
        aria-label="Edit profile"
        className="w-[min(560px,calc(100vw-32px))] rounded-card border border-line bg-card p-0
          text-bone backdrop:bg-black/60 open:animate-none"
      >
      <div className="flex items-center justify-between border-b border-line px-6 py-4">
        <h2 className="font-display text-[17px] leading-none text-bone">Edit profile</h2>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Close"
          className={`rounded-[4px] p-1 text-muted transition-colors hover:text-bone ${FOCUS}`}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      <div className="max-h-[min(72vh,720px)] space-y-6 overflow-y-auto px-6 py-6">
        {/* THE PICTURE FIRST, because it is the thing people came to change. */}
        <div className="flex flex-wrap items-center gap-4">
          <div className="grid h-[64px] w-[64px] shrink-0 place-items-center overflow-hidden rounded-card border border-line bg-page">
            {preview ? (
              // A plain <img>: the src is either a blob: URL from the file the
              // user just picked or a gateway URL, and next/image can optimise
              // neither without a remotePatterns entry it does not need.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview} alt="" width={64} height={64} className="h-full w-full object-cover" />
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={working}
              className={`${ghostBtn} ${FOCUS} px-4 py-2 text-[13px]`}
            >
              {busy === "upload" ? "Uploading..." : "Upload image"}
            </button>
            {/* 🔴 ABSENT RATHER THAN DISABLED. A wallet with no uploaded
                picture already HAS the default, so this said "reset to the
                thing you are looking at" and said it at 40% opacity, which is
                the lowest contrast text on the panel for the one control that
                could never do anything. Gone when there is nothing to undo. */}
            {avatarUrl ? (
              <button
                type="button"
                onClick={useDefault}
                disabled={working}
                className={`text-[12px] text-muted transition-colors hover:text-bone disabled:opacity-40 ${FOCUS}`}
              >
                Use default
              </button>
            ) : null}
            <input
              ref={fileRef}
              type="file"
              accept={ACCEPT}
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f);
              }}
            />
          </div>
        </div>

        <label className="block">
          <span className="mb-2 block text-[12px] text-muted">Name</span>
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value.toLowerCase())}
            maxLength={USERNAME_MAX}
            placeholder={suggested}
            className={inputClass}
          />
          {hyphenOffer ? (
            // 🔴 A NAME, NOT A LECTURE. `usernameError`'s line for this case is
            // correct and is a dead end: it states the rule, gives an example
            // nobody can use, and leaves the person to invent something. The
            // owner met it as "is that normal? i have to setup hyphens?". The
            // offer below is built from the word they typed, so accepting it
            // costs one click and keeps the name they came here for.
            //
            // The RULE is untouched. `hyphenSuggestion` returns null unless the
            // hyphen rule is the only thing wrong, so this branch cannot swallow
            // any other message.
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-[12px] text-muted">{hyphenHint(hyphenOffer)}</span>
              <button
                type="button"
                onClick={() => setUsername(hyphenOffer.suggestion)}
                className={`text-[12px] text-gold transition-colors hover:text-gold-hi ${FOCUS}`}
              >
                Take {hyphenOffer.suggestion}
              </button>
            </div>
          ) : nameFault ? (
            <p className="mt-1.5 text-[12px] text-loss">{nameFault}</p>
          ) : provedX && username.trim().toLowerCase() !== provedX.toLowerCase() ? (
            // 🔴 OFFERED, NEVER TAKEN. Connecting X sets the handle and the
            // follower count and stops there: the name is the one thing on this
            // page a person chose, and a link that silently renamed them is the
            // behaviour the reference implementation has and the reason this one
            // does not. See lib/profile/x.ts.
            <button
              type="button"
              onClick={() => setUsername(provedX)}
              // `text-gold` with `hover:text-gold-hi` is this site's link pair,
              // used the same way in SwapPanel and on /create. It measures
              // 4.51:1 on the card in dark, which is the gold token's own
              // ratio everywhere rather than anything this control introduces.
              className={`mt-1.5 text-[12px] text-gold transition-colors hover:text-gold-hi ${FOCUS}`}
            >
              Use @{provedX}
            </button>
          ) : !initial?.username ? (
            // 🔴 THE FIELD IS PREFILLED WITH A SUGGESTION, so a save nobody
            // edited still claims a name, and the cooldown that follows is a
            // day long. The input looks like a value the user chose, so the one
            // thing it does not say has to be said.
            <p className="mt-1.5 text-[12px] text-muted">
              <strong className="font-medium text-bone">Not claimed yet.</strong> Saving claims it. You
              can rename once every 24 hours.
            </p>
          ) : null}
        </label>

        <label className="block">
          <span className="mb-2 block text-[12px] text-muted">Bio</span>
          <textarea
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            maxLength={BIO_MAX}
            rows={3}
            placeholder="Not set"
            className={`${inputClass} resize-y leading-relaxed`}
          />
          <span className="mt-1.5 block text-right text-[11px] tabular-nums text-muted">
            {bio.length}/{BIO_MAX}
          </span>
        </label>

        {/* THE X CONTROL IS NOT HERE, and that is the owner's call: it sits
            beside the username in the header, where the claim it makes is
            visible to everyone rather than to whoever opens a settings panel.
            See app/u/[handle]/XConnect.tsx. */}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
          <label className="flex items-center gap-2.5 text-[13px] text-bone">
            <input
              type="checkbox"
              checked={isPrivate}
              disabled={working}
              onChange={(e) => void togglePrivate(e.target.checked)}
              className="h-4 w-4 accent-[var(--gold)]"
            />
            Private profile
          </label>
          {/* 🔴 THE TOGGLE OPENS A WALLET DIALOG TOO, and this line used to say
              nothing about it: the checkbox simply went disabled while a prompt
              nobody had been warned about appeared. Silence is the same defect
              as the wrong label on Save, minus the label. */}
          <span className="text-[12px] text-muted">
            {busy === "private" && phase === "signing"
              ? SESSION_WAITING
              : "Hides your name, face and X from everyone else. Your wallet's trades stay public on chain either way."}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-4 border-t border-line pt-5">
          <button
            type="button"
            onClick={() => void save()}
            disabled={working || nameFault !== null}
            className={`rounded-[6px] bg-gold px-5 py-2.5 text-[13px] font-medium text-gold-on transition-opacity hover:opacity-90 disabled:opacity-40 ${FOCUS}`}
          >
            {busy !== "save"
              ? "Save"
              : phase === "signing"
                ? SESSION_WAITING
                : "Saving..."}
          </button>
          {saved ? <span className="text-[12px] text-bone">Saved.</span> : null}
          {/* 🔴 SAID ONCE, WHEN IT IS TRUE. The first save opens a session and
              that costs one wallet dialog; every save after it costs none. A
              standing "you will be asked to sign" would be wrong six days out
              of seven, and "Sign to confirm" is what made a reader think a
              checkbox was about to spend money. */}
          {willPrompt ? (
            <span className="text-[12px] text-muted">{SESSION_PROMISE}</span>
          ) : null}
          {/* Where a save actually goes. A file beside a dev server and a
              database are both "saved" and only one of them survives a deploy. */}
          <span className="text-[12px] text-muted">{driverNote(driverChoiceOf(driver, note))}</span>
        </div>

        {error ? (
          <p role="alert" className="text-[13px] text-loss">
            {error}
          </p>
        ) : null}
      </div>
      </dialog>
    </>
  );
}

/// The API reports the driver as two plain fields; `driverNote` wants the shape
/// `chooseDriver` produces. Rebuilt here rather than sent whole, because the
/// Supabase URL and the service role key are the other half of that shape and
/// neither belongs in a browser.
function driverChoiceOf(driver: DriverName, note: string | null) {
  return driver === "supabase"
    ? ({driver: "supabase", url: "", key: "", note} as const)
    : ({driver: "file", dir: "", note} as const);
}
