import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readLoopSupervisorWorkerLeaseState,
  writeLoopSupervisorWorkerLeaseState,
} from "../../src/core/loop/supervisor-pool.js";
import { writeLoopSupervisorWorkOrderState } from "../../src/core/loop/supervisor-state.js";
import type { LoopWorkOrder } from "../../src/core/loop/work-order.js";
import { reconcileProjectRecoveryArtifacts } from "../../src/core/tasks/project-recovery-service.js";
import { RepairCoordinator } from "../../src/core/tasks/repair-coordinator.js";
import { DailyTaskLedger } from "../../src/core/tasks/task-ledger.js";
import {
  type AutopilotDelegatedTaskReconciliation,
  reconcileAutopilotDelegatedTasks,
} from "../../src/core/tasks/task-reconciliation.js";

const originalStateDir = process.env.TCB_STATE_DIR;

function workOrder(id: string, runDir: string): LoopWorkOrder {
  return {
    id,
    projectId: "tmux-claude-bot",
    projectName: "tmux-claude-bot",
    projectPath: "/repo/tmux-claude-bot",
    scheduledAt: 1,
    requiredFinalMarker: `[LOOP_SUPERVISOR_DONE:${id}]`,
    finalSummaryPath: join(runDir, "supervisor-final-summary.json"),
    workerSession: "tmux_proj_loop-worker-reconciliation",
  } as unknown as LoopWorkOrder;
}

function writeSummary(
  path: string,
  status: "completed" | "failed" | "blocked" = "completed",
): void {
  writeFileSync(
    path,
    `${JSON.stringify({
      status,
      projectId: "tmux-claude-bot",
      actionsTaken: [],
      delegatedTasks: [],
      finalVerification: status === "completed" ? "passed" : "failed",
      commits: [],
      followUps: [],
    })}\n`,
  );
}

function arrangeTerminalRun(
  status: "completed" | "failed" | "in-flight",
  withGate: boolean,
): string {
  const runId = `1785919597241-tmux-claude-bot-active-delegate-${status}-${withGate}`;
  const runDir = join(process.env.TCB_STATE_DIR ?? "", "loop-runs", "tmux-claude-bot", runId);
  mkdirSync(runDir, { recursive: true });
  const order = workOrder(runId, runDir);
  writeLoopSupervisorWorkOrderState({
    workOrder: order,
    supervisorSession: "tmux_proj_loop-supervisor-reconciliation",
    status,
    now: 2,
    resultStatus: status === "failed" ? "invalid-output" : "completed",
  });
  writeSummary(
    order.finalSummaryPath ?? join(runDir, "supervisor-final-summary.json"),
    status === "failed" ? "failed" : "completed",
  );
  if (withGate) {
    writeFileSync(
      join(runDir, "system-gate.json"),
      `${JSON.stringify({
        workOrderId: runId,
        projectId: order.projectId,
        resultStatus: "completed",
        accepted: true,
        supervisorReviewGate: null,
      })}\n`,
    );
  }
  return runId;
}

function startLedger(runId: string): void {
  const ledger = new DailyTaskLedger();
  const taskId = `autopilot:${runId}`;
  ledger.expect({
    taskId,
    source: "autopilot-delegate",
    name: "tmux-claude-bot active delegated task",
    scheduledAt: 1,
  });
  ledger.start(taskId, 1);
}

