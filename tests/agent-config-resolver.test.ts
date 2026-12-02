import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/shared/utils/logger.js", () => {
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: log, createLogger: () => log };
});

import {
  createConfigResolver,
  createExecProbe,
  findAgentPid,
  parseApiInfo,
  parseClaudeConfigDir,
  type ResolverProbe,
} from "../src/core/agents/agent-config-resolver.js";
import { isClaudeProcess } from "../src/core/agents/claude/claude-process.js";
import { selectIntrospector } from "../src/core/platform/introspector.js";

describe("parseApiInfo", () => {
  it("reports api mode + base url when an auth token is set (and never the token)", () => {
    const env =
      "claude --flag ANTHROPIC_BASE_URL=https://api.minimaxi.com/anthropic ANTHROPIC_AUTH_TOKEN=sk-secret PWD=/y";
    const info = parseApiInfo(env);
    expect(info).toEqual({ baseUrl: "https://api.minimaxi.com/anthropic", mode: "api" });
    expect(JSON.stringify(info)).not.toContain("sk-secret");
  });

  it("reports api mode for ANTHROPIC_API_KEY", () => {
    expect(parseApiInfo("claude ANTHROPIC_API_KEY=sk-x").mode).toBe("api");
  });

  it("reports subscription mode (no key) with null base url by default", () => {
    expect(parseApiInfo("claude --dangerously-skip-permissions")).toEqual({
      baseUrl: null,
      mode: "subscription",
    });
  });
});

describe("parseClaudeConfigDir", () => {
  it("extracts CLAUDE_CONFIG_DIR from ps eww output", () => {
    const out =
      "/Users/x/.local/bin/claude --flag PATH=/a:/b CLAUDE_CONFIG_DIR=/Users/x/.claude-stella PWD=/y";
    expect(parseClaudeConfigDir(out)).toBe("/Users/x/.claude-stella");
  });

  it("returns null when the variable is absent (→ caller uses default ~/.claude)", () => {
    expect(parseClaudeConfigDir("/Users/x/.local/bin/claude PATH=/a:/b")).toBeNull();
  });
});

describe("findAgentPid (claude matcher)", () => {
  const BIN = "/Users/x/.local/bin/claude";
  it("finds claude as a direct child of the pane pid", () => {
    const rows = [
      { pid: 100, ppid: 1, command: "-zsh" },
      { pid: 200, ppid: 100, command: `${BIN} --dangerously-skip-permissions` },
    ];
    expect(findAgentPid(rows, 100, isClaudeProcess)).toBe(200);
  });

  it("finds claude as a deeper descendant", () => {
    const rows = [
      { pid: 100, ppid: 1, command: "-zsh" },
      { pid: 150, ppid: 100, command: "node wrapper" },
      { pid: 200, ppid: 150, command: `${BIN} --x` },
    ];
    expect(findAgentPid(rows, 100, isClaudeProcess)).toBe(200);
  });

  it("matches when the pane pid itself is claude", () => {
    const rows = [{ pid: 100, ppid: 1, command: `${BIN} --x` }];
    expect(findAgentPid(rows, 100, isClaudeProcess)).toBe(100);
  });

  it("matches a bare `claude` invocation (e.g. via the claude-stella alias)", () => {
    // claude-stella runs `claude` (bare), so argv[0] is "claude", not the full
    // path the bot's CLAUDE_START_COMMAND uses. Must match by executable name.
    const rows = [
      { pid: 100, ppid: 1, command: "-zsh" },
      { pid: 200, ppid: 100, command: "claude --dangerously-skip-permissions --resume abc" },
    ];
    expect(findAgentPid(rows, 100, isClaudeProcess)).toBe(200);
  });

  it("matches the real `claude` even when the configured launcher is a flavor alias", () => {
    // CLAUDE_START_COMMAND=claude-stella → claudeBin basename "claude-stella", but
    // the alias execs the real binary so the running argv0 is "claude". Must still
    // be found (regression: exact-name match reported a running claude as stopped).
    const rows = [
      { pid: 100, ppid: 1, command: "-zsh" },
      { pid: 200, ppid: 100, command: "claude --dangerously-skip-permissions" },
    ];
    expect(findAgentPid(rows, 100, isClaudeProcess)).toBe(200);
  });

  it("matches a `claude-<flavor>` wrapper binary too", () => {
    const rows = [
      { pid: 100, ppid: 1, command: "-zsh" },
      { pid: 200, ppid: 100, command: "/usr/local/bin/claude-ollama --x" },
    ];
    expect(findAgentPid(rows, 100, isClaudeProcess)).toBe(200);
  });

  it("does not match an unrelated 'claude'-containing path", () => {
    const rows = [
      { pid: 100, ppid: 1, command: "-zsh" },
      { pid: 200, ppid: 100, command: "tail -f /var/log/claude-helper.log" },
    ];
    expect(findAgentPid(rows, 100, isClaudeProcess)).toBeNull();
  });

  it("returns null when no claude runs under the pane (just a shell)", () => {
    const rows = [
      { pid: 100, ppid: 1, command: "-zsh" },
      { pid: 200, ppid: 100, command: "vim file" },
    ];
    expect(findAgentPid(rows, 100, isClaudeProcess)).toBeNull();
  });

  it("does not loop forever on a cyclic process graph (visited guard)", () => {
    // 100 → 200 → 100 forms a cycle; the seen-set must break it and still find
    // claude rather than spinning. Multiple children of one ppid also exercise
    // the sibling-append path.
    const rows = [
      { pid: 100, ppid: 200, command: "-zsh" },
      { pid: 200, ppid: 100, command: "sh" },
      { pid: 300, ppid: 100, command: "noise" },
      { pid: 400, ppid: 200, command: `${BIN} --x` },
    ];
    expect(findAgentPid(rows, 100, isClaudeProcess)).toBe(400);
  });
});

