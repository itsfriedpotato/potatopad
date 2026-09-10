/// Does the three-draw derivation actually spread? Run: npx tsx tools/name-space.ts
import {USERNAME_ADJECTIVES as A, USERNAME_NOUNS as N, USERNAME_MAX, deriveUsername} from "@/lib/profile/name";

const SPACE = A.length * (A.length - 1) * N.length;
console.log(`space: ${A.length} x ${A.length - 1} x ${N.length} = ${SPACE}   USERNAME_MAX ${USERNAME_MAX}`);

const hex = "0123456789abcdef";
const randomAddr = () => {
  let a = "0x";
  for (let j = 0; j < 40; j++) a += hex[(Math.random() * 16) | 0];
  return a;
};
const seqAddr = (i: number) => "0x" + i.toString(16).padStart(40, "0");

console.log("\nsamples:");
for (let i = 0; i < 6; i++) console.log("  " + deriveUsername(randomAddr()));

function chi2(counts: number[], k: number, n: number): number {
  const exp = n / k;
  return counts.reduce((acc, c) => acc + ((c - exp) * (c - exp)) / exp, 0);
}

for (const [label, gen] of [
  ["random  ", randomAddr],
  ["sequence", (i: number) => seqAddr(i + 1)],
] as const) {
  const n = 50_000;
  const a1 = new Map<string, number>();
  const a2 = new Map<string, number>();
  const nn = new Map<string, number>();
  const full = new Map<string, number>();
  let doubled = 0;
  let tooLong = 0;
  for (let i = 0; i < n; i++) {
    const name = deriveUsername((gen as (i: number) => string)(i));
    const [x, y, z] = name.split("-");
    a1.set(x, (a1.get(x) ?? 0) + 1);
    a2.set(y, (a2.get(y) ?? 0) + 1);
    nn.set(z, (nn.get(z) ?? 0) + 1);
    full.set(name, (full.get(name) ?? 0) + 1);
    if (x === y) doubled++;
    if (name.length > USERNAME_MAX - 2) tooLong++;
  }
  const top = [...full.values()].sort((p, q) => q - p)[0];
  console.log(`\n${label}  n=${n}`);
  console.log(`  distinct names        ${full.size}`);
  console.log(`  words used            adj1 ${a1.size}/${A.length}  adj2 ${a2.size}/${A.length}  noun ${nn.size}/${N.length}`);
  console.log(`  chi2  adj1 ${chi2([...a1.values()], A.length, n).toFixed(1)} (df ${A.length - 1})` +
    `   adj2 ${chi2([...a2.values()], A.length, n).toFixed(1)}` +
    `   noun ${chi2([...nn.values()], N.length, n).toFixed(1)} (df ${N.length - 1})`);
  console.log(`  most common name      ${top} (${((top / n) * 100).toFixed(3)}%, uniform ${(n / SPACE).toFixed(2)})`);
  console.log(`  doubled adjective     ${doubled}   <- must be 0`);
  console.log(`  over ${USERNAME_MAX - 2} chars         ${tooLong}   <- must be 0`);
}