describe("autopilot delegated task reconciliation", () => {
  beforeEach(() => {
    process.env.TCB_STATE_DIR = mkdtempSync(join(tmpdir(), "tcb-reconciliation-"));
  });

  afterEach(() => {
    vi.useRealTimers();
    const stateDir = process.env.TCB_STATE_DIR;
    if (stateDir !== undefined) rmSync(stateDir, { recursive: true, force: true });
    if (originalStateDir === undefined) delete process.env.TCB_STATE_DIR;
    else process.env.TCB_STATE_DIR = originalStateDir;
  });

  it("closes a running ledger entry after a terminal completed run", async () => {
    const runId = arrangeTerminalRun("completed", true);
    startLedger(runId);

    const cleaned: string[] = [];
    const result: AutopilotDelegatedTaskReconciliation = await reconcileAutopilotDelegatedTasks({
      now: 3,
      cleanupWorkerSession: async (session) => {
        cleaned.push(session);
      },
    });

    expect(result.finished).toBe(1);
    expect(result.failed).toBe(0);
    expect(cleaned).toEqual(["tmux_proj_loop-worker-reconciliation"]);
    expect(
      new DailyTaskLedger().listAll().find((item) => item.taskId === `autopilot:${runId}`),
    ).toMatchObject({ status: "success", repairStatus: "not-needed" });
  });

  it("fails, rather than leaving running, when the terminal run has no system gate", async () => {
    const runId = arrangeTerminalRun("failed", false);
    startLedger(runId);

    const result = await reconcileAutopilotDelegatedTasks({ now: 3 });

    expect(result.finished).toBe(0);
    expect(result.failed).toBe(1);
    expect(
      new DailyTaskLedger().listAll().find((item) => item.taskId === `autopilot:${runId}`),
    ).toMatchObject({ status: "failed", repairStatus: "pending" });
  });

  it("fails, rather than closing a repair, when the system gate rejected a completed summary", async () => {
    const runId = arrangeTerminalRun("completed", true);
    const runDir = join(process.env.TCB_STATE_DIR ?? "", "loop-runs", "tmux-claude-bot", runId);
    writeFileSync(
      join(runDir, "system-gate.json"),
      `${JSON.stringify({ accepted: false, resultStatus: "blocked", failures: ["gate rejected"] })}\n`,
    );
    startLedger(runId);

    const result = await reconcileAutopilotDelegatedTasks({ now: 3 });

    expect(result.finished).toBe(0);
    expect(result.failed).toBe(1);
    expect(
      new DailyTaskLedger().listAll().find((item) => item.taskId === `autopilot:${runId}`),
    ).toMatchObject({ status: "failed", repairStatus: "pending" });
  });

  it.each([
    { resultStatus: "blocked", failures: [] },
    { resultStatus: "completed", failures: ["verification failed"] },
  ])("does not close repairs from contradictory accepted gate %j", async (gate) => {
    const runId = arrangeTerminalRun("completed", true);
    const runDir = join(process.env.TCB_STATE_DIR ?? "", "loop-runs", "tmux-claude-bot", runId);
    writeFileSync(
      join(runDir, "system-gate.json"),
      JSON.stringify({ ...gate, accepted: true, workOrderId: runId, projectId: "tmux-claude-bot" }),
    );
    startLedger(runId);
    const ledger = new DailyTaskLedger();
    ledger.expect({ taskId: "original", source: "daily-audit", name: "audit", scheduledAt: 1 });
    ledger.fail("original", { endedAt: 2, error: "dispatch-failed" });
    const coordinator = new RepairCoordinator();
    const queue = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "daily-audit",
      taskFamily: "audit",
      fingerprint: "dispatch-failed",
      taskId: "original",
      now: 1,
    });
    coordinator.linkTaskIds(queue.id, [`autopilot:${runId}`], 2);
    const result = await reconcileAutopilotDelegatedTasks({ now: 3, ledger });
    expect(result).toMatchObject({ finished: 0, failed: 1 });
    expect(ledger.listAll().find((record) => record.taskId === `autopilot:${runId}`)).toMatchObject(
      {
        status: "failed",
        repairStatus: "pending",
      },
    );
    expect(ledger.listAll().find((record) => record.taskId === "original")?.repairStatus).toBe(
      "pending",
    );
    expect(coordinator.list().find((record) => record.id === queue.id)?.status).toBe("pending");
  });

  it.each(["completed", "in-flight"] as const)(
    "requires the same review snapshot before settling %s ownership",
    async (state) => {
      const runId = arrangeTerminalRun(state, true);
      const runDir = join(process.env.TCB_STATE_DIR ?? "", "loop-runs", "tmux-claude-bot", runId);
      const summaryPath = join(runDir, "supervisor-final-summary.json");
      const reviewGate = {
        preMutationReview: [],
        postMutationReview: [],
        aiReview: "passed",
        deterministicGates: [],
        decision: "pass",
        notes: ["current revision"],
      };
      writeFileSync(
        summaryPath,
        JSON.stringify({
          ...JSON.parse(readFileSync(summaryPath, "utf8")),
          reviewGate,
        }),
      );
      const gatePath = join(runDir, "system-gate.json");
      const gate = JSON.parse(readFileSync(gatePath, "utf8"));
      writeFileSync(
        gatePath,
        JSON.stringify({
          ...gate,
          supervisorReviewGate: { ...reviewGate, notes: ["previous revision"] },
        }),
      );
      startLedger(runId);
      const result = await reconcileAutopilotDelegatedTasks({ now: 3 });
      expect(result.finished).toBe(0);
      expect(new DailyTaskLedger().listAll()[0]?.status).toBe(
        state === "in-flight" ? "running" : "failed",
      );
      // A matching fresh snapshot authorizes settlement of the still-live owner.
      if (state === "in-flight") {
        writeFileSync(gatePath, JSON.stringify({ ...gate, supervisorReviewGate: reviewGate }));
        expect(await reconcileAutopilotDelegatedTasks({ now: 4 })).toMatchObject({ finished: 1 });
      }
    },
  );

  it.each([
    { finalVerification: "failed" },
    { projectId: "foreign-project" },
    {
      reviewGate: {
        preMutationReview: [],
        postMutationReview: [],
        aiReview: "passed",
        deterministicGates: [],
        decision: "block",
        notes: [],
      },
    },
  ])("rejects contradictory completed summary %j", async (contradiction) => {
    const runId = arrangeTerminalRun("completed", true);
    const runDir = join(process.env.TCB_STATE_DIR ?? "", "loop-runs", "tmux-claude-bot", runId);
    const summaryPath = join(runDir, "supervisor-final-summary.json");
    writeFileSync(
      summaryPath,
      JSON.stringify({
        ...JSON.parse(readFileSync(summaryPath, "utf8")),
        ...contradiction,
      }),
    );
    const gatePath = join(runDir, "system-gate.json");
    writeFileSync(
      gatePath,
      JSON.stringify({
        ...JSON.parse(readFileSync(gatePath, "utf8")),
        supervisorReviewGate: "reviewGate" in contradiction ? contradiction.reviewGate : null,
      }),
    );
    startLedger(runId);
    expect(await reconcileAutopilotDelegatedTasks({ now: 3 })).toMatchObject({
      finished: 0,
      failed: 1,
    });
    expect(new DailyTaskLedger().listAll()[0]?.repairStatus).toBe("pending");
  });

  it("does not report accepted blocked system gates as mismatched", async () => {
    const runId = arrangeTerminalRun("failed", true);
    const runDir = join(process.env.TCB_STATE_DIR ?? "", "loop-runs", "tmux-claude-bot", runId);
    writeSummary(join(runDir, "supervisor-final-summary.json"), "blocked");
    writeFileSync(
      join(runDir, "system-gate.json"),
      `${JSON.stringify({
        accepted: true,
        resultStatus: "blocked",
        workOrderId: runId,
        projectId: "tmux-claude-bot",
      })}\n`,
    );
    startLedger(runId);

    const result = await reconcileAutopilotDelegatedTasks({ now: 3 });

    expect(result).toMatchObject({ finished: 0, failed: 1 });
    expect(
      new DailyTaskLedger().listAll().find((item) => item.taskId === `autopilot:${runId}`),
    ).toMatchObject({
      status: "failed",
      repairStatus: "pending",
      error: "Autopilot delegated task reconciliation failed: terminal summary status=blocked",
    });
  });

  it("fails, rather than closing a repair, when the system gate is malformed", async () => {
    const runId = arrangeTerminalRun("completed", true);
    const runDir = join(process.env.TCB_STATE_DIR ?? "", "loop-runs", "tmux-claude-bot", runId);
    writeFileSync(join(runDir, "system-gate.json"), "{}\n");
    startLedger(runId);

    const result = await reconcileAutopilotDelegatedTasks({ now: 3 });

    expect(result.finished).toBe(0);
    expect(result.failed).toBe(1);
    expect(
      new DailyTaskLedger().listAll().find((item) => item.taskId === `autopilot:${runId}`),
    ).toMatchObject({ status: "failed", repairStatus: "pending" });
  });

  it("closes a running ledger entry when restart finds a final summary before state is terminal", async () => {
    const runId = arrangeTerminalRun("in-flight", true);
    startLedger(runId);

    const result = await reconcileAutopilotDelegatedTasks({ now: 3 });

    expect(result.finished).toBe(1);
    expect(
      new DailyTaskLedger().listAll().find((item) => item.taskId === `autopilot:${runId}`),
    ).toMatchObject({ status: "success", repairStatus: "not-needed" });
  });

  it("settles non-terminal state and active lease when restart finds accepted final artifacts", async () => {
    const runId = arrangeTerminalRun("in-flight", true);
    writeLoopSupervisorWorkerLeaseState({
      leases: [
        {
          workerSession: "tmux_proj_loop-supervisor-reconciliation",
          workOrderId: runId,
          projectId: "tmux-claude-bot",
          projectPath: "/repo/tmux-claude-bot",
          status: "active",
          leasedAt: 1,
          updatedAt: 2,
        },
      ],
    });
    startLedger(runId);

    const result = await reconcileAutopilotDelegatedTasks({ now: 3 });

    const statePath = join(
      process.env.TCB_STATE_DIR ?? "",
      "loop-runs",
      "tmux-claude-bot",
      runId,
      "work-order-state.json",
    );
    expect(result.finished).toBe(1);
    expect(JSON.parse(readFileSync(statePath, "utf8"))).toMatchObject({
      status: "completed",
      resultStatus: "completed",
    });
    expect(readLoopSupervisorWorkerLeaseState().leases).toEqual([]);
  });

  it("keeps a running ledger entry reserved while its final summary awaits the system gate", async () => {
    const runId = arrangeTerminalRun("in-flight", false);
    startLedger(runId);

    const result = await reconcileAutopilotDelegatedTasks({ now: 3 });

    expect(result).toMatchObject({ checked: 0, finished: 0, failed: 0 });
    expect(
      new DailyTaskLedger().listAll().find((item) => item.taskId === `autopilot:${runId}`),
    ).toMatchObject({ status: "running" });
  });

  it("is idempotent after the ledger and worker have been reconciled", async () => {
    const runId = arrangeTerminalRun("completed", true);
    startLedger(runId);
    await reconcileAutopilotDelegatedTasks({ now: 3 });

    const second = await reconcileAutopilotDelegatedTasks({ now: 4 });

    expect(second.finished).toBe(0);
    expect(second.failed).toBe(0);
    expect(existsSync(join(process.env.TCB_STATE_DIR ?? "", "scheduled_task_ledger.json"))).toBe(
      true,
    );
  });

  it.each(["new", "unbound", "current"])(
    "checks project recovery owner %s on delegated failure",
    async (owner) => {
      vi.useFakeTimers({ now: 6 });
      const runId = arrangeTerminalRun("failed", false);
      const ledger = new DailyTaskLedger();
      ledger.expect({ taskId: "original", source: "daily-audit", name: "audit", scheduledAt: 1 });
      ledger.fail("original", { endedAt: 2, error: "dispatch-failed" });
      ledger.markRepairStatus("original", { repairStatus: "running", updatedAt: 3 });
      startLedger(runId);
      const coordinator = new RepairCoordinator();
      const { id } = coordinator.enqueue({
        projectId: "tmux-claude-bot",
        projectPath: "/repo/demo",
        source: "project-recovery",
        taskFamily: "audit",
        fingerprint: "dispatch-failed",
        taskId: "original",
        now: 1,
      });
      coordinator.claimIds([id], { now: 3, leaseId: "live", limit: 1 });
      coordinator.markRunning(id, "live", 3);
      if (owner !== "unbound")
        coordinator.attachWorkOrder(id, owner === "current" ? runId : owner, 3);
      coordinator.linkTaskIds(id, ["autopilot:new", `autopilot:${runId}`], 4);
      await reconcileAutopilotDelegatedTasks({ now: 6, ledger });
      const expected = owner === "current" ? "pending" : "running";
      expect(coordinator.list()[0]?.status).toBe(expected);
      if (owner === "current")
        expect(new RepairCoordinator().list()[0]?.recoveryRelease).toEqual({ workOrderId: runId });
      expect(ledger.listAll().find((record) => record.taskId === "original")?.repairStatus).toBe(
        expected,
      );
    },
  );

  it("propagates a delegated repair success to its original failed task", async () => {
    const runId = arrangeTerminalRun("completed", true);
    const coordinator = new RepairCoordinator();
    const queueRecord = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "daily-audit",
      taskFamily: "audit-repair",
      fingerprint: "invalid-summary",
      taskId: "autopilot:original",
      now: 1,
    });
    coordinator.linkTaskIds(queueRecord.id, [`autopilot:${runId}`], 2);
    coordinator.claimIds([queueRecord.id], {
      now: 3,
      leaseId: "repair",
      limit: 1,
    });
    coordinator.markRunning(queueRecord.id, "repair", 4);

    const ledger = new DailyTaskLedger();
    ledger.expect({
      taskId: "autopilot:original",
      source: "autopilot-delegate",
      name: "tmux-claude-bot active delegated task",
      scheduledAt: 1,
    });
    ledger.fail("autopilot:original", { endedAt: 2, error: "invalid-summary" });
    ledger.markRepairStatus("autopilot:original", {
      repairStatus: "running",
      updatedAt: 4,
    });
    startLedger(runId);

    await reconcileAutopilotDelegatedTasks({ now: 6, ledger });

    expect(ledger.listAll().find((record) => record.taskId === "autopilot:original")).toMatchObject(
      {
        repairStatus: "fixed",
      },
    );
    expect(coordinator.list()[0]).toMatchObject({ status: "fixed" });
  });

  it("settles open system self-heal deferrals from an operator-equivalent active delegation", async () => {
    const runId = arrangeTerminalRun("completed", true);
    const runDir = join(process.env.TCB_STATE_DIR ?? "", "loop-runs", "tmux-claude-bot", runId);
    const workOrderPath = join(runDir, "work-order.json");
    const order = JSON.parse(readFileSync(workOrderPath, "utf8"));
    order.task = {
      kind: "active-delegated-task",
      requirement:
        "Run an operator-equivalent investigation of tmux-claude-bot automation tasks from the last 24 hours.",
    };
    writeFileSync(workOrderPath, `${JSON.stringify(order)}\n`);

    const coordinator = new RepairCoordinator();
    coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "system-self-heal",
      taskFamily: "tmux-claude-bot system self-heal agent sweep",
      fingerprint: "system-gate",
      taskId: "system-self-heal:agent-sweep:1000",
      now: 1,
    });

    const ledger = new DailyTaskLedger();
    ledger.expect({
      taskId: "system-self-heal:agent-sweep:1000",
      source: "system-self-heal",
      name: "tmux-claude-bot system self-heal agent sweep",
      scheduledAt: 1,
    });
    ledger.fail("system-self-heal:agent-sweep:1000", {
      endedAt: 1,
      error: "automation admission deferred: background-closed",
    });
    startLedger(runId);

    await reconcileAutopilotDelegatedTasks({ now: 3, ledger });

    expect(
      ledger.listAll().find((record) => record.taskId === "system-self-heal:agent-sweep:1000"),
    ).toMatchObject({
      repairStatus: "fixed",
      summary: "Closed from the authoritative successful operator-equivalent self-heal delegation.",
    });
    expect(coordinator.list()[0]).toMatchObject({
      status: "fixed",
      linkedTaskIds: ["system-self-heal:agent-sweep:1000", `autopilot:${runId}`],
    });
  });

  it.each(["running", "legacy", "orphaned"])(
    "settles mixed self-heal occurrences independently: %s",
    async (state) => {
      const runId = arrangeTerminalRun("completed", true);
      const path = join(
        process.env.TCB_STATE_DIR ?? "",
        "loop-runs",
        "tmux-claude-bot",
        runId,
        "work-order.json",
      );
      const order = JSON.parse(readFileSync(path, "utf8"));
      order.task = {
        kind: "active-delegated-task",
        requirement:
          "Run an operator-equivalent investigation of automation tasks from the last 24 hours and unresolved repair queues.",
      };
      writeFileSync(path, JSON.stringify(order));
      const ledger = new DailyTaskLedger();
      if (state !== "orphaned") {
        startLedger(runId);
        if (state === "legacy")
          ledger.finish(`autopilot:${runId}`, {
            endedAt: 2,
            summary: "completed",
          });
      }
      const coordinator = new RepairCoordinator();
      const ids = ["system-self-heal:older", "system-self-heal:newer"];
      for (const [index, taskId] of ids.entries()) {
        const scheduledAt = index === 0 ? -172800000 : 4;
        ledger.expect({
          taskId,
          source: "system-self-heal",
          name: "self-heal",
          scheduledAt,
        });
        ledger.fail(taskId, {
          endedAt: scheduledAt,
          error: "admission deferred",
        });
        if (state !== "running")
          ledger.markRepairStatus(taskId, {
            repairStatus: "fixed",
            updatedAt: 5,
            summary: "Closed from the authoritative successful delegated repair.",
          });
      }
      const queued = coordinator.enqueue({
        projectId: "tmux-claude-bot",
        projectPath: "/repo/tmux-claude-bot",
        source: "system-self-heal",
        taskFamily: "self-heal",
        fingerprint: "gate",
        taskId: ids[0] ?? "",
        now: -172800000,
      });
      coordinator.linkTaskIds(queued.id, [ids[1] ?? "", `autopilot:${runId}`], 5);
      if (state !== "running") coordinator.markTerminal(queued.id, "fixed", 5);
      for (const now of [6, 7]) {
        await reconcileAutopilotDelegatedTasks({ now, ledger });
        await reconcileProjectRecoveryArtifacts({
          now,
          records: ledger.listAll(),
          coordinator,
          updateRepairStatus: (taskId, repairStatus, summary) => {
            ledger.markRepairStatus(taskId, {
              repairStatus,
              summary,
              updatedAt: now,
            });
          },
        });
      }
      expect(ledger.listAll().find((record) => record.taskId === ids[0])?.repairStatus).toBe(
        "fixed",
      );
      expect(ledger.listAll().find((record) => record.taskId === ids[1])?.repairStatus).toBe(
        "pending",
      );
      expect(coordinator.list().find((record) => record.id === queued.id)?.status).toBe("pending");
    },
  );

  it.each(["pending", "false-closure", "project-false-closure", "unrelated-closure"])(
    "does not let historical investigation cover a newer sweep: %s",
    async (state) => {
      const runId = arrangeTerminalRun("completed", true);
      const runDir = join(process.env.TCB_STATE_DIR ?? "", "loop-runs", "tmux-claude-bot", runId);
      const orderPath = join(runDir, "work-order.json");
      const order = JSON.parse(readFileSync(orderPath, "utf8"));
      order.task = {
        kind: "active-delegated-task",
        requirement:
          "Run an operator-equivalent investigation of automation tasks from the last 24 hours.",
      };
      writeFileSync(orderPath, JSON.stringify(order));
      startLedger(runId);
      const ledger = new DailyTaskLedger();
      ledger.finish(`autopilot:${runId}`, { endedAt: 2, summary: "completed" });
      const taskId = "system-self-heal:agent-sweep:4";
      ledger.expect({
        taskId,
        source: "system-self-heal",
        name: "self-heal",
        scheduledAt: 4,
      });
      ledger.fail(taskId, {
        endedAt: 4,
        error: "automation admission deferred: background-closed",
      });
      const coordinator = new RepairCoordinator();
      const queued = coordinator.enqueue({
        projectId: "tmux-claude-bot",
        projectPath: "/repo/tmux-claude-bot",
        source: "system-self-heal",
        taskFamily: "self-heal",
        fingerprint: "system-gate",
        taskId,
        now: 4,
      });
      if (state !== "pending") {
        coordinator.linkTaskIds(queued.id, [`autopilot:${runId}`], 5);
        coordinator.markTerminal(queued.id, "fixed", 5);
        ledger.markRepairStatus(taskId, {
          repairStatus: "fixed",
          updatedAt: 5,
          summary:
            state === "false-closure"
              ? "Closed from the authoritative successful operator-equivalent self-heal delegation."
              : state === "project-false-closure"
                ? "Closed from the authoritative successful project recovery delegation."
                : "Fixed by a separate verified repair.",
        });
      }
      for (const now of [6, 7]) {
        await reconcileAutopilotDelegatedTasks({ now, ledger });
        await reconcileProjectRecoveryArtifacts({
          now,
          records: ledger.listAll(),
          coordinator,
          updateRepairStatus: (taskId, repairStatus, summary) => {
            ledger.markRepairStatus(taskId, {
              repairStatus,
              summary,
              updatedAt: now,
            });
          },
        });
      }
      const expected = state === "unrelated-closure" ? "fixed" : "pending";
      expect(ledger.listAll().find((record) => record.taskId === taskId)?.repairStatus).toBe(
        expected,
      );
      expect(coordinator.list().find((record) => record.id === queued.id)?.status).toBe(expected);
    },
  );

  it("settles open system self-heal deferrals from the current broad sweep wording", async () => {
    const runId = arrangeTerminalRun("completed", true);
    const runDir = join(process.env.TCB_STATE_DIR ?? "", "loop-runs", "tmux-claude-bot", runId);
    const workOrderPath = join(runDir, "work-order.json");
    const order = JSON.parse(readFileSync(workOrderPath, "utf8"));
    order.task = {
      kind: "active-delegated-task",
      requirement:
        "Run an operator-equivalent investigation: check whether every tmux-claude-bot automation task from the last 24 hours is healthy, and fix everything that is safe to fix without waiting for another manual prompt.",
    };
    writeFileSync(workOrderPath, `${JSON.stringify(order)}\n`);

    const coordinator = new RepairCoordinator();
    coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "system-self-heal",
      taskFamily: "tmux-claude-bot system self-heal agent sweep",
      fingerprint: "system-gate",
      taskId: "system-self-heal:agent-sweep:1000",
      now: 1,
    });

    const ledger = new DailyTaskLedger();
    ledger.expect({
      taskId: "system-self-heal:agent-sweep:1000",
      source: "system-self-heal",
      name: "tmux-claude-bot system self-heal agent sweep",
      scheduledAt: 1,
    });
    ledger.fail("system-self-heal:agent-sweep:1000", {
      endedAt: 1,
      error: "automation admission deferred: background-closed",
    });
    startLedger(runId);

    await reconcileAutopilotDelegatedTasks({ now: 3, ledger });

    expect(
      ledger.listAll().find((record) => record.taskId === "system-self-heal:agent-sweep:1000"),
    ).toMatchObject({
      repairStatus: "fixed",
    });
    expect(coordinator.list()[0]).toMatchObject({
      status: "fixed",
      linkedTaskIds: ["system-self-heal:agent-sweep:1000", `autopilot:${runId}`],
    });
  });

  it("settles open system self-heal deferrals from an already completed operator-equivalent delegation", async () => {
    const runId = arrangeTerminalRun("completed", true);
    const runDir = join(process.env.TCB_STATE_DIR ?? "", "loop-runs", "tmux-claude-bot", runId);
    const workOrderPath = join(runDir, "work-order.json");
    const order = JSON.parse(readFileSync(workOrderPath, "utf8"));
    order.task = {
      kind: "active-delegated-task",
      requirement:
        "Run an operator-equivalent investigation: check whether every tmux-claude-bot automation task from the last 24 hours is healthy, and fix everything that is safe to fix without waiting for another manual prompt.",
    };
    writeFileSync(workOrderPath, `${JSON.stringify(order)}\n`);

    const coordinator = new RepairCoordinator();
    coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "system-self-heal",
      taskFamily: "tmux-claude-bot system self-heal agent sweep",
      fingerprint: "system-gate",
      taskId: "system-self-heal:agent-sweep:1000",
      now: 1,
    });

    const ledger = new DailyTaskLedger();
    ledger.expect({
      taskId: "system-self-heal:agent-sweep:1000",
      source: "system-self-heal",
      name: "tmux-claude-bot system self-heal agent sweep",
      scheduledAt: 1,
    });
    ledger.fail("system-self-heal:agent-sweep:1000", {
      endedAt: 1,
      error: "automation admission deferred: background-closed",
    });
    startLedger(runId);
    ledger.finish(`autopilot:${runId}`, {
      endedAt: 2,
      summary: "completed",
      reportPath: runDir,
    });

    await reconcileAutopilotDelegatedTasks({ now: 3, ledger });

    expect(
      ledger.listAll().find((record) => record.taskId === "system-self-heal:agent-sweep:1000"),
    ).toMatchObject({
      repairStatus: "fixed",
    });
    expect(coordinator.list()[0]).toMatchObject({
      status: "fixed",
      linkedTaskIds: ["system-self-heal:agent-sweep:1000", `autopilot:${runId}`],
    });
  });
});
