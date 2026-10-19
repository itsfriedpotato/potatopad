/** P9 audit round 3, run B6 (R3: AF-113 to AF-116 on portal9/audit-final-1-keeper at c10cc6c6). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('..', import.meta.url));
const DOCKERFILES = ['deploy/Dockerfile', 'deploy/Dockerfile.railway'];

// ---------------------------------------------------------------- AF-113 (R3 High): the image ships every file its scripts import

/** Every COPY in a Dockerfile as [sources, destination], context-relative (the build context is keeper/). */
function copies(dockerfile: string): [string[], string][] {
    return readFileSync(join(root, dockerfile), 'utf8').split('\n').filter(l => l.startsWith('COPY ')).map(l => {
        const parts = l.split(/\s+/).slice(1);
        return [parts.slice(0, -1), parts.at(-1)!];
    });
}

/** The relative and bare specifiers a TypeScript file imports (static, re-export and dynamic forms). */
function specifiers(file: string): string[] {
    const text = readFileSync(file, 'utf8');
    return [...text.matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)]
        .map(m => m[1] ?? m[2] ?? m[3]!);
}

/** A directory holding exactly what a Dockerfile copies (minus `omit`), laid out as the image's /app; node_modules linked. */
function stage(dockerfile: string, omit?: string): string {
    const app = mkdtempSync(join(tmpdir(), 'gk-image-'));
    for (const [from, to] of copies(dockerfile)) for (const src of from) {
        if (src === omit) continue;
        // `COPY a b ./x/` puts each file in x/; `COPY src ./src` copies the directory's contents to ./src.
        const dest = to.endsWith('/') ? join(app, to, src.split('/').at(-1)!) : join(app, to);
        mkdirSync(dirname(dest), { recursive: true });
        cpSync(join(root, src), dest, { recursive: true });
    }
    symlinkSync(join(root, 'node_modules'), join(app, 'node_modules'), 'dir');
    return app;
}

