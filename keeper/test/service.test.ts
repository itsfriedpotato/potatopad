import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { fileURLToPath } from "node:url";
import { mkdtempSync, existsSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { superviseServices } from "../src/core/supervisor/service.ts";

async function until(check: () => boolean) {
  const deadline = Date.now() + 5_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("child deadline exceeded");
    await delay(10);
  }
}
function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

test("three actual local children: holder SIGKILL preserves crank/API; abort reaps all", async () => {
  console.log("population: 3 actual local Node children; Railway deployments: 0 (none attempted)");
  const controller = new AbortController();
  const starts = new Map<string, number[]>();
  const running = superviseServices(["crank", "api", "holder"].map(name => ({
    name, args: ["-e", "setInterval(() => {}, 1000)"],
  })), {
    signal: controller.signal, restartMs: 10, stopMs: 100,
    onSpawn(name, pid) { starts.set(name, [...(starts.get(name) ?? []), pid]); },
  });
  try {
    await until(() => starts.get("crank")?.length === 1 && starts.get("api")?.length === 1 && starts.get("holder")?.length === 1);
    const original = starts.get("holder")![0]!;
    const crank = starts.get("crank")![0]!;
    const sibling = starts.get("api")![0]!;
    process.kill(original, "SIGKILL");
    await until(() => starts.get("holder")?.length === 2);
    assert.notEqual(starts.get("holder")![1], original);
    assert.deepEqual(starts.get("crank"), [crank]);
    assert.ok(alive(crank));
    assert.deepEqual(starts.get("api"), [sibling]);
    assert.ok(alive(sibling));
    assert.equal(alive(original), false);
  } finally { controller.abort(); await running; }
  const count = [...starts.values()].flat().length;
  await delay(50);
  assert.equal([...starts.values()].flat().length, count);
  for (const pid of [...starts.values()].flat()) assert.equal(alive(pid), false);
});

test("clean exits restart and shutdown interrupts backoff", async () => {
  const controller = new AbortController();
  let starts = 0;
  const running = superviseServices([{ name: "clean", args: ["-e", "process.exit(0)"] }], {
    signal: controller.signal, restartMs: 10,
    onSpawn() { starts++; },
  });
  try { await until(() => starts >= 2); }
  finally { controller.abort(); await running; }
  const stopped = starts;
  await delay(50);
  assert.equal(starts, stopped);
});

test("pre-aborted service starts nothing; duplicate names refuse", async () => {
  let starts = 0;
  await superviseServices([{ name: "api", args: ["-e", "throw Error('unexpected')"] }], {
    signal: AbortSignal.abort(), onSpawn() { starts++; },
  });
  assert.equal(starts, 0);
  await assert.rejects(superviseServices([{ name: "api", args: [] }, { name: "api", args: [] }], {
    signal: AbortSignal.abort(),
  }), /Duplicate/);
});


test("shutdown forcibly reaps a child that ignores SIGTERM", async () => {
  const directory = mkdtempSync(join(tmpdir(), "argus-service-"));
  const ready = join(directory, "ready");
  const controller = new AbortController();
  let pid = 0;
  const running = superviseServices([{ name: "stubborn", args: ["-e",
    "process.on('SIGTERM',()=>{});require('node:fs').writeFileSync(process.env.READY,'ready');setInterval(()=>{},1000)",
  ] }], {
    signal: controller.signal, env: { ...process.env, READY: ready }, stopMs: 30,
    onSpawn(_name, childPid) { pid = childPid; },
  });
  try {
    await until(() => existsSync(ready));
    assert.ok(pid > 0 && alive(pid));
    controller.abort();
    await running;
    assert.equal(alive(pid), false);
  } finally {
    controller.abort();
    await running;
    rmSync(directory, { recursive: true, force: true });
  }
});


test("production argv is fixed to crank/API and optional holder/ledger entrypoints, never passwords", () => {
  const entry = fileURLToPath(new URL("../src/processes/service.ts", import.meta.url));
  const source = ts.createSourceFile(entry, readFileSync(entry, "utf8"), ts.ScriptTarget.Latest, true);
  const calls: ts.CallExpression[] = [], declarations: ts.VariableDeclaration[] = [], pushes: ts.CallExpression[] = [];
  const walk = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(source) === "superviseServices") calls.push(node);
    if (ts.isCallExpression(node) && node.expression.getText(source) === "children.push") pushes.push(node);
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === "children") declarations.push(node);
    ts.forEachChild(node, walk);
  };
  walk(source);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.arguments.length, 2);
  assert.equal(calls[0]!.arguments[0]!.getText(source), "children");
  // Day-one D1 item 10: stopMs carries the Railway drain grace (derived from RAILWAY_DEPLOYMENT_DRAINING_SECONDS); no secrets.
  assert.equal(calls[0]!.arguments[1]!.getText(source), "{ signal: controller.signal, stopMs: drainStopMs(process.env) }");
  assert.equal(declarations.length, 1);
  const initial = declarations[0]!.initializer!;
  assert.ok(ts.isArrayLiteralExpression(initial));
  assert.equal(initial.elements.length, 2);
  assert.equal(pushes.length, 2);
  for (const [i, field] of ["holderFile", "ledgerFile"].entries()) {
    assert.equal(pushes[i]!.arguments.length, 1);
    const statement = pushes[i]!.parent.parent.parent;
    assert.ok(ts.isIfStatement(statement));
    assert.equal(statement.expression.getText(source), "config." + field);
  }
  const children: ts.Expression[] = [...initial.elements, ...pushes.map(p => p.arguments[0]!)];
  for (const [index, name] of ["crank", "api", "holder", "ledger"].entries()) {
    const child: ts.Expression = children[index]!;
    assert.ok(ts.isObjectLiteralExpression(child));
    assert.equal(child.properties.length, 3);
    const [label, args, env] = child.properties;
    assert.ok(label && ts.isPropertyAssignment(label));
    assert.equal(label.name.getText(source), "name");
    assert.ok(ts.isStringLiteral(label.initializer));
    assert.equal(label.initializer.text, name);
    assert.ok(args && ts.isPropertyAssignment(args));
    assert.equal(args.name.getText(source), "args");
    assert.ok(ts.isArrayLiteralExpression(args.initializer));
    assert.equal(args.initializer.elements.length, 1);
    assert.equal(args.initializer.elements[0]!.getText(source), `fileURLToPath(new URL("./${name}.ts", import.meta.url))`);
    assert.ok(env && ts.isPropertyAssignment(env));
    assert.equal(env.name.getText(source), "env");
    assert.equal(env.initializer.getText(source), `childEnvironment("${name}", process.env)`);
  }
  const core = fileURLToPath(new URL("../src/core/supervisor/service.ts", import.meta.url));
  const coreSource = ts.createSourceFile(core, readFileSync(core, "utf8"), ts.ScriptTarget.Latest, true);
  const spawns: ts.CallExpression[] = [];
  const inspect = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(coreSource) === "spawn") spawns.push(node);
    ts.forEachChild(node, inspect);
  };
  inspect(coreSource);
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0]!.arguments[0]!.getText(coreSource), "process.execPath");
  assert.equal(spawns[0]!.arguments[1]!.getText(coreSource), "definition.args");
  assert.match(spawns[0]!.arguments[2]!.getText(coreSource), /shell:\s*false/);
});
