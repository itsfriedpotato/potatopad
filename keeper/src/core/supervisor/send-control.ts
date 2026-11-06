import { readFileSync } from "node:fs";
import { loadConfig, maySend } from "../config/index.ts";
/** AF-22: the alert key and the reason for the refused holder-policy / send.json combination. */
export const HOLDER_P9_GATE_ALERT = "holder-p9-gate-off";
export const HOLDER_P9_CONFLICT = "the holder policy owns P9 dividends (holderFile p9: true) but send.json has modules.p9 true and modules.holders not true: no P9 dividend push could be sent (AF-22); set modules.holders true, or modules.p9 false";
/** The switches of send.json `modules`. Run B18 item 1: `addon` (the add-on's feeding duty; absent or false is off). */
export const SEND_SWITCHES = ["p6p7", "p8", "p9", "ops", "holders", "addon"];
/** Read on every signature/broadcast. Malformed, missing or removed config disables sending. */
/**
 * What a lane's wallet may send, by its role in operations.json (the gate's half below send.json). A hub sends only ops; a
 * crank wallet the cranks, and the pokes when it is addon.keeper; an `addon` wallet (B18 follow-up, M 2026-11-02: addon.keeper's
 * dedicated key) only the pokes, and it is never eligible for crank work.
 */
export function walletRoleSends(role: string, module: string, o: { isKeeper: boolean; hubTopups: boolean; p8Live: () => boolean }): boolean {
    if (role === "hub") return module === "ops" && o.hubTopups;
    if (module === "addon") return o.isKeeper;
    if (role === "addon") return false;
    return module === "p6p7" || module === "p9" || (module === "p8" && o.p8Live());
}

export class SendControl {
    readonly file: string;
    readonly env: NodeJS.ProcessEnv;
    /** AF-22: the holder policy owns P9 dividend pushes (`holderFile` `p9: true`), so the crank yields them. */
    readonly holderOwnsP9: boolean;
    constructor(file: string, env: NodeJS.ProcessEnv = process.env, holderOwnsP9 = false) { this.file = file; this.env = env; this.holderOwnsP9 = holderOwnsP9; }
    allowed(module?: string): boolean {
        return this.closedReason(module) === null;
    }
    /**
     * RA-K-1: why `allowed(module)` is false (`null` when it is true), in the operator's terms, for the `module-gated`
     * alert. The one place the rule lives: `allowed` is exactly `closedReason(...) === null`.
     */
    closedReason(module?: string): string | null {
        try {
            let raw: any;
            try { raw = JSON.parse(readFileSync(this.file, "utf8")); }
            catch { return "send.json cannot be read or parsed"; }
            if (!raw || typeof raw !== "object" || Object.keys(raw).some(k => !["send", "modules"].includes(k)))
                return "send.json is not an object with only the keys send and modules";
            if (raw.send !== true)
                return "send.json send is not true";
            if (!raw.modules || typeof raw.modules !== "object" || Array.isArray(raw.modules))
                return "send.json modules is missing or not an object";
            const bad = Object.entries(raw.modules).find(([k, v]) => !SEND_SWITCHES.includes(k) || typeof v !== "boolean");
            if (bad)
                return `send.json is invalid: modules.${bad[0]} is ${SEND_SWITCHES.includes(bad[0]) ? `not a boolean (${JSON.stringify(bad[1])})` : "not a known module"}`;
            const cfg = loadConfig(this.env);
            if (!cfg.send)
                return "KEEPER_SEND is off";
            if (module === undefined)
                return null;
            if (raw.modules[module] !== true)
                return module in raw.modules ? `send.json modules.${module} is false` : `send.json modules has no ${module} key (a missing key is not a switch-off)`;
            // AF-22 on a reload (AF-86, dev team ruling 2026-10-17): the conflict no longer closes the crank's P9 gate. P9
            // keeps cranking; only the dividend pushes, which the holder lane owns, stay stopped (holders is off), and
            // holder-p9-gate-off fires on every alert pass (checkHolderP9Gate). Startup still refuses.
            if (module === "ops" || module === "holders")
                return null;
            // Run B18 item 1: the feeding duty lives in p9.yaml, so that module's mode and send apply; modules.p9 does not:
            // feeding can run while the cranks are switched off.
            if (module === "addon")
                return maySend(cfg, "p9") ? null : "the p9 module's config does not allow sending (mode is not CRANK or send is not true): the add-on's duty runs under p9.yaml";
            if (module === "p6p7" || module === "p8" || module === "p9")
                return maySend(cfg, module) ? null : `the ${module} module's config does not allow sending (mode is not CRANK or send is not true)`;
            return `unknown module ${module}`;
        }
        catch {
            return "the keeper config cannot be loaded";
        }
    }
    /**
     * AF-22 (R2 J5): the holder policy owns P9 dividends (`p9: true`) and send.json switches P9 on but the holder lane
     * off (`modules.holders` not `true`). The crank yields every P9 dividend push to the holder lane and the holder lane
     * cannot send, so no Portal 9 dividend push would ever go out, silently. `null` when the combination is absent or
     * send.json cannot be read (that has its own alerts). It does not depend on `send` or KEEPER_SEND: the combination
     * is wrong whichever way the global switch stands.
     */
    holderP9Conflict(): string | null {
        if (!this.holderOwnsP9) return null;
        let raw: unknown;
        try { raw = JSON.parse(readFileSync(this.file, "utf8")); }
        catch { return null; }
        const m = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as { modules?: unknown }).modules : undefined;
        if (!m || typeof m !== "object" || Array.isArray(m)) return null;
        const modules = m as Record<string, unknown>;
        return modules.p9 === true && modules.holders !== true ? HOLDER_P9_CONFLICT : null;
    }
    /**
     * R2-K-5: the operator's explicit switch, which alone lets KEEP-75 cancel a module's pending nonce. `true` only when
     * send.json reads and parses cleanly and sets one of `modules` to `false`; `false` when it reads cleanly and none is
     * `false`; `null` when it cannot be read or parsed (a failed or partial read is never a switch).
     */
    switchedOff(...modules: string[]): boolean | null {
        let raw: unknown;
        try { raw = JSON.parse(readFileSync(this.file, "utf8")); }
        catch { return null; }
        const m = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as { modules?: unknown }).modules : undefined;
        if (!m || typeof m !== "object" || Array.isArray(m)) return null;
        return modules.some(k => (m as Record<string, unknown>)[k] === false);
    }
}