function fakeProbe(overrides: Partial<ResolverProbe> & { time?: { v: number } }): ResolverProbe {
  const t = overrides.time ?? { v: 1000 };
  return {
    panePid: overrides.panePid ?? (async () => 100),
    snapshot:
      overrides.snapshot ?? (async () => [{ pid: 200, ppid: 100, command: "/bin/claude --x" }]),
    readProcEnv: overrides.readProcEnv ?? (async () => "claude CLAUDE_CONFIG_DIR=/root-A"),
    listOpenFiles: overrides.listOpenFiles ?? (async () => []),
    isAlive: overrides.isAlive ?? (async () => true),
    now: overrides.now ?? (() => t.v),
  };
}

const OPTS = { defaultRoot: "/home/.claude", claudeBin: "/bin/claude", ttlMs: 60000 };

describe("createConfigResolver", () => {
  it("resolves and caches the config root from the live claude process", async () => {
    const readProcEnv = vi.fn(async () => "claude CLAUDE_CONFIG_DIR=/root-A");
    const snapshot = vi.fn(async () => [{ pid: 200, ppid: 100, command: "/bin/claude" }]);
    const r = createConfigResolver(fakeProbe({ readProcEnv, snapshot }), OPTS);
    expect(await r.resolveConfigRoot("s")).toBe("/root-A");
    // second call: cheap path — does NOT re-query the process
    expect(await r.resolveConfigRoot("s")).toBe("/root-A");
    expect(readProcEnv).toHaveBeenCalledTimes(1);
    expect(snapshot).toHaveBeenCalledTimes(1);
  });

  it("re-resolves when the cached claude pid is no longer alive (restart)", async () => {
    let alive = true;
    const readProcEnv = vi.fn(async () => "x CLAUDE_CONFIG_DIR=/root-A");
    const r = createConfigResolver(fakeProbe({ readProcEnv, isAlive: async () => alive }), OPTS);
    await r.resolveConfigRoot("s");
    alive = false; // claude restarted → old pid dead
    await r.resolveConfigRoot("s");
    expect(readProcEnv).toHaveBeenCalledTimes(2);
  });

  it("re-resolves after invalidate() even if the pid is still alive (/clear /new)", async () => {
    const readProcEnv = vi.fn(async () => "x CLAUDE_CONFIG_DIR=/root-A");
    const r = createConfigResolver(fakeProbe({ readProcEnv }), OPTS);
    await r.resolveConfigRoot("s");
    r.invalidate("s");
    await r.resolveConfigRoot("s");
    expect(readProcEnv).toHaveBeenCalledTimes(2);
  });

  it("re-resolves once the TTL has expired", async () => {
    const time = { v: 1000 };
    const readProcEnv = vi.fn(async () => "x CLAUDE_CONFIG_DIR=/root-A");
    const r = createConfigResolver(fakeProbe({ readProcEnv, time }), OPTS);
    await r.resolveConfigRoot("s");
    time.v += 60001; // past TTL
    await r.resolveConfigRoot("s");
    expect(readProcEnv).toHaveBeenCalledTimes(2);
  });

  it("falls back to the default root when no claude runs in the pane", async () => {
    const r = createConfigResolver(
      fakeProbe({ snapshot: async () => [{ pid: 200, ppid: 100, command: "-zsh" }] }),
      OPTS,
    );
    expect(await r.resolveConfigRoot("s")).toBe("/home/.claude");
  });

  it("uses the default root when CLAUDE_CONFIG_DIR is unset on the process", async () => {
    const r = createConfigResolver(
      fakeProbe({ readProcEnv: async () => "/bin/claude --x PATH=/a" }),
      OPTS,
    );
    expect(await r.resolveConfigRoot("s")).toBe("/home/.claude");
  });
});

