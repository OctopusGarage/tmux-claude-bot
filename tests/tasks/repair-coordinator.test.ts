import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createRepairDedupeKey,
  InMemoryRepairQueueStore,
  RepairCoordinator,
} from "../../src/core/tasks/repair-coordinator.js";

const originalStateDir = process.env.TCB_STATE_DIR;

afterEach(() => {
  if (originalStateDir === undefined) delete process.env.TCB_STATE_DIR;
  else process.env.TCB_STATE_DIR = originalStateDir;
});

describe("RepairCoordinator", () => {
  it.each(["fixed", "blocked", "not-reproducible", "superseded", "dead-letter"] as const)(
    "retains newly settled %s evidence for an old repair through restart and pruning",
    (status) => {
      process.env.TCB_STATE_DIR = mkdtempSync(join(tmpdir(), "repair-terminal-retention-"));
      const coordinator = new RepairCoordinator();
      const retention = 7 * 24 * 60 * 60 * 1000;
      const now = 30 * 24 * 60 * 60 * 1000;
      const queue = coordinator.enqueue({
        projectId: "suite",
        projectPath: "/repo/suite",
        source: "project-recovery",
        taskFamily: "bug-fix",
        fingerprint: "readiness",
        taskId: "original",
        now: 1000,
      });
      const settled = coordinator.markTerminal(queue.id, status, now);
      const restored = new RepairCoordinator();
      expect(restored.pruneTerminal(now + 5 * 60 * 1000)).toBe(0);
      expect(restored.list()).toEqual([settled]);
      expect(restored.pruneTerminal(now + retention)).toBe(0);
      expect(restored.pruneTerminal(now + retention + 1)).toBe(1);
      expect(restored.list()).toEqual([]);
    },
  );

  it("persists terminal execution consumption across coordinator and store restart", () => {
    process.env.TCB_STATE_DIR = mkdtempSync(join(tmpdir(), "repair-consumption-"));
    const coordinator = new RepairCoordinator();
    const queue = coordinator.enqueue({
      projectId: "suite",
      projectPath: "/repo/suite",
      source: "project-recovery",
      taskFamily: "bug-fix",
      fingerprint: "readiness",
      taskId: "original",
      now: 1_000,
    });
    coordinator.linkTaskIds(queue.id, ["autopilot:recovery-1"], 1_000);
    coordinator.claimIds([queue.id], { now: 1_001, leaseId: "lease-1", limit: 1 });
    coordinator.markRunning(queue.id, "lease-1", 1_001);
    coordinator.attachWorkOrder(queue.id, "recovery-1", 1_001);
    const first = coordinator.releaseForRetry(queue.id, 2_000, {
      detachWorkOrder: true,
      settledTaskId: "autopilot:recovery-1",
    });
    expect(first).toMatchObject({ attempt: 1, status: "retry-wait", nextAttemptAt: 32_000 });
    for (const now of [2_100, 40_000]) {
      const restored = new RepairCoordinator();
      expect(
        restored.releaseForRetry(queue.id, now, {
          detachWorkOrder: true,
          settledTaskId: "autopilot:recovery-1",
        }),
      ).toBeUndefined();
      expect(restored.list().find((item) => item.id === queue.id)).toEqual(first);
    }
    const restored = new RepairCoordinator();
    restored.claimIds([queue.id], { now: 40_000, leaseId: "lease-2", limit: 1 });
    restored.markRunning(queue.id, "lease-2", 40_000, "recovery-2");
    const owner = restored.list().find((item) => item.id === queue.id);
    expect(
      restored.releaseForRetry(queue.id, 41_000, {
        detachWorkOrder: true,
        settledTaskId: "autopilot:unconsumed-old-run",
      }),
    ).toBeUndefined();
    expect(restored.list().find((item) => item.id === queue.id)).toEqual(owner);
    expect(
      restored.releaseForRetry(queue.id, 42_000, {
        detachWorkOrder: true,
        settledTaskId: "autopilot:recovery-2",
      }),
    ).toMatchObject({ attempt: 2, status: "retry-wait", nextAttemptAt: 102_000 });
  });

  it("rechecks qualified ownership during settlement and after a detached failure", () => {
    process.env.TCB_STATE_DIR = mkdtempSync(join(tmpdir(), "repair-release-"));
    const coordinator = new RepairCoordinator();
    const { id } = coordinator.enqueue({
      projectId: "suite",
      projectPath: "/repo/suite",
      source: "project-recovery",
      taskFamily: "bug-fix",
      fingerprint: "ownership",
      taskId: "original",
      now: 1000,
    });
    coordinator.linkTaskIds(id, ["autopilot:old", "autopilot:new"], 1000);
    coordinator.claimIds([id], { now: 1001, leaseId: "lease", limit: 1 });
    coordinator.markRunning(id, "lease", 1001);
    const stale = { detachWorkOrder: true, settledTaskId: "autopilot:old" };
    expect(coordinator.releaseForRetry(id, 1002, stale)).toBeUndefined();
    coordinator.attachWorkOrder(id, "new", 1003);
    coordinator.releaseToQueue(id, 1004, 2000);
    const current = { detachWorkOrder: true, settledTaskId: "autopilot:new" };
    const restored = new RepairCoordinator();
    expect(restored.releaseForRetry(id, 1500, current)).toBeUndefined();
    expect(restored.releaseForRetry(id, 2000, stale)).toBeUndefined();
    expect(restored.releaseForRetry(id, 2000, current)).toMatchObject({
      attempt: 1,
      nextAttemptAt: 32000,
    });
    expect(new RepairCoordinator().releaseForRetry(id, 40000, stale)).toBeUndefined();
  });

  it.each([3, 47, 78])("preserves historical terminal retry budget %s", (attempt) => {
    const store = new InMemoryRepairQueueStore();
    const coordinator = new RepairCoordinator(store);
    const queue = coordinator.enqueue({
      projectId: "suite",
      projectPath: "/repo/suite",
      source: "project-recovery",
      taskFamily: "bug-fix",
      fingerprint: "readiness",
      taskId: "original",
      now: 1_000,
    });
    store.set(queue.id, { ...queue, status: "dead-letter", attempt });
    const before = coordinator.list();
    expect(
      coordinator.releaseForRetry(queue.id, 2_000, {
        detachWorkOrder: true,
        settledTaskId: "autopilot:old-recovery",
      }),
    ).toBeUndefined();
    expect(coordinator.list()).toEqual(before);
  });

  it("deduplicates equivalent failures while preserving linked task IDs", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const first = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "daily-audit",
      taskFamily: "active-delegated-task",
      fingerprint: "invalid-final-summary",
      taskId: "task-1",
      summary: "first failure",
      now: 1_000,
    });
    const second = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "runtime-guardian",
      taskFamily: "active-delegated-task",
      fingerprint: "invalid-final-summary",
      taskId: "task-2",
      summary: "same logical failure",
      now: 2_000,
    });

    expect(second.id).toBe(first.id);
    expect(second.linkedTaskIds).toEqual(["task-1", "task-2"]);
    expect(coordinator.list()).toHaveLength(1);
    expect(createRepairDedupeKey(second)).toContain("active-delegated-task");
  });

  it("uses stable fingerprints for repeated missing pending ledger imports", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const summary =
      "loop-engineering schedule discovered; no explicit run record was found yet; Reconciled missing expected task after its scheduled time passed without a run record.";
    const repeatedSummary = `${summary} ${summary}`;

    expect(
      coordinator.importPending(
        [
          {
            taskId: "loop:tmux-claude-bot:bug-fix:1",
            source: "loop-engineering",
            name: "tmux-claude-bot bug-fix",
            status: "missing",
            repairStatus: "pending",
            summary,
            scheduledAt: 1_000,
            updatedAt: 1_500,
          },
          {
            taskId: "loop:tmux-claude-bot:bug-fix:2",
            source: "loop-engineering",
            name: "tmux-claude-bot bug-fix",
            status: "missing",
            repairStatus: "pending",
            summary: repeatedSummary,
            scheduledAt: 1_100,
            updatedAt: 1_500,
          },
        ],
        { projectId: "tmux-claude-bot", projectPath: "/repo/tmux-claude-bot", now: 2_000 },
      ),
    ).toBe(2);

    expect(coordinator.list()).toEqual([
      expect.objectContaining({
        fingerprint: "missing-run-record",
        linkedTaskIds: ["loop:tmux-claude-bot:bug-fix:1", "loop:tmux-claude-bot:bug-fix:2"],
        summaries: [summary, repeatedSummary],
      }),
    ]);
  });

  it("prefers project recovery when duplicate non-terminal records share task ids", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const firstAutopilot = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "autopilot-delegate",
      taskFamily: "tmux-claude-bot active delegated task",
      fingerprint: "unknown",
      taskId: "autopilot:run-1",
      now: 1_000,
    });
    const secondAutopilot = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "autopilot-delegate",
      taskFamily: "tmux-claude-bot active delegated task",
      fingerprint: "system-gate",
      taskId: "autopilot:run-1",
      now: 1_001,
    });
    const projectRecovery = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "tmux-claude-bot active delegated task",
      fingerprint: "unknown / invalid-final-summary",
      taskId: "autopilot:run-1",
      now: 1_002,
    });
    coordinator.linkTaskIds(
      projectRecovery.id,
      ["loop:tmux-claude-bot:active-delegated-task:1"],
      1_003,
    );
    coordinator.linkTaskIds(firstAutopilot.id, ["autopilot:run-2"], 1_004);
    coordinator.linkTaskIds(secondAutopilot.id, ["autopilot:run-2"], 1_005);
    coordinator.linkTaskIds(projectRecovery.id, ["autopilot:run-2"], 1_006);

    expect(coordinator.reconcileDuplicateTaskIds(2_000)).toBe(2);

    expect(coordinator.list()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: projectRecovery.id,
          source: "project-recovery",
          status: "pending",
        }),
        expect.objectContaining({
          id: firstAutopilot.id,
          status: "superseded",
        }),
        expect.objectContaining({
          id: secondAutopilot.id,
          status: "superseded",
        }),
      ]),
    );
  });

  it("promotes an equivalent imported repair to project recovery ownership", () => {
    const store = new InMemoryRepairQueueStore();
    const coordinator = new RepairCoordinator(store);
    const imported = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "autopilot-delegate",
      taskFamily: "tmux-claude-bot active delegated task",
      fingerprint: "system-gate",
      taskId: "autopilot:failed-run",
      now: 1_000,
    });
    store.set(imported.id, {
      ...imported,
      status: "running",
      attempt: 2,
      nextAttemptAt: 90_000,
      leaseId: "existing-lease",
      leaseExpiresAt: 100_000,
      workOrderId: "existing-work-order",
    });

    const recovered = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "tmux-claude-bot active delegated task",
      fingerprint: "system-gate",
      taskId: "autopilot:failed-run",
      now: 2_000,
    });

    expect(recovered).toMatchObject({
      id: imported.id,
      source: "project-recovery",
      status: "running",
      attempt: 2,
      nextAttemptAt: 90_000,
      leaseId: "existing-lease",
      leaseExpiresAt: 100_000,
      workOrderId: "existing-work-order",
    });
    expect(coordinator.findOpenProjectRecovery("tmux-claude-bot")?.id).toBe(imported.id);
    expect(
      coordinator.importPending(
        [
          {
            taskId: "autopilot:failed-run",
            source: "autopilot-delegate",
            name: "tmux-claude-bot active delegated task",
            status: "failed",
            repairStatus: "pending",
            scheduledAt: 1_000,
            updatedAt: 2_000,
          },
        ],
        { projectId: "tmux-claude-bot", projectPath: "/repo/tmux-claude-bot", now: 3_000 },
      ),
    ).toBe(0);
    expect(coordinator.list()).toHaveLength(1);
  });

  it("keeps one active runtime repair when diagnostic evidence formatting changes", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const first = coordinator.enqueue({
      projectId: "fluent-frame",
      projectPath: "/repo/fluent-frame",
      source: "runtime-guardian",
      taskFamily: "terminal-system-gate-failure",
      fingerprint: "gate failed | artifact exists",
      taskId: "run-1",
      summary: "gate failed; artifact exists",
      now: 1_000,
    });
    const rediscovered = coordinator.enqueue({
      projectId: "fluent-frame",
      projectPath: "/repo/fluent-frame",
      source: "runtime-guardian",
      taskFamily: "terminal-system-gate-failure",
      fingerprint: "gate failed; artifact exists",
      taskId: "run-1",
      summary: "gate failed; artifact exists",
      now: 2_000,
    });

    expect(rediscovered.id).toBe(first.id);
    expect(rediscovered.status).toBe("pending");
    expect(coordinator.list()).toHaveLength(1);
  });

  it("reopens a recoverable blocked project recovery for the same configured target", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const stale = coordinator.enqueue({
      projectId: "net-auto-switch-all-prs",
      projectPath: "/repo/net-auto-switch",
      source: "project-recovery",
      taskFamily: "repository-pull-request-review",
      fingerprint: "old invalid final summary",
      taskId: "autopilot:old-net-auto-switch",
      summary:
        "Authoritative supervisor final summary reports incomplete recovery (status=blocked).",
      now: 1_000,
    });
    coordinator.markTerminal(stale.id, "blocked", 1_500);

    const reopened = coordinator.enqueue({
      projectId: "net-auto-switch-all-prs",
      projectPath: "/repo/net-auto-switch",
      source: "project-recovery",
      taskFamily: "net-auto-switch active delegated task",
      fingerprint: "supervisor completion evidence is invalid or incomplete and can be retried",
      taskId: "autopilot:new-net-auto-switch",
      summary:
        "Recovery classification: needs-owner-decision; configured project is unavailable or ambiguous. supervisor completion evidence is invalid or incomplete and can be retried",
      now: 2_000,
    });

    expect(reopened.id).toBe(stale.id);
    expect(reopened).toMatchObject({
      status: "pending",
      attempt: 0,
      nextAttemptAt: 2_000,
    });
    expect(reopened.linkedTaskIds).toEqual([
      "autopilot:old-net-auto-switch",
      "autopilot:new-net-auto-switch",
    ]);
    expect(coordinator.list()).toHaveLength(1);
  });

  it("reopens blocked project recovery when later evidence reports source branch divergence", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const stale = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "tmux-claude-bot security-maintenance",
      fingerprint: "active delegation ended with blocked",
      taskId: "loop:tmux-claude-bot:automation-governance-review:1787538900000",
      summary: "Authoritative supervisor final summary reports blocked recovery (status=blocked).",
      now: 1_000,
    });
    coordinator.markTerminal(stale.id, "blocked", 1_500);

    const reopened = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "tmux-claude-bot active delegated task",
      fingerprint: "source worktree branch state",
      taskId: "autopilot:1787540909921-tmux-claude-bot-active-delegate",
      summary:
        "Authoritative supervisor final summary reports retryable source worktree branch state; returned to the repair queue.",
      now: 2_000,
    });

    expect(reopened.id).toBe(stale.id);
    expect(reopened).toMatchObject({
      status: "pending",
      attempt: 0,
      nextAttemptAt: 2_000,
    });
    expect(reopened.linkedTaskIds).toEqual([
      "loop:tmux-claude-bot:automation-governance-review:1787538900000",
      "autopilot:1787540909921-tmux-claude-bot-active-delegate",
    ]);
  });

  it("keeps owner-decision project recovery blocks terminal", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const terminal = coordinator.enqueue({
      projectId: "alcove",
      projectPath: "/repo/alcove",
      source: "project-recovery",
      taskFamily: "active delegated task",
      fingerprint: "requires project owner decision",
      taskId: "autopilot:old-alcove",
      summary: "Recovery classification: needs-owner-decision; evidence requires a project-owner.",
      now: 1_000,
    });
    coordinator.markTerminal(terminal.id, "blocked", 1_500);

    const next = coordinator.enqueue({
      projectId: "alcove",
      projectPath: "/repo/alcove",
      source: "project-recovery",
      taskFamily: "active delegated task",
      fingerprint: "requires project owner decision",
      taskId: "autopilot:new-alcove",
      summary: "Recovery classification: needs-owner-decision; evidence requires a project-owner.",
      now: 2_000,
    });

    expect(next.id).not.toBe(terminal.id);
    expect(coordinator.list()).toHaveLength(2);
    expect(coordinator.list().find((record) => record.id === terminal.id)).toMatchObject({
      status: "blocked",
    });
  });

  it("keeps accepted blocked project recovery closures terminal for the same task", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const terminal = coordinator.enqueue({
      projectId: "knowledge-engine",
      projectPath: "/repo/knowledge-engine",
      source: "project-recovery",
      taskFamily: "knowledge-engine active delegated task",
      fingerprint: "active delegation ended with blocked",
      taskId: "autopilot:knowledge-engine",
      summary:
        "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
      now: 1_000,
    });
    coordinator.markTerminal(terminal.id, "blocked", 1_500);

    const next = coordinator.enqueue({
      projectId: "knowledge-engine",
      projectPath: "/repo/knowledge-engine",
      source: "project-recovery",
      taskFamily: "knowledge-engine active delegated task",
      fingerprint: "active delegation ended with blocked",
      taskId: "autopilot:knowledge-engine",
      summary: "Recovery dispatch deferred: automation admission deferred: capacity-exhausted",
      now: 2_000,
    });

    expect(next.id).not.toBe(terminal.id);
    expect(coordinator.list()).toHaveLength(2);
    expect(coordinator.list().find((record) => record.id === terminal.id)).toMatchObject({
      status: "blocked",
    });
  });

  it("keeps accepted blocked project recovery closures terminal for later tasks in the same project", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const terminal = coordinator.enqueue({
      projectId: "knowledge-engine",
      projectPath: "/repo/knowledge-engine",
      source: "project-recovery",
      taskFamily: "knowledge-engine active delegated task",
      fingerprint: "active delegation ended with blocked",
      taskId: "autopilot:old-knowledge-engine",
      summary:
        "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
      now: 1_000,
    });
    coordinator.markTerminal(terminal.id, "blocked", 1_500);

    const next = coordinator.enqueue({
      projectId: "knowledge-engine",
      projectPath: "/repo/knowledge-engine",
      source: "project-recovery",
      taskFamily: "knowledge-engine active delegated task",
      fingerprint: "supervisor completion evidence is invalid or incomplete and can be retried",
      taskId: "autopilot:new-knowledge-engine",
      summary:
        "Recovery classification: needs-owner-decision; configured project is unavailable or ambiguous. supervisor completion evidence is invalid or incomplete and can be retried",
      now: 2_000,
    });

    expect(next.id).not.toBe(terminal.id);
    expect(coordinator.list()).toHaveLength(2);
    expect(coordinator.list().find((record) => record.id === terminal.id)).toMatchObject({
      status: "blocked",
    });
  });

  it("claims due items in priority order and leaves later items pending", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    coordinator.enqueue({
      projectId: "project-a",
      projectPath: "/repo/a",
      source: "loop-engineering",
      taskFamily: "architecture",
      fingerprint: "old",
      taskId: "old",
      summary: "old",
      priority: 10,
      now: 1_000,
    });
    coordinator.enqueue({
      projectId: "project-b",
      projectPath: "/repo/b",
      source: "daily-audit",
      taskFamily: "audit",
      fingerprint: "new",
      taskId: "new",
      summary: "new",
      priority: 100,
      now: 2_000,
    });

    const claimed = coordinator.claimDue({ now: 3_000, leaseId: "lease-1", limit: 1 });

    expect(claimed.map((item) => item.linkedTaskIds)).toEqual([["new"]]);
    expect(coordinator.list().find((item) => item.linkedTaskIds.includes("new"))).toMatchObject({
      status: "leased",
      leaseId: "lease-1",
    });
    expect(coordinator.list().find((item) => item.linkedTaskIds.includes("old"))).toMatchObject({
      status: "pending",
    });
  });

  it("scopes claims so consumers cannot steal another repair source", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "runtime-guardian",
      taskFamily: "runtime",
      fingerprint: "runtime-failure",
      taskId: "runtime-1",
      now: 1_000,
    });
    coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "daily-audit",
      taskFamily: "audit",
      fingerprint: "audit-failure",
      taskId: "audit-1",
      now: 1_001,
    });

    const claimed = coordinator.claimDue({
      now: 2_000,
      leaseId: "daily-audit-lease",
      limit: 8,
      projectId: "tmux-claude-bot",
      excludeSources: ["runtime-guardian"],
    });

    expect(claimed.map((item) => item.source)).toEqual(["daily-audit"]);
    expect(coordinator.list().find((item) => item.source === "runtime-guardian")).toMatchObject({
      status: "pending",
    });
  });

  it("requeues an expired lease with bounded retry backoff", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    coordinator.enqueue({
      projectId: "project-a",
      projectPath: "/repo/a",
      source: "daily-audit",
      taskFamily: "audit",
      fingerprint: "timeout",
      taskId: "task-1",
      summary: "timeout",
      now: 1_000,
    });
    coordinator.claimDue({ now: 2_000, leaseId: "lease-1", leaseMs: 100, limit: 1 });

    expect(coordinator.reconcileExpiredLeases(2_101)).toBe(1);
    expect(coordinator.list()[0]).toMatchObject({
      status: "retry-wait",
      attempt: 1,
      nextAttemptAt: 2_101 + 30_000,
    });
    expect(coordinator.claimDue({ now: 2_102, leaseId: "lease-2", limit: 1 })).toEqual([]);
  });

  it("dead-letters a repair after the shared retry limit instead of scheduling forever", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const item = coordinator.enqueue({
      projectId: "project-a",
      projectPath: "/repo/a",
      source: "runtime-guardian",
      taskFamily: "terminal-system-gate-failure",
      fingerprint: "persistent-failure",
      taskId: "run-1",
      now: 1_000,
    });

    let now = 2_000;
    for (let attempt = 1; attempt <= 3; attempt++) {
      expect(
        coordinator.claimIds([item.id], { now, leaseId: `lease-${attempt}`, limit: 1 }),
      ).toHaveLength(1);
      coordinator.releaseForRetry(item.id, now + 1);
      now += 2_000_000;
    }

    expect(coordinator.list()[0]).toMatchObject({ status: "dead-letter", attempt: 3 });
    expect(coordinator.claimDue({ now: now + 2_000_000, leaseId: "too-late", limit: 1 })).toEqual(
      [],
    );
  });

  it("dead-letters an exhausted persisted repair before a consumer can reclaim it", () => {
    const store = new InMemoryRepairQueueStore();
    store.set("repair-legacy", {
      id: "repair-legacy",
      dedupeKey: "project-a|/repo/a|terminal-system-gate-failure|legacy",
      projectId: "project-a",
      projectPath: "/repo/a",
      source: "runtime-guardian",
      taskFamily: "terminal-system-gate-failure",
      fingerprint: "legacy",
      linkedTaskIds: ["run-legacy"],
      summaries: ["legacy retry"],
      status: "retry-wait",
      priority: 100,
      attempt: 14,
      createdAt: 1_000,
      updatedAt: 2_000,
      nextAttemptAt: 3_000,
    });
    const coordinator = new RepairCoordinator(store);

    expect(coordinator.claimDue({ now: 4_000, leaseId: "new", limit: 1 })).toEqual([]);
    expect(coordinator.list()[0]).toMatchObject({ status: "dead-letter", attempt: 14 });
  });

  it("prunes only terminal repair history after the bounded retention window", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const old = coordinator.enqueue({
      projectId: "project-a",
      projectPath: "/repo/a",
      source: "daily-audit",
      taskFamily: "audit",
      fingerprint: "old",
      taskId: "old",
      now: 1_000,
    });
    coordinator.markTerminal(old.id, "fixed", 2_000);
    coordinator.enqueue({
      projectId: "project-a",
      projectPath: "/repo/a",
      source: "daily-audit",
      taskFamily: "audit",
      fingerprint: "open",
      taskId: "open",
      now: 3_000,
    });
    const eightDays = 8 * 24 * 60 * 60 * 1000;
    const recent = coordinator.enqueue({
      projectId: "project-a",
      projectPath: "/repo/a",
      source: "daily-audit",
      taskFamily: "audit",
      fingerprint: "recent",
      taskId: "recent",
      now: eightDays,
    });
    coordinator.markTerminal(recent.id, "blocked", eightDays);

    expect(coordinator.pruneTerminal(eightDays + 2_000)).toBe(1);
    expect(coordinator.list().map((record) => record.linkedTaskIds[0])).toEqual(["open", "recent"]);
  });

  describe("pending ledger import ownership", () => {
    const ledgerRecord = (taskId: string) => ({
      taskId,
      source: "loop-engineering",
      name: "tmux-claude-bot architecture",
      status: "failed",
      repairStatus: "pending",
      failureKind: "dispatch-failed",
      scheduledAt: 1_000,
      updatedAt: 1_000,
    });
    const importContext = {
      projectId: "tmux-claude-bot",
      projectPath: "/repo/bot",
      now: 2_000,
    };
    const recoveryInput = {
      projectId: "tmux-claude-bot",
      projectPath: "/repo/bot",
      source: "project-recovery",
      taskFamily: "active-delegated-task",
      fingerprint: "invalid-final-summary",
      taskId: "task-owned",
      summary: "Recovery owns this task",
      now: 1_000,
    };

    it.each(["pending", "leased", "running", "retry-wait"] as const)(
      "preserves %s ownership across repeated import and reconciliation ticks",
      (status) => {
        const store = new InMemoryRepairQueueStore();
        const coordinator = new RepairCoordinator(store);
        const record = coordinator.enqueue(recoveryInput);
        const owner = {
          ...record,
          status,
          linkedTaskIds: ["task-owned", "task-linked"],
          attempt: 1,
          nextAttemptAt: 90_000,
          leaseId: "recovery-lease",
          leaseExpiresAt: 100_000,
          workOrderId: "recovery-work-order",
        };
        store.set(owner.id, owner);

        for (const now of [2_000, 3_000]) {
          coordinator.reconcileDuplicateTaskIds(now);
          expect(
            coordinator.importPending([ledgerRecord("task-owned"), ledgerRecord("task-linked")], {
              ...importContext,
              now,
            }),
          ).toBe(0);
          expect(coordinator.list()).toEqual([owner]);
        }
      },
    );

    it.each(["fixed", "blocked", "not-reproducible", "superseded", "dead-letter"] as const)(
      "allows direct ledger import after a %s recovery owner",
      (status) => {
        const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
        const owner = coordinator.enqueue(recoveryInput);
        coordinator.markTerminal(owner.id, status, 1_500);

        expect(coordinator.importPending([ledgerRecord("task-owned")], importContext)).toBe(1);
        expect(coordinator.list()).toHaveLength(2);
        expect(coordinator.list()[0]).toMatchObject({ id: owner.id, status });
      },
    );

    it.each([
      { source: "project-recovery", taskId: "unrelated-task" },
      { source: "runtime-guardian", taskId: "task-owned" },
    ])("allows import with an unrelated owner %j", (control) => {
      const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
      const owner = coordinator.enqueue({ ...recoveryInput, ...control });

      expect(coordinator.importPending([ledgerRecord("task-owned")], importContext)).toBe(1);
      expect(coordinator.list()).toHaveLength(2);
      expect(coordinator.list()[0]).toEqual(owner);
    });
  });

  it("imports bot-owned historical failures but does not claim unrelated projects", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const imported = coordinator.importPending(
      [
        {
          taskId: "loop:bot:1",
          source: "loop-engineering",
          name: "tmux-claude-bot architecture",
          scheduledAt: 1,
          status: "failed",
          repairStatus: "pending",
          summary: "old bot failure",
          updatedAt: 1,
        },
        {
          taskId: "loop:geo:1",
          source: "loop-engineering",
          name: "geo-backend architecture",
          scheduledAt: 1,
          status: "failed",
          repairStatus: "pending",
          summary: "target project failure",
          updatedAt: 1,
        },
      ],
      { projectId: "tmux-claude-bot", projectPath: "/repo/tmux-claude-bot", now: 2_000 },
    );

    expect(imported).toBe(1);
    expect(coordinator.list()).toHaveLength(1);
    expect(coordinator.list()[0]?.linkedTaskIds).toEqual(["loop:bot:1"]);
  });

  it("does not import a configured project whose name only shares the bot prefix", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const imported = coordinator.importPending(
      [
        {
          taskId: "loop:all-prs:1",
          source: "loop-engineering",
          name: "tmux-claude-bot-all-prs repository-pull-request-review",
          scheduledAt: 1,
          status: "failed",
          repairStatus: "pending",
          summary: "dispatch-failed",
          updatedAt: 1,
        },
      ],
      { projectId: "tmux-claude-bot", projectPath: "/repo/tmux-claude-bot", now: 2_000 },
    );

    expect(imported).toBe(0);
    expect(coordinator.list()).toEqual([]);
  });

  it("reconciles terminal ledger outcomes and supports explicit retry release", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const item = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "daily-audit",
      taskFamily: "audit",
      fingerprint: "failure",
      taskId: "task-1",
      now: 1_000,
    });
    coordinator.claimIds([item.id], { now: 2_000, leaseId: "lease", limit: 1 });
    expect(coordinator.markRunning(item.id, "wrong-lease", 2_001)).toBeUndefined();
    expect(coordinator.markRunning(item.id, "lease", 2_001)).toMatchObject({ status: "running" });
    expect(
      coordinator.reconcileFromLedger([{ taskId: "task-1", repairStatus: "fixed" }], 3_000),
    ).toBe(1);
    expect(coordinator.list()[0]).toMatchObject({ status: "fixed" });

    const retry = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "daily-audit",
      taskFamily: "other",
      fingerprint: "failure",
      taskId: "task-2",
      now: 4_000,
    });
    coordinator.claimIds([retry.id], { now: 4_000, leaseId: "lease-2", limit: 1 });
    expect(coordinator.releaseForRetry(retry.id, 4_001)).toMatchObject({
      status: "retry-wait",
      attempt: 1,
    });
    expect(coordinator.markTerminal(retry.id, "blocked", 4_002)).toMatchObject({
      status: "blocked",
    });
  });

  it("closes pending duplicates after every linked ledger outcome is terminal", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const item = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "active-delegated-task",
      fingerprint: "invalid-final-summary",
      taskId: "task-1",
      now: 1_000,
    });
    coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "active-delegated-task",
      fingerprint: "invalid-final-summary",
      taskId: "task-2",
      now: 1_001,
    });

    expect(
      coordinator.reconcileFromLedger(
        [
          { taskId: "task-1", repairStatus: "fixed" },
          { taskId: "task-2", repairStatus: "superseded" },
        ],
        2_000,
      ),
    ).toBe(1);
    expect(coordinator.list()).toEqual([expect.objectContaining({ id: item.id, status: "fixed" })]);
  });

  it("treats not-needed ledger outcomes as terminal queue cleanup", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const item = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "active-delegated-task",
      fingerprint: "historical-recovery",
      taskId: "task-success",
      now: 1_000,
    });

    expect(
      coordinator.reconcileFromLedger(
        [{ taskId: "task-success", repairStatus: "not-needed" }],
        2_000,
      ),
    ).toBe(1);
    expect(coordinator.list()).toEqual([expect.objectContaining({ id: item.id, status: "fixed" })]);
  });

  it("blocks stale queues when a linked historical task is missing but known outcomes are terminal", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const item = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "active-delegated-task",
      fingerprint: "historical-recovery",
      taskId: "task-known",
      now: 1_000,
    });
    coordinator.linkTaskIds(item.id, ["task-missing"], 1_001);

    expect(
      coordinator.reconcileFromLedger([{ taskId: "task-known", repairStatus: "blocked" }], 2_000),
    ).toBe(1);
    expect(coordinator.list()).toEqual([expect.objectContaining({ status: "blocked" })]);
  });

  it("keeps recovery queues open when a linked recovery task is still settling", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const item = coordinator.enqueue({
      projectId: "net-auto-switch-all-prs",
      projectPath: "/repo/net-auto-switch",
      source: "project-recovery",
      taskFamily: "repository-pull-request-review",
      fingerprint: "invalid-final-summary",
      taskId: "autopilot:old-net-auto-switch",
      now: 1_000,
    });
    coordinator.linkTaskIds(item.id, ["autopilot:running-net-auto-switch"], 1_001);

    expect(
      coordinator.reconcileFromLedger(
        [
          { taskId: "autopilot:old-net-auto-switch", repairStatus: "blocked" },
          { taskId: "autopilot:running-net-auto-switch", status: "running" },
        ],
        2_000,
      ),
    ).toBe(0);
    expect(coordinator.list()).toEqual([expect.objectContaining({ status: "pending" })]);
  });

  it("supersedes duplicate active repairs for the same task in favor of project recovery", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const botRepair = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "loop-engineering",
      taskFamily: "repository-pull-request-review",
      fingerprint: "dispatch-failed",
      taskId: "task-duplicate",
      now: 1_000,
    });
    coordinator.claimIds([botRepair.id], { now: 1_001, leaseId: "bot", limit: 1 });
    const projectRepair = coordinator.enqueue({
      projectId: "target-project",
      projectPath: "/repo/target-project",
      source: "project-recovery",
      taskFamily: "repository-pull-request-review",
      fingerprint: "dispatch-failed",
      taskId: "task-duplicate",
      now: 1_002,
    });
    coordinator.claimIds([projectRepair.id], { now: 1_003, leaseId: "project", limit: 1 });

    expect(coordinator.reconcileDuplicateTaskIds(2_000)).toBe(1);
    expect(coordinator.list()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: botRepair.id, status: "superseded" }),
        expect.objectContaining({ id: projectRepair.id, status: "leased" }),
      ]),
    );
  });

  it("keeps aggregate repair findings that share only a derived WorkOrder task ID", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const fluent = coordinator.enqueue({
      projectId: "fluent-frame",
      projectPath: "/repo/fluent-frame",
      source: "runtime-guardian",
      taskFamily: "terminal-system-gate-failure",
      fingerprint: "fluent failure",
      taskId: "run-fluent",
      now: 1_000,
    });
    const english = coordinator.enqueue({
      projectId: "english-pilot",
      projectPath: "/repo/english-pilot",
      source: "runtime-guardian",
      taskFamily: "terminal-invalid-output",
      fingerprint: "english failure",
      taskId: "run-english",
      now: 1_001,
    });
    coordinator.claimIds([fluent.id, english.id], {
      now: 1_002,
      leaseId: "aggregate",
      limit: 2,
    });
    coordinator.markRunning(fluent.id, "aggregate", 1_003);
    coordinator.markRunning(english.id, "aggregate", 1_003);
    coordinator.attachWorkOrder(fluent.id, "aggregate-repair", 1_004);
    coordinator.attachWorkOrder(english.id, "aggregate-repair", 1_004);
    coordinator.linkTaskIds(fluent.id, ["autopilot:aggregate-repair"], 1_002);
    coordinator.linkTaskIds(english.id, ["autopilot:aggregate-repair"], 1_002);

    expect(coordinator.reconcileDuplicateTaskIds(2_000)).toBe(0);
    expect(coordinator.list()).toEqual([
      expect.objectContaining({ id: fluent.id, status: "running" }),
      expect.objectContaining({ id: english.id, status: "running" }),
    ]);

    coordinator.releaseForRetry(fluent.id, 2_001, { detachWorkOrder: true });
    coordinator.releaseForRetry(english.id, 2_001, { detachWorkOrder: true });
    expect(coordinator.reconcileDuplicateTaskIds(2_002)).toBe(0);
    expect(coordinator.list()).toEqual([
      expect.objectContaining({ id: fluent.id, status: "retry-wait" }),
      expect.objectContaining({ id: english.id, status: "retry-wait" }),
    ]);
    expect(coordinator.list().every((record) => record.workOrderId === undefined)).toBe(true);
  });

  it("supersedes a stale terminal project-recovery record when the same task reopens", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const first = coordinator.enqueue({
      projectId: "alcove",
      projectPath: "/repo/alcove",
      source: "project-recovery",
      taskFamily: "architecture",
      fingerprint: "handoff",
      taskId: "task-1",
      now: 1_000,
    });
    coordinator.markTerminal(first.id, "blocked", 1_100);
    const reopened = coordinator.enqueue({
      projectId: "alcove",
      projectPath: "/repo/alcove",
      source: "project-recovery",
      taskFamily: "architecture",
      fingerprint: "handoff",
      taskId: "task-1",
      now: 2_000,
    });

    expect(reopened.id).toBe(first.id);
    expect(coordinator.list().find((item) => item.id === first.id)?.status).toBe("pending");
  });
});
