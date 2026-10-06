import { readFileSync } from "node:fs";
import { isAddress } from "viem";
import { registerSecret } from "../log/index.ts";
import type { Webhook } from "../alerts/engine.ts";
export interface OperationsConfig {
    apiTokenFile: string;
    port: number;
    wallets: {
        address: string;
        role: "crank" | "holder" | "hub";
        gasFloorWei: string;
    }[];
    webhookFile?: string;
    sendControlFile?: string;
    p9MonitorFile?: string;
    holderFile?: string;
    ledgerFile?: string;
    hubTopups?: {
        enabled: boolean;
        reserveWei: string;
    };
}
export function operationsConfig(file: string): OperationsConfig {
    const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
        throw new Error("operations config must be object");
    const c = raw as Record<string, unknown>;
    if (Object.keys(c).some(k => !["apiTokenFile", "port", "wallets", "webhookFile", "hubTopups", "sendControlFile", "p9MonitorFile", "holderFile", "ledgerFile"].includes(k)))
        throw new Error("unknown operations field");
    if (typeof c.apiTokenFile !== "string" || !c.apiTokenFile || !Number.isInteger(c.port) || Number(c.port) < 1 || Number(c.port) > 65535)
        throw new Error("operations requires API token file and port");
    if (!Array.isArray(c.wallets))
        throw new Error("wallet inventory required (may be empty in monitor mode)");
    for (const wallet of c.wallets) {
        if (!wallet || Object.keys(wallet).some(k => !["address", "role", "gasFloorWei"].includes(k)) || !isAddress(wallet.address, { strict: false }) || !["crank", "holder", "hub"].includes(wallet.role) || typeof wallet.gasFloorWei !== "string" || !/^\d+$/.test(wallet.gasFloorWei))
            throw new Error("invalid gas wallet");
    }
    if (new Set(c.wallets.map(w => w.address.toLowerCase())).size !== c.wallets.length || c.wallets.filter(w => w.role === "hub").length > 1)
        throw new Error("duplicate wallet or multiple hubs");
    if (c.webhookFile !== undefined && typeof c.webhookFile !== "string")
        throw new Error("webhookFile must be path");
    if(c.ledgerFile!==undefined && (typeof c.ledgerFile!=="string" || !c.ledgerFile))throw new Error("ledgerFile must be path");
    if(c.holderFile!==undefined && (typeof c.holderFile!=="string" || !c.holderFile))throw new Error("holderFile must be path");
    if(c.p9MonitorFile!==undefined && (typeof c.p9MonitorFile!=="string" || !c.p9MonitorFile))throw new Error("p9MonitorFile must be path");
    if (c.sendControlFile !== undefined && (typeof c.sendControlFile !== "string" || !c.sendControlFile))
        throw new Error("sendControlFile must be path");
    if (c.hubTopups !== undefined) {
        const h = c.hubTopups as Record<string, unknown>;
        if (!h || typeof h !== "object" || Object.keys(h).some(k => !["enabled", "reserveWei"].includes(k)) || typeof h.enabled !== "boolean" || typeof h.reserveWei !== "string" || !/^\d+$/.test(h.reserveWei))
            throw new Error("invalid hubTopups");
        if (h.enabled && c.wallets.filter(w => w.role === "hub").length !== 1)
            throw new Error("topups require one inventoried hub");
    }
    return c as unknown as OperationsConfig;
}
export function apiToken(config: OperationsConfig) {
    const token = readFileSync(config.apiTokenFile, "utf8").trim();
    if (token.length < 24)
        throw new Error("API token too short");
    registerSecret(token);
    return token;
}
export function webhook(config: OperationsConfig): Webhook | undefined {
    if (!config.webhookFile)
        return undefined;
    const hook = JSON.parse(readFileSync(config.webhookFile, "utf8")) as Webhook;
    if (!["discord", "telegram"].includes(hook.kind) || typeof hook.url !== "string" || new URL(hook.url).protocol !== "https:")
        throw new Error("invalid webhook configuration");
    registerSecret(hook.url);
    return hook;
}