describe("isClaudeRunning (shares the same process-tree scan)", () => {
  it("returns true when a claude process is in the pane tree", async () => {
    const r = createConfigResolver(fakeProbe({}), OPTS);
    expect(await r.isClaudeRunning("s")).toBe(true);
  });

  it("returns false when no claude runs in the pane", async () => {
    const r = createConfigResolver(
      fakeProbe({ snapshot: async () => [{ pid: 200, ppid: 100, command: "-zsh" }] }),
      OPTS,
    );
    expect(await r.isClaudeRunning("s")).toBe(false);
  });

  it("returns false when the pane pid can't be determined", async () => {
    const r = createConfigResolver(fakeProbe({ panePid: async () => null }), OPTS);
    expect(await r.isClaudeRunning("s")).toBe(false);
  });

  it("uses the cheap path: a previously-resolved live pid is reported running without re-scanning", async () => {
    const snapshot = vi.fn(async () => [{ pid: 200, ppid: 100, command: "/bin/claude" }]);
    const r = createConfigResolver(fakeProbe({ snapshot }), OPTS);
    await r.resolveConfigRoot("s"); // warms the cache with pid 200 (1 snapshot)
    expect(await r.isClaudeRunning("s")).toBe(true);
    expect(snapshot).toHaveBeenCalledTimes(1); // cheap path → no extra scan
  });
});

describe("resolveConfigRoot when the pane can't be queried (tmux gone)", () => {
  it("keeps the last known root once one was resolved", async () => {
    let paneGone = false;
    let alive = true;
    const r = createConfigResolver(
      fakeProbe({
        panePid: async () => (paneGone ? null : 100),
        isAlive: async () => alive,
      }),
      OPTS,
    );
    expect(await r.resolveConfigRoot("s")).toBe("/root-A");
    paneGone = true;
    alive = false; // cheap path misses → re-scan → pane unqueryable
    expect(await r.resolveConfigRoot("s")).toBe("/root-A"); // last known, not default
  });

  it("falls back to the default root when nothing was ever resolved", async () => {
    const r = createConfigResolver(fakeProbe({ panePid: async () => null }), OPTS);
    expect(await r.resolveConfigRoot("s")).toBe("/home/.claude");
  });
});

