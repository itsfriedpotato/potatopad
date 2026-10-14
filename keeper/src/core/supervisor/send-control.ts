import { readFileSync } from "node:fs";
import { loadConfig, maySend } from "../config/index.ts";
/** Read on every signature/broadcast. Malformed, missing or removed config disables sending. */
export class SendControl {
    readonly file: string;
    readonly env: NodeJS.ProcessEnv;
    constructor(file: string, env: NodeJS.ProcessEnv = process.env) { this.file = file; this.env = env; }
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
            const bad = Object.entries(raw.modules).find(([k, v]) => !["p6p7", "p8", "p9", "ops", "holders"].includes(k) || typeof v !== "boolean");
            if (bad)
                return `send.json is invalid: modules.${bad[0]} is ${["p6p7", "p8", "p9", "ops", "holders"].includes(bad[0]) ? `not a boolean (${JSON.stringify(bad[1])})` : "not a known module"}`;
            const cfg = loadConfig(this.env);
            if (!cfg.send)
                return "KEEPER_SEND is off";
            if (module === undefined)
                return null;
            if (raw.modules[module] !== true)
                return module in raw.modules ? `send.json modules.${module} is false` : `send.json modules has no ${module} key (a missing key is not a switch-off)`;
            if (module === "ops" || module === "holders")
                return null;
            if (module === "p6p7" || module === "p8" || module === "p9")
                return maySend(cfg, module) ? null : `the ${module} module's config does not allow sending (mode is not CRANK or send is not true)`;
            return `unknown module ${module}`;
        }
        catch {
            return "the keeper config cannot be loaded";
        }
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
