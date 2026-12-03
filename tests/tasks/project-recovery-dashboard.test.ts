import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
  reconcileProjectRecoveryArtifacts,
  runProjectRecoveryPass,
} from "../../src/core/tasks/project-recovery-service.js";
import {
  InMemoryRepairQueueStore,
  RepairCoordinator,
} from "../../src/core/tasks/repair-coordinator.js";
import type { ScheduledTaskRecord } from "../../src/core/tasks/task-ledger.js";

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

it.each([
  ["pending", "timeout", 0, true],
  ["not-reproducible", "timeout", 0, true],
  ["not-reproducible", "timeout", 2, true],
  ["not-reproducible", "timeout", 3, false],
  ["not-reproducible", "manual", 0, false],
  ["not-reproducible", "unsafe", 0, false],
  ["not-reproducible", "foreign", 0, false],
  ["not-reproducible", "verified", 0, false],
  ["not-reproducible", "committed", 0, false],
  ["not-reproducible", "unrelated-command", 0, false],
  ["not-reproducible", "passed-dashboard", 0, false],
  ["not-reproducible", "live-queue", 0, false],
  ["not-reproducible", "terminal-queue", 0, false],
  ["not-reproducible", "stale-gate", 0, false],
  ["not-reproducible", "review-mismatch", 0, false],
  ["not-reproducible", "missing-workorder", 0, false],
  ["not-reproducible", "custom-closure", 0, false],
  ["not-reproducible", "backoff", 0, false],
] as const)(
  "keeps pre-execution dashboard recovery bounded (%s, %s, attempt %s)",
  async (repairStatus, scenario, attempt, retry) => {
    const root = await mkdtemp(join(tmpdir(), "recovery-dashboard-"));
    roots.push(root);
    vi.stubEnv("TCB_STATE_DIR", root);
    const runDir = join(root, "evidence", "run-1");
    await mkdir(runDir, { recursive: true });
    const summary = {
      status: "blocked",
      projectId: "suite",
      actionsTaken: scenario === "unsafe" ? ["ownership changed"] : [],
      finalVerification: scenario === "verified" ? "passed" : "not-run",
      commits: scenario === "committed" ? ["a".repeat(40)] : [],
      reviewGate: {
        decision: "block",
        deterministicGates: [
          {
            name: "worker-dashboard-validation",
            result: scenario === "passed-dashboard" ? "passed" : "failed",
            command:
              scenario === "unrelated-command"
                ? "pnpm test"
                : "Node spawnSync: tcb dashboard --json",
            evidence: "spawnSync tsx ETIMEDOUT; required worker agent/path validation unavailable",
          },
        ],
      },
    };
    for (const [name, value] of Object.entries({
      "work-order.json": { id: "run-1", projectId: "suite", task: { kind: "bug-fix" } },
      "supervisor-final-summary.json": summary,
      "system-gate.json": {
        accepted: true,
        resultStatus: "blocked",
        workOrderId: scenario === "stale-gate" ? "other-run" : "run-1",
        projectId: scenario === "foreign" ? "other" : "suite",
        supervisorReviewGate: scenario === "review-mismatch" ? {} : summary.reviewGate,
        failures: [],
        ...(scenario === "manual" ? { repairDisposition: "target-or-external-blocker" } : {}),
      },
    })) {
      if (scenario !== "missing-workorder" || name !== "work-order.json")
        await writeFile(join(runDir, name), JSON.stringify(value));
    }
    const record: ScheduledTaskRecord = {
      taskId: "loop:suite:bug-fix:1000",
      source: "loop-engineering",
      name: "suite bug-fix",
      status: "failed",
      error: "blocked",
      repairStatus,
      summary:
        scenario === "custom-closure"
          ? "Operator closed this occurrence."
          : "Closed from the authoritative accepted recovery summary; recovery verified the original blocker but no project repair was applicable.",
      scheduledAt: 1000,
      updatedAt: 1500,
      reportPath: runDir,
    };
    const store = new InMemoryRepairQueueStore();
    const coordinator = new RepairCoordinator(store);
    const queued = coordinator.enqueue({
      projectId: "suite",
      projectPath: "/repo/suite",
      source: "project-recovery",
      taskFamily: record.name,
      fingerprint: "unknown",
      taskId: record.taskId,
      originalAttempt: attempt,
      now: 1000,
    });
    if (scenario === "live-queue") {
      coordinator.claimIds([queued.id], { now: 1001, leaseId: "live", limit: 1 });
      coordinator.markRunning(queued.id, "live", 1001);
    }
    if (scenario === "terminal-queue")
      coordinator.markTerminal(queued.id, "not-reproducible", 1500);
    if (scenario === "backoff") store.set(queued.id, { ...queued, nextAttemptAt: 10_000 });
    await reconcileProjectRecoveryArtifacts({
      now: 2000,
      records: [record],
      coordinator,
      updateRepairStatus: (_id, status, text) => {
        record.repairStatus = status;
        record.summary = text;
      },
    });
    const dispatch = vi.fn(async () => ({ status: "queued" as const, runId: "recovery-2" }));
    if (record.repairStatus === "pending") {
      await runProjectRecoveryPass({
        now: 2000,
        records: [{ ...record, repairStatus: "pending" }],
        allRecords: [record],
        coordinator,
        config: {
          projects: [{ id: "suite", name: "Suite", path: "/repo/suite" }],
          repositories: [],
          workspaces: [],
        },
        canonicalize: (path) => path,
        updateRepairStatus: vi.fn(),
        dispatch,
      });
    }
    expect(dispatch).toHaveBeenCalledTimes(retry ? 1 : 0);
    if (scenario === "backoff") {
      expect(record.repairStatus).toBe("pending");
      expect(coordinator.list().find((entry) => entry.id === queued.id)).toMatchObject({
        attempt,
        nextAttemptAt: 10_000,
      });
    }
    if (retry) {
      expect(dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          classification: expect.objectContaining({ classification: "retryable" }),
        }),
      );
      expect(coordinator.list().find((entry) => entry.id === queued.id)?.attempt).toBe(attempt);
    }
  },
);