describe("resolveApiInfo", () => {
  it("returns the api info of the running claude (cheap path reuses cached pid)", async () => {
    const readProcEnv = vi.fn(
      async () => "claude ANTHROPIC_BASE_URL=https://api.example.com ANTHROPIC_API_KEY=sk-x",
    );
    const snapshot = vi.fn(async () => [{ pid: 200, ppid: 100, command: "/bin/claude" }]);
    const r = createConfigResolver(fakeProbe({ readProcEnv, snapshot }), OPTS);
    await r.resolveConfigRoot("s"); // warm the cache with the live pid (1 snapshot)
    const info = await r.resolveApiInfo?.("s");
    expect(info).toEqual({ baseUrl: "https://api.example.com", mode: "api" });
    expect(snapshot).toHaveBeenCalledTimes(1); // cheap path: no extra scan
  });

  it("scans the pane when nothing is cached and reports subscription mode", async () => {
    const readProcEnv = vi.fn(async () => "claude --dangerously-skip-permissions");
    const r = createConfigResolver(fakeProbe({ readProcEnv }), OPTS);
    expect(await r.resolveApiInfo?.("s")).toEqual({ baseUrl: null, mode: "subscription" });
  });

  it("returns null when no claude runs in the pane", async () => {
    const r = createConfigResolver(
      fakeProbe({ snapshot: async () => [{ pid: 200, ppid: 100, command: "-zsh" }] }),
      OPTS,
    );
    expect(await r.resolveApiInfo?.("s")).toBeNull();
  });

  it("returns null when the pane pid can't be determined", async () => {
    const r = createConfigResolver(fakeProbe({ panePid: async () => null }), OPTS);
    expect(await r.resolveApiInfo?.("s")).toBeNull();
  });
});

describe("detectAgentKind (inspects the live process)", () => {
  it("returns 'codex' when a codex process runs in the pane tree", async () => {
    const r = createConfigResolver(
      fakeProbe({ snapshot: async () => [{ pid: 200, ppid: 100, command: "/bin/codex --x" }] }),
      OPTS,
    );
    expect(await r.detectAgentKind?.("s")).toBe("codex");
  });

  it("returns 'claude' when a claude process runs in the pane tree", async () => {
    const r = createConfigResolver(
      fakeProbe({ snapshot: async () => [{ pid: 200, ppid: 100, command: "/bin/claude --x" }] }),
      OPTS,
    );
    expect(await r.detectAgentKind?.("s")).toBe("claude");
  });

  it("returns null when neither agent runs in the pane", async () => {
    const r = createConfigResolver(
      fakeProbe({ snapshot: async () => [{ pid: 200, ppid: 100, command: "-zsh" }] }),
      OPTS,
    );
    expect(await r.detectAgentKind?.("s")).toBeNull();
  });

  it("returns null when the pane pid can't be determined", async () => {
    const r = createConfigResolver(fakeProbe({ panePid: async () => null }), OPTS);
    expect(await r.detectAgentKind?.("s")).toBeNull();
  });
});

describe("createExecProbe composition", () => {
  it("delegates snapshot/readProcEnv to the injected introspector", async () => {
    const intro = {
      snapshot: async () => [{ pid: 1, ppid: 0, command: "init" }],
      readProcEnv: async (pid: number) => `PID=${pid} CLAUDE_CONFIG_DIR=/tmp/cfg`,
      listOpenFiles: async () => [],
      cwdOf: async () => null,
      ttyOf: async () => null,
    };
    const probe = createExecProbe(intro);
    expect(await probe.snapshot()).toEqual([{ pid: 1, ppid: 0, command: "init" }]);
    expect(await probe.readProcEnv(42)).toContain("CLAUDE_CONFIG_DIR=/tmp/cfg");
    expect(typeof probe.now()).toBe("number");
  });

  it("defaults to the platform-selected introspector", () => {
    expect(selectIntrospector()).toBeDefined();
    expect(createExecProbe()).toHaveProperty("snapshot");
  });
});

