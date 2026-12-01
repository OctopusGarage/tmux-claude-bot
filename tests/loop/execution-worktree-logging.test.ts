import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoopGitInvocation, LoopRunCommandResult } from "../../src/core/loop/run.js";

const log = vi.hoisted(() => ({
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock("../../src/shared/utils/logger.js", () => ({
  createLogger: () => log,
  logger: log,
}));

const originalStateDir = process.env.TCB_STATE_DIR;
let stateDir: string;

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  stateDir = mkdtempSync(join(tmpdir(), "tcb-loop-worktree-logging-"));
  process.env.TCB_STATE_DIR = stateDir;
});

afterEach(() => {
  vi.useRealTimers();
  if (originalStateDir === undefined) delete process.env.TCB_STATE_DIR;
  else process.env.TCB_STATE_DIR = originalStateDir;
  rmSync(stateDir, { recursive: true, force: true });
});

describe("loop execution worktree cleanup logging", () => {
  it("bounds protected-branch warnings across stale paths while retaining every refusal", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const { cleanupLoopExecutionWorktree } = await import(
      "../../src/core/loop/execution-worktree.js"
    );
    const runGit = vi.fn((): LoopRunCommandResult => ({ status: 0, stdout: "", stderr: "" }));
    const refuse = (id: string) =>
      cleanupLoopExecutionWorktree({
        worktree: join(stateDir, "loop-worktrees", "hub", id),
        expectedBranch: `eval/protected/${id}`,
        runGit,
      });

    for (let index = 0; index < 20; index += 1) expect(refuse(`run-${index}`)).toBe(false);
    expect(runGit).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.debug).toHaveBeenCalledTimes(19);
    expect(log.debug).toHaveBeenLastCalledWith(
      "loop refused to remove an unexpected local branch",
      expect.objectContaining({
        data: expect.objectContaining({
          branch: "eval/protected/run-19",
          worktree: join(stateDir, "loop-worktrees", "hub", "run-19"),
          coalesced: true,
        }),
      }),
    );

    vi.advanceTimersByTime(60 * 60_000);
    expect(refuse("next-hour")).toBe(false);
    expect(log.warn).toHaveBeenCalledTimes(2);
    expect(log.warn).toHaveBeenLastCalledWith(
      "loop refused to remove an unexpected local branch",
      expect.objectContaining({ data: expect.objectContaining({ repeatedSinceLastWarning: 19 }) }),
    );
    expect(runGit).not.toHaveBeenCalled();
  });

  it("coalesces repeated non-worktree cleanup refusals", async () => {
    const { cleanupLoopExecutionWorktree } = await import(
      "../../src/core/loop/execution-worktree.js"
    );
    const first = join(stateDir, "loop-worktrees", "hub", "first-stale-run");
    const second = join(stateDir, "loop-worktrees", "hub", "second-stale-run");
    mkdirSync(first, { recursive: true });
    mkdirSync(second, { recursive: true });
    const runGit = (): LoopRunCommandResult => ({
      status: 0,
      stdout: `${stateDir}\n`,
      stderr: "",
    });

    expect(cleanupLoopExecutionWorktree({ worktree: first, runGit })).toBe(false);
    expect(cleanupLoopExecutionWorktree({ worktree: second, runGit })).toBe(false);

    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.debug).toHaveBeenCalledWith(
      "loop refused to remove path that is not the expected git worktree",
      expect.objectContaining({
        data: expect.objectContaining({ worktree: second, coalesced: true }),
      }),
    );
  });

  it("keeps already-reconciled missing worktree cleanup out of info logs", async () => {
    const { cleanupLoopExecutionWorktree } = await import(
      "../../src/core/loop/execution-worktree.js"
    );
    const sourceWorktree = join(stateDir, "source");
    const worktree = join(stateDir, "loop-worktrees", "hub", "completed-run");
    const branch = "loop/hub/architecture/completed-run";
    mkdirSync(sourceWorktree, { recursive: true });

    const runGit = (invocation: LoopGitInvocation): LoopRunCommandResult => {
      if (invocation.args.join(" ") === "rev-parse --show-toplevel") {
        return { status: 0, stdout: `${sourceWorktree}\n`, stderr: "" };
      }
      if (invocation.args.join(" ") === "worktree list --porcelain") {
        return {
          status: 0,
          stdout: `worktree ${sourceWorktree}\nbranch refs/heads/dev\n`,
          stderr: "",
        };
      }
      return { status: 1, stdout: "", stderr: "" };
    };

    expect(
      cleanupLoopExecutionWorktree({ worktree, sourceWorktree, expectedBranch: branch, runGit }),
    ).toBe(true);

    expect(log.info).not.toHaveBeenCalledWith(
      "loop missing worktree registration is already reconciled",
      expect.anything(),
    );
    expect(log.debug).toHaveBeenCalledWith(
      "loop missing worktree registration is already reconciled",
      expect.anything(),
    );
  });
});
