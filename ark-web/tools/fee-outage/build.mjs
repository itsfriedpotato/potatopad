/** Local-only component harness. Actual FeeClaimCard, explicit fixture discovery,
 * disposable Anvil wallet, real splitter reads/simulation/claim. No mainnet RPC. */
import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const fixture = JSON.parse(
  await readFile("/private/tmp/argus-fee-browser.json", "utf8"),
);
const swap = `import {createPublicClient,createWalletClient,http} from 'viem';
export const f=${JSON.stringify(fixture)};
const base=createPublicClient({transport:http('/rpc',{retryCount:0})});
const pc={...base,readContract:async (a)=>a.address.toLowerCase()===f.locker.toLowerCase()&&a.functionName==='positionId'?0n:base.readContract(a),multicall:async ({contracts})=>Promise.all(contracts.map(async a=>{try{return {status:'success',result:await base.readContract(a)}}catch{return {status:'failure'}}}))};
export const publicClient=()=>pc;
export const walletPublicClient=()=>base;
export const walletClient=()=>createWalletClient({account:f.creator,transport:http('/rpc',{retryCount:0})});
export const ensureArc=async wc=>{if(await wc.getChainId()!==5042)throw Error('fixture chain mismatch')};`;
const wallet = `import {f} from '@/lib/swap';export const useWallet=()=>({account:f.creator,chosen:{provider:{}},connect:async()=>{}});`;
const portals = `import {f} from '@/lib/swap';export const resolveLaunch=async()=>({kind:'found',portal:'0xA5628A11c412596E1f63b75a2C0284F843C549d6',launch:[f.creator,0,0,0,0,0,'0x0000000000000000000000000000000000000000',0,f.locker],hooked:{splitter:f.splitter,quoteAsset:f.quote,registry:null}});`;
await build({
  stdin: {
    contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {FeeClaimCard} from '@/components/FeeClaimCard';import {f} from '@/lib/swap';createRoot(document.getElementById('root')).render(<><h1>LOCAL FIXTURE — processing API offline</h1><p>Connected disposable Anvil wallet. Registry/position discovery are fixtures; splitter balances and claims execute on local EVM.</p><FeeClaimCard token={f.token} symbol="FIX"/></>);`,
    resolveDir: root,
    loader: "tsx",
  },
  bundle: true,
  outfile: "/private/tmp/argus-fee-browser.js",
  platform: "browser",
  format: "iife",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" },
  plugins: [
    {
      name: "local-fixtures",
      setup(b) {
        const fixtures = {
          "@/lib/swap": swap,
          "@/lib/wallet": wallet,
          "@/lib/portals": portals,
        };
        b.onResolve({ filter: /^@\// }, (a) =>
          fixtures[a.path]
            ? { path: a.path, namespace: "fixture" }
            : {
                path:
                  root +
                  a.path.slice(2) +
                  (a.path.includes("components/") ? ".tsx" : ".ts"),
              },
        );
        b.onLoad({ filter: /.*/, namespace: "fixture" }, (a) => ({
          contents: fixtures[a.path],
          loader: "js",
          resolveDir: root,
        }));
      },
    },
  ],
});
await writeFile(
  "/private/tmp/argus-fee-browser.html",
  '<!doctype html><meta charset="utf-8"><title>Local fee claim outage check</title><style>body{background:#101414;color:#ddd;font:16px system-ui;max-width:800px;margin:30px auto}button{padding:12px;margin:8px;cursor:pointer}section{padding:16px;border:1px solid #777}a{color:#7ce}</style><div id="root"></div><script src="/bundle.js"></script>',
);
