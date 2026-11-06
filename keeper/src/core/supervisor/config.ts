import { readFileSync } from "node:fs";
import { isAddress } from "viem";
import { registerSecret } from "../log/index.ts";
import { isLoopbackHost, rpcHostProblems } from "../config/index.ts";
import type { Logger } from "../log/index.ts";
import type { Store } from "../store/index.ts";
import { raiseAlert, resolveAlert, alertText } from "../alerts/index.ts";
import type { Webhook } from "../alerts/engine.ts";

/**
 * Day-one D1 item 11: read and parse a config file; on an unreadable or invalid file raise a durable
 * critical `config-invalid:<label>` alert (shown on /healthz and delivered to Telegram) and rethrow, so a
 * bad config is loud instead of only crashing the process. Use it only for non-secret config files — the
 * raw parse error can quote file content, so webhook/keystore files keep their own content-free handling.
 */
export function readConfigFile<T>(store: Store, log: Logger, label: string, path: string, parse: (text: string) => T): T {
    let text: string;
    try { text = readFileSync(path, "utf8"); }
    catch (error) {
        raiseAlert(store, log, `config-invalid:${label}`, "critical", { file: label, note: "config file could not be read", error: alertText(error) });
        throw error;
    }
    try { const value = parse(text); resolveAlert(store, `config-invalid:${label}`); return value; }
    catch (error) {
        raiseAlert(store, log, `config-invalid:${label}`, "critical", { file: label, note: "config file is invalid", error: alertText(error) });
        throw error;
    }
}
export interface OperationsConfig {
    apiTokenFile: string;
    port: number;
    wallets: {
        address: string;
        role: "crank" | "holder" | "hub" | "addon";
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
    /** AF-26b (b): the paid node's host names (host only, no scheme, port, path or key); absent means none. */
    rpc?: {
        paidNodeHosts: string[];
    };
}
export function operationsConfig(file: string): OperationsConfig {
    const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
        throw new Error("operations config must be object");
    const c = raw as Record<string, unknown>;
    if (Object.keys(c).some(k => !["apiTokenFile", "port", "wallets", "webhookFile", "hubTopups", "sendControlFile", "p9MonitorFile", "holderFile", "ledgerFile", "rpc"].includes(k)))
        throw new Error("unknown operations field");
    if (typeof c.apiTokenFile !== "string" || !c.apiTokenFile || !Number.isInteger(c.port) || Number(c.port) < 1 || Number(c.port) > 65535)
        throw new Error("operations requires API token file and port");
    if (!Array.isArray(c.wallets))
        throw new Error("wallet inventory required (may be empty in monitor mode)");
    for (const wallet of c.wallets) {
        if (!wallet || Object.keys(wallet).some(k => !["address", "role", "gasFloorWei"].includes(k)) || !isAddress(wallet.address, { strict: false }) || !["crank", "holder", "hub", "addon"].includes(wallet.role) || typeof wallet.gasFloorWei !== "string" || !/^\d+$/.test(wallet.gasFloorWei))
            throw new Error("invalid gas wallet");
        // AF-116 (d) (R3): no key signs for the zero address, so a lane or a balance alert for it is a config mistake.
        if (/^0x0{40}$/i.test(wallet.address))
            throw new Error("invalid gas wallet: the zero address is not an inventory wallet");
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
    if (c.rpc !== undefined) {
        const r = c.rpc as Record<string, unknown>;
        if (!r || typeof r !== "object" || Array.isArray(r) || Object.keys(r).some(k => k !== "paidNodeHosts") || !Array.isArray(r.paidNodeHosts)
            || r.paidNodeHosts.some(h => typeof h !== "string" || !PAID_NODE_HOST.test(h)))
            throw new Error("rpc.paidNodeHosts must be a list of host names (host only: no scheme, port, path or key)");
    }
    return c as unknown as OperationsConfig;
}
/** A DNS host name: labels of letters, digits and hyphens, at least one dot. No scheme, port, path, user or IP literal. */
const PAID_NODE_HOST = /^(?=.{1,253}$)(?!-)[A-Za-z0-9-]{1,63}(?<!-)(\.(?!-)[A-Za-z0-9-]{1,63}(?<!-))*\.[A-Za-z]{2,63}$/;
/**
 * AF-26b (b), the deploy tooling's AF-13 rule: every KEEPER_RPC_URLS host must be an official Arc host, a host pinned in
 * operations.json `rpc.paidNodeHosts`, or a loopback IP literal. Otherwise raise the critical `config-invalid:rpcHosts`
 * (hosts only, never a URL) and throw, before any request is made; resolve it once the hosts pass.
 */
export function checkRpcHosts(store: Store, log: Logger, urls: readonly string[], config: Pick<OperationsConfig, "rpc">): void {
    const problems = rpcHostProblems(urls, config.rpc?.paidNodeHosts ?? []);
    if (!problems.length) { resolveAlert(store, "config-invalid:rpcHosts"); return; }
    raiseAlert(store, log, "config-invalid:rpcHosts", "critical", { file: "KEEPER_RPC_URLS", note: "an RPC endpoint is not on an official Arc host or a pinned paid-node host (AF-26b); the keeper refuses to start", problems });
    throw new OperatorConfigError(`refused (AF-26b): ${problems.join("; ")}`);
}
export function apiToken(config: OperationsConfig) {
    const token = readFileSync(config.apiTokenFile, "utf8").trim();
    if (token.length < 24)
        throw new Error("API token too short");
    registerSecret(token);
    return token;
}
/** An operator configuration error whose message names no path, URL or secret: safe to print in full. */
export class OperatorConfigError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "OperatorConfigError";
    }
}
/** AF-115 (a) (R3): the one host each channel delivers to, matched exactly (a look-alike such as discord.com.evil.example
 * is refused). A loopback IP literal (any port) is accepted for tests and local drills only. */