describe("createExecProbe (real ps / tmux / kill smoke tests)", () => {
  it("isAlive: true for our own pid, false for a nonexistent pid", async () => {
    const probe = createExecProbe();
    expect(await probe.isAlive(process.pid)).toBe(true);
    // PID far above any real allocation on macOS/Linux test machines.
    expect(await probe.isAlive(2 ** 22 + 12345)).toBe(false);
  });

  it("snapshot: parses real ps output and includes this process", async () => {
    const probe = createExecProbe();
    const rows = await probe.snapshot();
    const self = rows.find((r) => r.pid === process.pid);
    expect(self).toBeDefined();
    expect(self?.ppid).toBeGreaterThan(0);
    expect(self?.command).toContain("node");
  });

  it("readProcEnv: returns the command line of a live pid", async () => {
    const probe = createExecProbe();
    expect(await probe.readProcEnv(process.pid)).toContain("node");
  });

  it("panePid: null for a session that doesn't exist (or tmux missing)", async () => {
    const probe = createExecProbe();
    expect(await probe.panePid("tcb-test-no-such-session-xyz")).toBeNull();
  });
});

describe("managed fresh transcript identity", () => {
  it.each(["claude", "codex"])(
    "resolves one %s transcript held by duplicate descriptors",
    async (kind) => {
      const id = "12345678-1234-1234-1234-123456789abc";
      const path =
        kind === "claude"
          ? `/synthetic/projects/-tmp/${id}.jsonl`
          : `/synthetic/sessions/rollout-test-${id}.jsonl`;
      const r = createConfigResolver(
        fakeProbe({
          snapshot: async () => [{ pid: 200, ppid: 100, command: `/bin/${kind}` }],
          listOpenFiles: async () => [path, path],
        }),
        OPTS,
      );
      expect(await r.resolveLiveAgentIdentity?.("s")).toEqual({
        kind,
        agentPid: 200,
        transcript: { path, sessionId: id, agentPid: 200 },
      });
    },
  );

  it.each(["claude", "codex"])(
    "rejects distinct %s transcript paths even when descriptors repeat",
    async (kind) => {
      const paths = [
        "12345678-1234-1234-1234-123456789abc",
        "87654321-1234-1234-1234-123456789abc",
      ].map((id) =>
        kind === "claude"
          ? `/synthetic/projects/-tmp/${id}.jsonl`
          : `/synthetic/sessions/rollout-test-${id}.jsonl`,
      );
      const r = createConfigResolver(
        fakeProbe({
          snapshot: async () => [{ pid: 200, ppid: 100, command: `/bin/${kind}` }],
          listOpenFiles: async () => [...paths, ...paths],
        }),
        OPTS,
      );
      expect(await r.resolveLiveAgentIdentity?.("s")).toBeNull();
    },
  );

  it.each(["pane-unavailable", "ambiguous-transcripts", "probe-failed"] as const)(
    "reports sanitized %s evidence without changing identity refusal",
    async (reason) => {
      const onFailure = vi.fn();
      const failure = new Error("private process data /private/secret token=hidden");
      const r = createConfigResolver(
        fakeProbe({
          panePid: async () => (reason === "pane-unavailable" ? null : 100),
          snapshot: async () => [{ pid: 200, ppid: 100, command: "/bin/codex" }],
          listOpenFiles: async () => {
            if (reason === "probe-failed") throw failure;
            return ["/private/rollout-a.jsonl", "/private/rollout-b.jsonl"];
          },
        }),
        OPTS,
      );
      const result = r.resolveLiveAgentIdentity?.("s", { onFailure });
      if (reason === "probe-failed") await expect(result).rejects.toBe(failure);
      else expect(await result).toBeNull();
      expect(onFailure).toHaveBeenCalledExactlyOnceWith(reason);
      expect(JSON.stringify(onFailure.mock.calls)).not.toContain("private");
    },
  );

  it("does not let a diagnostic observer override identity refusal", async () => {
    const r = createConfigResolver(fakeProbe({ panePid: async () => null }), OPTS);
    expect(
      await r.resolveLiveAgentIdentity?.("s", {
        onFailure: () => {
          throw new Error("observer failed");
        },
      }),
    ).toBeNull();
  });

  it("bypasses cached null, process TTL and pane/snapshot coalescing only when requested", async () => {
    let pid = 200;
    let files: string[] = [];
    const panePid = vi.fn(async () => 100);
    const snapshot = vi.fn(async () => [{ pid, ppid: 100, command: "/bin/claude" }]);
    const listOpenFiles = vi.fn(async () => files);
    const r = createConfigResolver(fakeProbe({ panePid, snapshot, listOpenFiles }), OPTS);
    expect(await r.resolveLiveTranscript?.("s")).toBeNull();
    pid = 300;
    files = ["/tmp/.claude/projects/-tmp/12345678-1234-1234-1234-123456789abc.jsonl"];
    expect(await r.resolveLiveTranscript?.("s")).toBeNull();
    const read = r.resolveLiveTranscript as (
      session: string,
      options: { fresh: true },
    ) => Promise<unknown>;
    expect(await read("s", { fresh: true })).toMatchObject({ agentPid: 300, path: files[0] });
    expect(snapshot).toHaveBeenCalledTimes(2);
    expect(panePid).toHaveBeenCalledTimes(2);
    expect(listOpenFiles).toHaveBeenLastCalledWith(300);
  });
});

