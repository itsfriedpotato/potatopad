import { readFileSync } from "node:fs";
import { loadConfig, maySend } from "../config/index.ts";
/** Read on every signature/broadcast. Malformed, missing or removed config disables sending. */
export class SendControl {
    readonly file: string;
    readonly env: NodeJS.ProcessEnv;
    constructor(file: string, env: NodeJS.ProcessEnv = process.env) { this.file = file; this.env = env; }
    allowed(module?: string): boolean {
        try {
            const raw = JSON.parse(readFileSync(this.file, "utf8"));
            if (!raw || typeof raw !== "object" || Object.keys(raw).some(k => !["send", "modules"].includes(k)) || raw.send !== true || !raw.modules || typeof raw.modules !== "object" || Array.isArray(raw.modules))
                return false;
            if (Object.entries(raw.modules).some(([k, v]) => !["p6p7", "p9", "ops", "holders"].includes(k) || typeof v !== "boolean"))
                return false;
            const cfg = loadConfig(this.env);
            if (!cfg.send)
                return false;
            if (module === undefined)
                return true;
            if (raw.modules[module] !== true)
                return false;
            return module === "ops" || (module === "holders" && maySend(cfg,"p6p7")) || ((module === "p6p7" || module === "p9") && maySend(cfg, module));
        }
        catch {
            return false;
        }
    }
}
