import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { Duplex } from "node:stream";
import test from "node:test";
import { assessAudit, verifyPicomatch } from "./audit-dependencies.mjs";

const id = "GHSA-fc5q-39xc-vjpf";
const finding = {
  github_advisory_id: id,
  module_name: "picomatch",
  severity: "high",
  findings: [{ version: "4.0.7", paths: [".>tool>picomatch"] }],
};
const report = (...items) => ({
  advisories: Object.fromEntries(items.map((item, index) => [index, item])),
  metadata: { vulnerabilities: { low: 0, moderate: 0, high: items.length, critical: 0 } },
});

test("only the verified exact package, version and advisory are locally remediated", () => {
  assert.equal(assessAudit(report(finding), true).remediated.length, 1);
  assert.equal(assessAudit(report(finding), false).blocking.length, 1);
  for (const changed of [
    { github_advisory_id: "GHSA-new-advisory" },
    { module_name: "another-package" },
    { findings: [{ version: "4.0.6" }] },
    { findings: [{ version: "4.0.7" }, { version: "4.0.6" }] },
    { findings: [] },
  ]) {
    assert.equal(assessAudit(report({ ...finding, ...changed }), true).blocking.length, 1);
  }
});

test("new findings retain the configured severity threshold", () => {
  const moderate = { ...finding, github_advisory_id: "new", severity: "moderate" };
  assert.equal(assessAudit(report(finding, moderate), true).blocking.length, 1);
  assert.equal(assessAudit(report(finding, moderate), true, "high").blocking.length, 0);
  assert.equal(assessAudit(report(finding, { ...moderate, severity: "critical" }), true, "high").blocking.length, 1);
});

test("malformed, unavailable and incomplete reports fail closed", () => {
  for (const invalid of [
    null,
    {},
    { error: "registry unavailable" },
    { advisories: [] },
    { ...report(), metadata: { vulnerabilities: { high: 1 } } },
    report({ ...finding, severity: "unknown" }),
  ]) {
    assert.throws(() => assessAudit(invalid, true));
  }
  assert.equal(assessAudit(report(), true).blocking.length, 0);
});