describe("managed Codex subagent rollout identity", () => {
  it.each([
    "linked",
    "nested",
    "foreign",
    "second-root",
    "malformed",
    "wrong-id",
    "cycle",
    "mixed",
    "too-many",
    "unreadable",
  ])("handles %s open descendants without guessing by mtime", async (scenario) => {
    const dir = await mkdtemp(join(tmpdir(), "codex-managed-"));
    try {
      const sessions = join(dir, "sessions");
      await mkdir(sessions);
      const root = "00000000-0000-4000-8000-000000000001";
      const child = "00000000-0000-4000-8000-000000000002";
      const grandchild = "00000000-0000-4000-8000-000000000003";
      const file = (id: string) => join(sessions, `rollout-example-${id}.jsonl`);
      const header = (id: string, source: unknown) =>
        `${JSON.stringify({ type: "session_meta", payload: { id, source } })}\n`;
      const source = (parent: string) => ({
        subagent: { thread_spawn: { parent_thread_id: parent } },
      });
      await writeFile(file(root), header(root, "cli"));
      await writeFile(
        file(child),
        scenario === "malformed"
          ? "{}\n"
          : header(
              scenario === "wrong-id" ? grandchild : child,
              scenario === "second-root"
                ? "cli"
                : source(scenario === "foreign" ? grandchild : scenario === "cycle" ? child : root),
            ),
      );
      const files = [file(child), file(root)];
      if (scenario === "mixed") files.push(join(dir, "projects", "other.jsonl"));
      if (scenario === "unreadable") files.push(file("00000000-0000-4000-8000-000000000004"));
      if (scenario === "too-many")
        for (let index = 0; index < 65; index++)
          files.push(file(`10000000-0000-4000-8000-${String(index).padStart(12, "0")}`));
      if (scenario === "nested") {
        await writeFile(file(grandchild), header(grandchild, source(child)));
        files.unshift(file(grandchild));
      }
      const resolver = createConfigResolver(
        fakeProbe({
          snapshot: async () => [
            { pid: 100, ppid: 1, command: "zsh" },
            { pid: 200, ppid: 100, command: "codex" },
          ],
          listOpenFiles: async () => files,
        }),
        OPTS,
      );
      const failure = vi.fn();
      const identity = await resolver.resolveLiveAgentIdentity?.("s", { onFailure: failure });
      if (scenario === "linked" || scenario === "nested") {
        expect(identity).toMatchObject({
          kind: "codex",
          agentPid: 200,
          transcript: { path: file(root), sessionId: root },
        });
        expect(failure).not.toHaveBeenCalled();
      } else {
        expect(identity).toBeNull();
        expect(failure).toHaveBeenCalledWith("ambiguous-transcripts");
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