export const WEBHOOK_HOSTS = { telegram: "api.telegram.org", discord: "discord.com" } as const;
/** H-1: Telegram chat ids are integers (negative for groups and channels) or a public `@channelname`. */
const TELEGRAM_CHAT_ID = /^(-?[1-9][0-9]{0,19}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;
/**
 * Validate a parsed webhook file. H-1 (HANDOFF §B): every field delivery needs is checked here, at
 * startup and in handoff-check, so a channel that could never deliver is refused before the keeper
 * runs instead of passing with a green /healthz. Messages never contain the URL or token.
 */
export function validateWebhook(raw: unknown): Webhook {
    const fail = (why: string): never => { throw new OperatorConfigError(`webhook file: ${why}`); };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("must be a JSON object");
    const h = raw as Record<string, unknown>;
    if (h.kind !== "telegram" && h.kind !== "discord") fail(`kind must be "telegram" or "discord"`);
    const kind = h.kind as Webhook["kind"];
    const allowed = kind === "telegram" ? ["kind", "url", "chatId"] : ["kind", "url"];
    const extra = Object.keys(h).filter(k => !allowed.includes(k));
    if (extra.length) fail(`unknown field(s) for ${kind}: ${extra.map(k => JSON.stringify(k.slice(0, 32))).join(", ")}${kind === "discord" && extra.includes("chatId") ? " (chatId is Telegram only)" : ""}`);
    if (typeof h.url !== "string" || !h.url) fail("url is required");
    let url: URL;
    try { url = new URL(h.url as string); } catch { return fail("url is not a valid URL"); }
    if (url.protocol !== "https:") fail("url must be https");
    if (url.username || url.password) fail("url must not carry credentials before the host");
    const host = url.hostname.toLowerCase();
    if (!isLoopbackHost(host) && (host !== WEBHOOK_HOSTS[kind] || url.port))
        fail(`${kind} url host must be exactly ${WEBHOOK_HOSTS[kind]}, default port (AF-115)`);
    if (kind === "telegram") {
        // The keeper POSTs {chat_id, text} to url as given: it must be the full sendMessage URL.
        if (!/^\/bot[^/]+\/sendMessage\/?$/i.test(url.pathname)) fail("telegram url must be the full https://api.telegram.org/bot<BOT_TOKEN>/sendMessage URL");
        let chatId = h.chatId;
        if (chatId === undefined || chatId === null || chatId === "") fail("telegram requires chatId (a numeric chat id such as -1001234567890, or @channelname)");
        if (typeof chatId === "number" && Number.isSafeInteger(chatId)) chatId = String(chatId);
        if (typeof chatId !== "string" || !TELEGRAM_CHAT_ID.test(chatId)) fail("telegram chatId is malformed: use a numeric chat id such as -1001234567890, or @channelname");
        return { kind, url: h.url as string, chatId: chatId as string };
    }
    if (!/^\/api(\/v[0-9]+)?\/webhooks\/[0-9]+\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) fail("discord url must be the full https://discord.com/api/webhooks/<ID>/<TOKEN> URL");
    return { kind, url: h.url as string };
}
export function webhook(config: OperationsConfig): Webhook | undefined {
    if (!config.webhookFile)
        return undefined;
    let raw: unknown;
    // A JSON syntax error quotes the input, which holds the bot token: never pass it on.
    try { raw = JSON.parse(readFileSync(config.webhookFile, "utf8")); } catch (error) {
        if (error instanceof SyntaxError) throw new OperatorConfigError("webhook file is not valid JSON");
        throw error;
    }
    const url = (raw as { url?: unknown } | null)?.url;
    if (typeof url === "string" && url) registerWebhookSecrets(url);
    return validateWebhook(raw);
}
/**
 * The webhook URL and its token-bearing parts as secrets. AF-115 (e) (R3): also each path segment and the Telegram bot
 * token on its own (`/bot<TOKEN>/sendMessage` registers <TOKEN>, which an error or a Telegram reply can quote without
 * the `bot` prefix); the Discord token is a path segment. registerSecret skips values under 8 characters.
 */
export function registerWebhookSecrets(url: string): void {
    registerSecret(url);
    let u: URL;
    try { u = new URL(url); } catch { return; }
    for (const segment of u.pathname.split("/")) {
        registerSecret(segment);
        if (/^bot./i.test(segment)) registerSecret(segment.slice(3));
        try { registerSecret(decodeURIComponent(segment)); } catch { /* not percent-encoded */ }
    }
    if (u.search) registerSecret(u.search.slice(1));
}
