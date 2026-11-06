import { ledgerPolicy } from "../modules/ledger/runtime.ts";
import { OperatorConfigError } from "../core/supervisor/config.ts";
import type { KeeperConfig } from "../core/config/index.ts";
import type { OperationsConfig } from "../core/supervisor/config.ts";

/**
 * The crank's module checks, before any runtime is built: unsupported modules cannot silently claim that their
 * requested work is running. AF-115 (d) (R3): shared with scripts/handoff-check.ts, so the check refuses exactly the
 * module files the crank refuses (v3.yaml in MONITOR without a ledgerFile, p6p7.yaml with params). Messages name the
 * module only; a ledger policy that cannot be read or parsed throws as ledgerPolicy does.
 */
export function checkCrankModules(modules: KeeperConfig["modules"], ops: Pick<OperationsConfig, "ledgerFile">): void {
    const ledger = ops.ledgerFile ? ledgerPolicy(ops.ledgerFile) : undefined;
    for (const [name, module] of Object.entries(modules)) {
        if (module?.mode === "OFF") continue;
        if (name === "legacy" || name === "v3") {
            if (!ledger?.[name] || module.mode !== "MONITOR" || module.send || Object.keys(module.params).length)
                throw new OperatorConfigError(`${name} requires matching read-only ledger policy and empty params`);
        } else if (!["p6p7", "p8", "p9"].includes(name)) throw new OperatorConfigError(`module ${name} runtime is not installed`);
    }
    if (modules.p6p7 && Object.keys(modules.p6p7.params).length)
        throw new OperatorConfigError("p6p7 runtime currently uses PRD defaults; unknown params refused");
}