/** deploy/image-check.mts with the staged tree as the working directory, as deploy/image-test.sh runs it in /app. */
const imageCheck = (app: string) => spawnSync(process.execPath, [join(root, 'deploy', 'image-check.mts')],
    { cwd: app, encoding: 'utf8', timeout: 120_000, env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1' } });

test('AF-113 (R3): both Dockerfiles copy the same scripts, and every file those scripts import is in the image', () => {
    const deps = Object.keys((JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies);
    const lists = DOCKERFILES.map(f => copies(f).find(([, to]) => to === './scripts/')![0].sort());
    assert.deepEqual(lists[0], lists[1], 'the two Dockerfiles ship the same scripts');
    for (const dockerfile of DOCKERFILES) {
        const dirs = copies(dockerfile).filter(([, to]) => to !== './scripts/' && to !== './').flatMap(([from]) => from);
        assert.deepEqual(dirs.sort(), ['abi', 'migrations', 'src'], dockerfile);
        const shipped = new Set(copies(dockerfile).find(([, to]) => to === './scripts/')![0]);
        const seen = new Set<string>();
        const walk = (file: string, from: string) => {
            const rel = relative(root, file);
            if (seen.has(rel)) return;
            seen.add(rel);
            assert.ok(existsSync(file), `${dockerfile}: ${from} imports ${rel}, which does not exist`);
            const inImage = rel.startsWith('src/') || rel.startsWith('abi/') || rel.startsWith('migrations/') || shipped.has(rel);
            assert.ok(inImage, `${dockerfile}: ${from} imports ${rel}, which the image does not copy`);
            if (!file.endsWith('.ts')) return;
            for (const spec of specifiers(file)) {
                if (spec.startsWith('.')) walk(resolve(dirname(file), spec), rel);
                else if (!spec.startsWith('node:')) {
                    const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]!;
                    assert.ok(deps.includes(pkg), `${dockerfile}: ${rel} imports ${spec}, not a runtime dependency (npm ci --omit=dev)`);
                }
            }
        };
        for (const script of shipped) walk(join(root, script), dockerfile);
        assert.ok(shipped.has('scripts/rpc-env.ts'), `${dockerfile}: rpc-env.ts (AF-113)`);
    }
});

test('AF-113 (R3): the image check, replayed on a directory holding exactly what each Dockerfile copies, passes', () => {
    // The same check deploy/image-test.sh runs inside the built image, here without Docker: the staged tree is /app.
    for (const dockerfile of DOCKERFILES) {
        const app = stage(dockerfile);
        try {
            const r = imageCheck(app);
            assert.equal(r.status, 0, `${dockerfile}: ${r.stdout}\n${r.stderr}`);
            assert.match(r.stdout, /image check passed: 11 scripts imported, 9 commands started/);
            for (const s of ['probe', 'finality-probe', 'cutover-compare']) assert.match(r.stdout, new RegExp(`--help ok: scripts/${s}\\.ts`));
        } finally { rmSync(app, { recursive: true, force: true }); }
    }
});

test('AF-113 (R3): without rpc-env.ts the image check fails, naming the three commands that import it', () => {
    const app = stage('deploy/Dockerfile.railway', 'scripts/rpc-env.ts');
    try {
        const r = imageCheck(app);
        assert.equal(r.status, 1);
        for (const s of ['probe', 'finality-probe', 'cutover-compare']) assert.match(r.stderr, new RegExp(`FAIL scripts/${s}\\.ts: import failed`));
    } finally { rmSync(app, { recursive: true, force: true }); }
});

test('AF-113 (R3): the CI image job builds both Dockerfiles and runs the image test against both', () => {
    const ci = readFileSync(join(root, '..', '.github', 'workflows', 'keeper.yml'), 'utf8');
    assert.match(ci, /docker build --file deploy\/Dockerfile --tag "\$IMAGE_PLAIN"/);
    assert.match(ci, /run: keeper\/deploy\/image-test\.sh "\$IMAGE" "\$IMAGE_PLAIN"/);
    assert.ok(!/for s in handoff-check lane-resume/.test(ci), 'the hardcoded --help loop is replaced');
});

// ---------------------------------------------------------------- AF-114 (R3): the drpc endpoint is retired

test('AF-114 (R3): rpc.drpc.mainnet.arc.io is off the allowlist and named by no help text, example or script default', async () => {
    const { OFFICIAL_ARC_RPC_HOSTS, rpcHostProblems, isBareOfficialRpcUrl } = await import('../src/core/config/index.ts');
    const { allowedRpcUrls } = await import('../scripts/rpc-env.ts');
    const { OFFICIAL_RPCS } = await import('../scripts/p8-protocol-fees.ts');
    assert.deepEqual([...OFFICIAL_ARC_RPC_HOSTS], ['rpc.mainnet.arc.io']);
    assert.deepEqual([...OFFICIAL_RPCS], ['https://rpc.mainnet.arc.io']);
    const DRPC = 'https://rpc.drpc.mainnet.arc.io';
    assert.match(rpcHostProblems([DRPC])[0]!, /endpoint\[0\]: host rpc\.drpc\.mainnet\.arc\.io is not an official Arc host \(rpc\.mainnet\.arc\.io\)/);
    assert.equal(isBareOfficialRpcUrl(DRPC), false, 'so it is registered as a secret like any other URL');
    assert.throws(() => allowedRpcUrls({ KEEPER_RPC_URLS: `https://rpc.mainnet.arc.io,${DRPC}` }), /endpoint\[1\]: host rpc\.drpc\.mainnet\.arc\.io/);
    // The allowlist is rpc.mainnet.arc.io, rpc.paidNodeHosts and loopback IP literals; nothing else names drpc as usable.
    assert.deepEqual(rpcHostProblems(['https://rpc.mainnet.arc.io', 'https://paid-node.example.com/v1/K', 'http://127.0.0.1:8545'], ['paid-node.example.com']), []);
    for (const f of ['src/core/config/index.ts', 'config/keeper.env.example', 'scripts/p8-protocol-fees.ts', 'scripts/probe.ts', 'scripts/finality-probe.ts',
        'scripts/cutover-compare.ts', 'scripts/rpc-env.ts', 'scripts/gk4-fork.ts', 'docs/GK-5_OPERATIONS.md'])
        assert.doesNotMatch(readFileSync(join(root, f), 'utf8'), /https:\/\/rpc\.drpc\.mainnet\.arc\.io|rpc\.drpc\.mainnet\.arc\.io(?!.{0,40}retired)/s, f);
    for (const s of ['probe', 'finality-probe', 'cutover-compare']) {
        const { HELP } = await import(`../scripts/${s}.ts`) as { HELP: string };
        assert.ok(!HELP.includes('https://rpc.drpc'), s);
    }
});