test("installed dependency paths, source bytes and the patch must agree", () => {
  const root = resolve(import.meta.dirname, "..");
  const result = spawnSync("pnpm", ["list", "picomatch", "--depth", "Infinity", "--json"], { cwd: root, encoding: "utf8", timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  const graph = JSON.parse(result.stdout);
  verifyPicomatch(root, graph);
  assert.throws(() => verifyPicomatch(root, []), /graph/);
  assert.throws(() => verifyPicomatch(root, [{}]), /No installed/);

  const fixture = mkdtempSync(join(tmpdir(), "picomatch-remediation-"));
  try {
    for (const file of ["package.json", "pnpm-lock.yaml", "patches"]) cpSync(join(root, file), join(fixture, file), { recursive: true });
    const hash = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).pnpm.patchedDependencies["picomatch@4.0.7"];
    const patch = join(fixture, hash);
    const original = readFileSync(patch);
    writeFileSync(patch, "unreviewed patch");
    assert.throws(() => verifyPicomatch(fixture, graph), /patch changed/);
    writeFileSync(patch, original);

    const lock = readFileSync(join(root, "pnpm-lock.yaml"), "utf8");
    const digest = /picomatch@4\.0\.7:\s+hash: (\w+)/.exec(lock)[1];
    const relative = `node_modules/.pnpm/picomatch@4.0.7_patch_hash=${digest}/node_modules/picomatch`;
    mkdirSync(join(fixture, relative, "lib"), { recursive: true });
    cpSync(join(root, relative), join(fixture, relative), { recursive: true });
    symlinkSync(join(fixture, relative), join(fixture, "node_modules/picomatch"));
    const child = { version: "4.0.7", path: join(fixture, relative) };
    const tree = [{ path: fixture, dependencies: { picomatch: child } }];
    verifyPicomatch(fixture, tree);
    // Use a fresh consumer path: Node caches module resolution within a process.
    const otherConsumer = join(fixture, "other-consumer");
    mkdirSync(join(otherConsumer, "node_modules"), { recursive: true });
    symlinkSync(join(root, relative), join(otherConsumer, "node_modules/picomatch"));
    assert.throws(() => verifyPicomatch(fixture, [{ path: otherConsumer, dependencies: { picomatch: child } }]), /Consumer resolves/);
    writeFileSync(join(fixture, relative, "lib/parse.js"), "unpatched source");
    assert.throws(() => verifyPicomatch(fixture, tree), /source does not match/);
    assert.throws(() => verifyPicomatch(fixture, [{ dependencies: { picomatch: { ...child, version: "4.0.6" } } }]), /Unreviewed/);
    assert.throws(() => verifyPicomatch(fixture, graph), /Unpatched/);
    const config = JSON.parse(readFileSync(join(fixture, "package.json"), "utf8"));
    delete config.pnpm.patchedDependencies;
    writeFileSync(join(fixture, "package.json"), JSON.stringify(config));
    assert.throws(() => verifyPicomatch(fixture, tree), /Missing picomatch/);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});


test("minimatch upgrade preserves Stryker and ESLint matching APIs", async () => {
  const root = resolve(import.meta.dirname, "..");
  const strykerRequire = createRequire(realpathSync(join(root, "node_modules/@stryker-mutator/core/package.json")));
  const { Minimatch } = strykerRequire("minimatch");
  const { FileMatcher } = await import("../node_modules/@stryker-mutator/core/dist/src/config/file-matcher.js");
  assert.equal(new FileMatcher("src/**/*.ts").matches("src/core/state.ts"), true);
  assert.equal(new FileMatcher("src/**/*.ts").matches("tests/state.test.ts"), false);
  assert.equal(new FileMatcher(true).matches(".hidden/file.ts"), true);
  assert.equal(new Minimatch("src/**/*.ts").hasMagic(), true);
  assert.equal(new Minimatch("src/**/*.ts", { dot: true, flipNegate: true, nocase: true }).match("SRC/core", true), true);
  assert.equal(new Minimatch("!src/fixtures/**", { dot: true, flipNegate: true, nocase: true }).negate, true);
  const tsRequire = createRequire(realpathSync(join(root, "node_modules/typescript-eslint/package.json")));
  const estreeRequire = createRequire(tsRequire.resolve("@typescript-eslint/typescript-estree"));
  assert.equal(estreeRequire("minimatch").minimatch(".hidden.ts", "*.ts", { dot: true }), true);
  const { ESLint } = await import("eslint");
  const eslint = new ESLint({ cwd: root });
  assert.equal(await eslint.isPathIgnored(join(root, "src/index.ts")), false);
  assert.equal(await eslint.isPathIgnored(join(root, "node_modules/example/index.js")), true);
});

test("minimatch consumers bound wildcard-row compilation work", () => {
  const root = resolve(import.meta.dirname, "..");
  const eslintRequire = createRequire(realpathSync(join(root, "node_modules/eslint/package.json")));
  const tsRequire = createRequire(realpathSync(join(root, "node_modules/typescript-eslint/package.json")));
  const consumers = [
    createRequire(realpathSync(join(root, "node_modules/@stryker-mutator/core/package.json"))),
    eslintRequire,
    createRequire(eslintRequire.resolve("@eslint/config-array")),
    createRequire(tsRequire.resolve("@typescript-eslint/typescript-estree")),
  ];
  const parts = 1000;
  const cases = [
    { pattern: Array(parts).fill("*").join("/"), path: Array(parts).fill("file").join("/"), rows: 1 },
    { pattern: `{src,tests}/${Array(parts - 1).fill("*").join("/")}`, path: `src/${Array(parts - 1).fill("file").join("/")}`, rows: 2 },
  ];
  for (const consumer of consumers) {
    const { Minimatch } = consumer("minimatch");
    for (const sample of cases) {
      const originalJoin = Array.prototype.join;
      let joinedParts = 0;
      let matcher;
      try {
        // Count work, not elapsed time: a pressured host must not make this flaky.
        Array.prototype.join = function (separator) {
          if (separator === "/") joinedParts += this.length;
          return originalJoin.call(this, separator);
        };
        matcher = new Minimatch(sample.pattern);
      } finally {
        Array.prototype.join = originalJoin;
      }
      assert.ok(joinedParts <= 20 * parts * sample.rows, `quadratic wildcard compilation: ${joinedParts} joined parts`);
      assert.equal(matcher.set.length, sample.rows);
      assert.equal(matcher.match(sample.path), true);
      assert.equal(matcher.match("file"), false);
    }
  }
});

test("minimatch escaped file names do not widen or erase matches", () => {
  const root = resolve(import.meta.dirname, "..");
  const consumer = createRequire(realpathSync(join(root, "node_modules/@stryker-mutator/core/package.json")));
  const { escape, minimatch } = consumer("minimatch");
  for (const literal of ["!secret.txt", "#notes.md"]) {
    const pattern = escape(literal);
    assert.equal(minimatch(literal, pattern), true);
    assert.equal(minimatch("unrelated.txt", pattern), false);
  }
});

test("minimatch consumers resolve the patched cache release and isolate matching options", () => {
  const root = resolve(import.meta.dirname, "..");
  const eslintRequire = createRequire(realpathSync(join(root, "node_modules/eslint/package.json")));
  const tsRequire = createRequire(realpathSync(join(root, "node_modules/typescript-eslint/package.json")));
  const consumers = [
    createRequire(realpathSync(join(root, "node_modules/@stryker-mutator/core/package.json"))),
    eslintRequire,
    createRequire(eslintRequire.resolve("@eslint/config-array")),
    createRequire(tsRequire.resolve("@typescript-eslint/typescript-estree")),
  ];
  for (const consumer of consumers) {
    const version = consumer("minimatch/package.json").version;
    const [major, minor, patch] = version.split(".").map(Number);
    assert.ok(major === 11 && (minor > 0 || patch >= 10), `unpatched minimatch consumer: ${version}`);
    const { minimatch } = consumer("minimatch");
    assert.equal(minimatch("SOURCE.TS", "source.ts", { nocase: true }), true);
    assert.equal(minimatch("SOURCE.TS", "source.ts"), false);
    assert.equal(minimatch("source.ts", "source.ts"), true);
  }
});

test("Lark and Ink websocket consumers terminate bounded automatic pong backlogs", () => {
  const root = resolve(import.meta.dirname, "..");
  for (const name of ["@larksuiteoapi/node-sdk", "ink"]) {
    const consumer = createRequire(realpathSync(join(root, "node_modules", name, "package.json")));
    const WebSocket = consumer("ws");
    // Withhold transport write callbacks to model a peer that stops reading.
    const socket = new Duplex({ read() {}, write() {} });
    const ws = new WebSocket(null, undefined, { autoPong: true, maxPendingAutoPongs: 2 });
    ws.on("error", () => {});
    try {
      ws.setSocket(socket, Buffer.alloc(0), { allowSynchronousEvents: true });
      const ping = Buffer.from([0x89, 0x80, 0, 0, 0, 0]);
      socket.emit("data", ping);
      socket.emit("data", ping);
      assert.equal(socket.destroyed, false);
      socket.emit("data", ping);
      assert.equal(socket.destroyed, true, `${name} retained an unbounded automatic pong backlog`);
    } finally {
      socket.destroy();
    }
  }
});

test("cross-spawn consumers resolve the patched release and preserve literal arguments", async () => {
  const root = resolve(import.meta.dirname, "..");
  const strykerRequire = createRequire(realpathSync(join(root, "node_modules/@stryker-mutator/core/package.json")));
  const consumers = [
    createRequire(realpathSync(join(root, "node_modules/@modelcontextprotocol/sdk/package.json"))),
    createRequire(realpathSync(join(root, "node_modules/eslint/package.json"))),
    createRequire(strykerRequire.resolve("execa")),
  ];
  const args = ["space separated", "quotes\" and & metacharacters", "Unicode: 世界"];
  for (const consumer of consumers) {
    assert.match(consumer("cross-spawn/package.json").version, /^7\.[1-9]\d*\.\d+$/);
    const spawn = consumer("cross-spawn");
    const commandArgs = ["-e", "process.stdout.write(JSON.stringify(process.argv.slice(1)))", "--", ...args];
    const sync = spawn.sync(process.execPath, commandArgs, { encoding: "utf8", timeout: 5000 });
    assert.equal(sync.status, 0, sync.stderr);
    assert.deepEqual(JSON.parse(sync.stdout), args);
    const output = await new Promise((resolveOutput, reject) => {
      const child = spawn(process.execPath, commandArgs, { timeout: 5000 });
      let stdout = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => { stdout += chunk; });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) resolveOutput(stdout);
        else reject(new Error(`cross-spawn exited with ${code}`));
      });
    });
    assert.deepEqual(JSON.parse(output), args);
  }
});
