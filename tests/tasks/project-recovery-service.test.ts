import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { writeLoopSupervisorWorkOrderState } from "../../src/core/loop/supervisor-state.js";
import {
  reconcileProjectRecoveryArtifacts,
  runProjectRecoveryPass,
} from "../../src/core/tasks/project-recovery-service.js";
import {
  InMemoryRepairQueueStore,
  RepairCoordinator,
} from "../../src/core/tasks/repair-coordinator.js";

const originalStateDir = process.env.TCB_STATE_DIR;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (originalStateDir === undefined) delete process.env.TCB_STATE_DIR;
  else process.env.TCB_STATE_DIR = originalStateDir;
});

describe("project recovery service", () => {
  it("reconsiders an original supervisor timeout despite incidental conflict prose", async () => {
    const stateDir = join(tmpdir(), `project-recovery-timeout-${Date.now()}`);
    process.env.TCB_STATE_DIR = stateDir;
    await mkdir(stateDir, { recursive: true });
    const reportPath = join(stateDir, "report.md");
    await writeFile(reportPath, "A conflicting queue prefix needs a bounded bot-owned regression.");
    const dispatch = vi.fn(async () => ({ status: "queued" as const, runId: "run-2" }));
    const result = await runProjectRecoveryPass({
      now: 2000,
      records: [
        {
          taskId: "autopilot:run-1",
          source: "autopilot-delegate",
          name: "suite active delegated task",
          status: "failed",
          error: "loop supervisor work order timed out",
          summary:
            "Recovery classification: needs-owner-decision; evidence requires a project-owner or PR decision",
          scheduledAt: 1000,
          updatedAt: 1500,
          repairStatus: "blocked",
          reportPath,
        },
      ],
      config: {
        projects: [{ id: "suite", name: "Suite", path: "/repo/suite" }],
        repositories: [],
        workspaces: [],
      },
      coordinator: new RepairCoordinator(new InMemoryRepairQueueStore()),
      updateRepairStatus: vi.fn(),
      dispatch,
      canonicalize: (path) => path,
    });
    expect(result).toMatchObject({ dispatched: 1, ownerDecision: 0 });
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        classification: expect.objectContaining({ classification: "retryable" }),
      }),
    );
  });

  it.each([
    ["suite", "retry", true],
    ["suite", "mixed", false],
    ["suite", "manual-gate", false],
    ["other", "retry", false],
    ["suite", "manual-review", false],
    ["suite", "invalid", false],
  ] as const)(
    "validates structured PR retry identity and decisions (%s, %s)",
    async (projectId, outcome, retryable) => {
      vi.spyOn(Date, "now").mockReturnValue(1000);
      const stateDir = await mkdtemp(join(tmpdir(), "project-recovery-pr-retry-"));
      process.env.TCB_STATE_DIR = stateDir;
      const reportPath = join(stateDir, "review");
      await mkdir(reportPath, { recursive: true });
      await writeFile(
        join(reportPath, "work-order.json"),
        JSON.stringify({
          id: "review-1",
          projectId: "suite",
          task: { kind: "repository-pull-request-review" },
        }),
      );
      await writeFile(
        join(reportPath, "supervisor-final-summary.json"),
        JSON.stringify({
          status: "blocked",
          projectId,
          actionsTaken: ["Inspected draft and conflict labels; no restriction found."],
          delegatedTasks: [],
          finalVerification: "failed",
          commits: [],
          followUps: ["Automatically retry verification."],
          pullRequestDecisions: [
            ...(outcome === "mixed"
              ? [
                  {
                    number: 2,
                    repository: "example/suite",
                    outcome: "manual-review",
                    boundary: "product-decision",
                    evidence: ["Owner must choose a product design."],
                    nextStep: "Obtain owner decision.",
                  },
                ]
              : []),
            {
              number: 1,
              repository: "example/suite",
              outcome: outcome === "mixed" || outcome === "manual-gate" ? "retry" : outcome,
              evidence: ["Local verification timed out."],
              nextStep: "Retry bounded verification.",
            },
          ],
        }),
      );
      if (outcome === "manual-gate")
        await writeFile(
          join(reportPath, "system-gate.json"),
          JSON.stringify({
            accepted: true,
            resultStatus: "blocked",
            repairDisposition: "target-or-external-blocker",
            findings: [{ retry: "manual" }],
          }),
        );
      const dispatch = vi.fn(async () => ({ status: "queued" as const, runId: "run-2" }));
      const result = await runProjectRecoveryPass({
        now: 2000,
        records: [
          {
            taskId: "loop:pr-review:suite:1000",
            source: "loop-engineering",
            name: "suite repository review",
            status: "failed",
            error: "blocked",
            failureKind: "external-ci",
            scheduledAt: 1000,
            updatedAt: 1500,
            repairStatus: "blocked",
            reportPath,
          },
        ],
        config: {
          projects: [],
          repositories: [{ id: "suite", path: "/repo/suite" }],
          workspaces: [],
        },
        coordinator: new RepairCoordinator(new InMemoryRepairQueueStore()),
        updateRepairStatus: vi.fn(),
        dispatch,
        canonicalize: (path) => path,
      });
      expect(result).toMatchObject({
        dispatched: retryable ? 1 : 0,
        ownerDecision: retryable || outcome === "manual-gate" ? 0 : 1,
      });
      if (retryable)
        expect(dispatch).toHaveBeenCalledWith(
          expect.objectContaining({
            classification: expect.objectContaining({ classification: "retryable" }),
          }),
        );
    },
  );

  it("preserves external terminal outcomes before a large WorkOrder prompt", async () => {
    const stateDir = join(tmpdir(), `project-recovery-external-${Date.now()}`);
    process.env.TCB_STATE_DIR = stateDir;
    const reportPath = join(stateDir, "loop-runs", "suite", "run-1");
    await mkdir(reportPath, { recursive: true });
    await writeFile(
      join(reportPath, "work-order.json"),
      JSON.stringify({
        projectId: "suite",
        targetScore: 95,
        goal: "retry dispatch ".repeat(4000),
      }),
    );
    await writeFile(
      join(reportPath, "supervisor-summary.json"),
      JSON.stringify({
        result: { reason: "RalphWorks declared needs_input; no native fallback is allowed" },
      }),
    );
    const dispatch = vi.fn(async () => ({ status: "queued" as const, runId: "run-2" }));
    const updateRepairStatus = vi.fn();
    const result = await runProjectRecoveryPass({
      now: 2000,
      records: [
        {
          taskId: "loop:suite:security-maintenance:1000",
          source: "loop-engineering",
          name: "suite security-maintenance",
          status: "failed",
          error: "dispatch-failed",
          scheduledAt: 1000,
          updatedAt: 1500,
          repairStatus: "pending",
          reportPath,
        },
      ],
      config: {
        projects: [{ id: "suite", name: "Suite", path: "/repo/suite" }],
        repositories: [],
        workspaces: [],
      },
      coordinator: new RepairCoordinator(new InMemoryRepairQueueStore()),
      updateRepairStatus,
      dispatch,
      canonicalize: (path) => path,
    });
    expect(result).toMatchObject({ waitingExternal: 1, dispatched: 0 });
    expect(dispatch).not.toHaveBeenCalled();
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:suite:security-maintenance:1000",
      "blocked",
      expect.stringContaining("waiting-external"),
    );
  });

  it.each([
    "assessment scoring contract",
    "control request timed out",
    "RalphWorks declared needs_input; no native fallback is allowed",
  ])("does not classify WorkOrder instructions as outcomes: %s", async (phrase) => {
    const stateDir = join(tmpdir(), `project-recovery-instructions-${Date.now()}`);
    process.env.TCB_STATE_DIR = stateDir;
    const reportPath = join(stateDir, "loop-runs", "suite", "run-1");
    await mkdir(reportPath, { recursive: true });
    await writeFile(
      join(reportPath, "work-order.json"),
      JSON.stringify({
        projectId: "suite",
        task: { requirement: `Project: suite-repository\nInvestigate ${phrase}` },
        goal: `${phrase} `.repeat(4000),
        targetScore: 95,
      }),
    );
    const dispatch = vi.fn(async () => ({ status: "queued" as const, runId: "run-2" }));
    const updateRepairStatus = vi.fn();
    const result = await runProjectRecoveryPass({
      now: 2000,
      records: [
        {
          taskId: "autopilot:run-1",
          source: "autopilot-delegate",
          name: "suite active delegated task",
          status: "failed",
          error: "network timeout",
          scheduledAt: 1000,
          updatedAt: 1500,
          repairStatus: "pending",
          reportPath,
        },
      ],
      config: {
        projects: [],
        repositories: [{ id: "suite-repository", path: "/repo/suite" }],
        workspaces: [],
      },
      coordinator: new RepairCoordinator(new InMemoryRepairQueueStore()),
      updateRepairStatus,
      dispatch,
      canonicalize: (path) => path,
    });
    expect(result).toMatchObject({ waitingExternal: 1, dispatched: 0, unconfigured: 0 });
    expect(dispatch).not.toHaveBeenCalled();
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:run-1",
      "blocked",
      "Recovery classification: waiting-external; evidence points to an external service or execution dependency",
    );
  });

  it.each([true, false])(
    "validates member repositories for workspace recovery: %s",
    async (valid) => {
      const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
      const dispatch = vi.fn(async () => ({
        status: "queued" as const,
        runId: "workspace-recovery",
      }));
      const verifyProjectPath = vi.fn(
        (path: string) => path === "/repo/suite/api" || (valid && path === "/repo/suite/web"),
      );
      const result = await runProjectRecoveryPass({
        now: 2_000,
        records: [
          {
            taskId: "loop:workspace:suite:bug-fix:1",
            source: "loop-engineering",
            name: "suite workspace bug fix",
            status: "missing",
            summary:
              "Recovery classification: needs-owner-decision; configured project is unavailable or ambiguous. evidence points to a recoverable environment or orchestration failure",
            scheduledAt: 1_000,
            updatedAt: 1_500,
            repairStatus: "blocked",
          },
        ],
        config: {
          projects: [],
          repositories: [],
          workspaces: [
            {
              id: "suite",
              name: "Suite",
              root: "/repo/suite",
              repositories: [{ path: "/repo/suite/api" }, { path: "/repo/suite/web" }],
            },
          ],
        },
        coordinator,
        dispatch,
        verifyProjectPath,
        canonicalize: (path) => path,
        updateRepairStatus: vi.fn(),
      });
      expect(verifyProjectPath).not.toHaveBeenCalledWith("/repo/suite");
      expect(result).toMatchObject({ dispatched: valid ? 1 : 0, unconfigured: valid ? 0 : 1 });
      if (valid)
        expect(dispatch).toHaveBeenCalledWith(
          expect.objectContaining({
            target: expect.objectContaining({
              kind: "workspace",
              repositoryPaths: ["/repo/suite/api", "/repo/suite/web"],
            }),
          }),
        );
      else expect(dispatch).not.toHaveBeenCalled();
    },
  );

  it("uses WorkOrder evidence to recover active-delegate records for repository targets", async () => {
    const stateDir = join(tmpdir(), `project-recovery-work-order-${Date.now()}`);
    process.env.TCB_STATE_DIR = stateDir;
    const reportPath = join(stateDir, "loop-runs", "net-auto-switch", "run-1");
    await mkdir(reportPath, { recursive: true });
    await writeFile(
      join(reportPath, "work-order.json"),
      JSON.stringify({
        id: "run-1",
        projectId: "net-auto-switch",
        task: {
          kind: "active-delegated-task",
          requirement:
            "Historical scheduled task recovery for a configured project.\nProject: net-auto-switch-all-prs\nRepository: /repo/net-auto-switch\n",
        },
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const dispatch = vi.fn(async () => ({ status: "queued" as const, runId: "run-2" }));
    const updateRepairStatus = vi.fn();

    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:run-1",
          source: "autopilot-delegate",
          name: "net-auto-switch active delegated task",
          status: "failed",
          error: "blocked",
          failureKind: "invalid-final-summary",
          summary:
            "Recovery classification: needs-owner-decision; configured project is unavailable or ambiguous.",
          reportPath,
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "blocked",
        },
      ],
      config: {
        projects: [],
        repositories: [{ id: "net-auto-switch-all-prs", path: "/repo/net-auto-switch" }],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus,
      dispatch,
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ unconfigured: 0, dispatched: 1 });
    expect(coordinator.list()[0]).toMatchObject({ status: "running", workOrderId: "run-2" });
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        target: expect.objectContaining({
          kind: "repository",
          id: "net-auto-switch-all-prs",
        }),
      }),
    );
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:run-1",
      "running",
      "Project recovery delegated run run-2.",
    );
  });

  it("uses sidecar WorkOrder evidence when reportPath points at supervisor markdown", async () => {
    const stateDir = join(tmpdir(), `project-recovery-markdown-report-${Date.now()}`);
    process.env.TCB_STATE_DIR = stateDir;
    const reportDir = join(stateDir, "loop-runs", "net-auto-switch", "run-md");
    await mkdir(reportDir, { recursive: true });
    const reportPath = join(reportDir, "supervisor.md");
    await writeFile(reportPath, "Supervisor failed before final summary.\n".repeat(2_000));
    await writeFile(
      join(reportDir, "work-order.json"),
      JSON.stringify({
        id: "run-md",
        task: {
          kind: "active-delegated-task",
          requirement:
            "Historical scheduled task recovery for a configured project.\nProject: net-auto-switch-all-prs\nRepository: /repo/net-auto-switch\n",
        },
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const dispatch = vi.fn(async () => ({ status: "queued" as const, runId: "run-next" }));

    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:net-auto-switch:active-delegated-task:run-md",
          source: "loop-engineering",
          name: "net-auto-switch active-delegated-task",
          status: "failed",
          error: "blocked",
          failureKind: "invalid-final-summary",
          summary:
            "Recovery classification: needs-owner-decision; configured project is unavailable or ambiguous. supervisor completion evidence is invalid or incomplete and can be retried",
          reportPath,
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "blocked",
        },
      ],
      config: {
        projects: [],
        repositories: [{ id: "net-auto-switch-all-prs", path: "/repo/net-auto-switch" }],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus: vi.fn(),
      dispatch,
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ unconfigured: 0, dispatched: 1 });
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        target: expect.objectContaining({ id: "net-auto-switch-all-prs" }),
      }),
    );
  });

  it("defers a second recovery instead of creating a same-project duplicate", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const active = coordinator.enqueue({
      projectId: "geo",
      projectPath: "/repo/geo",
      source: "project-recovery",
      taskFamily: "bug-fix",
      fingerprint: "old-failure",
      taskId: "loop:geo:bug-fix:1",
      now: 1_000,
    });
    coordinator.claimIds([active.id], { now: 1_001, leaseId: "active", limit: 1 });
    const updateRepairStatus = vi.fn();

    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:bug-fix:2",
          source: "loop-engineering",
          name: "geo bug-fix",
          status: "failed",
          summary: "supervisor-failed because worker handoff failed",
          scheduledAt: 1_500,
          updatedAt: 1_900,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [{ id: "geo", name: "Geo", path: "/repo/geo" }],
        repositories: [],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus,
      dispatch: vi.fn(),
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ enqueued: 0, deferred: 1, dispatched: 0 });
    expect(coordinator.list()).toHaveLength(1);
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:bug-fix:2",
      "pending",
      expect.stringContaining("active recovery"),
    );
  });

  it("uses stable project-recovery fingerprints for missing expected records", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const summary =
      "loop-engineering schedule discovered; no explicit run record was found yet; Reconciled missing expected task after its scheduled time passed without a run record.";
    const repeatedSummary = `${summary} / ${summary} / ${summary}`;

    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:bug-fix:1",
          source: "loop-engineering",
          name: "geo bug-fix",
          status: "missing",
          summary,
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
        {
          taskId: "loop:geo:test-coverage:2",
          source: "loop-engineering",
          name: "geo test-coverage",
          status: "missing",
          summary: repeatedSummary,
          scheduledAt: 1_100,
          updatedAt: 1_600,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [{ id: "geo", name: "Geo", path: "/repo/geo" }],
        repositories: [],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus: vi.fn(),
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ enqueued: 1, dispatched: 0 });
    expect(coordinator.list()).toEqual([
      expect.objectContaining({
        source: "project-recovery",
        fingerprint: "missing-run-record",
        linkedTaskIds: ["loop:geo:bug-fix:1", "loop:geo:test-coverage:2"],
      }),
    ]);
    expect(coordinator.list()[0]?.dedupeKey).not.toContain(summary);
  });

  it("counts immediate dispatch blocks as deferred recovery work", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const updateRepairStatus = vi.fn();

    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:bug-fix:quiet",
          source: "loop-engineering",
          name: "geo bug-fix",
          status: "failed",
          summary: "supervisor-failed because worker handoff failed",
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [{ id: "geo", name: "Geo", path: "/repo/geo" }],
        repositories: [],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus,
      dispatch: vi.fn(async () => ({
        status: "blocked" as const,
        detail: "automation admission deferred: quiet-hours",
      })),
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ enqueued: 1, deferred: 1, dispatched: 0 });
    expect(coordinator.list()).toEqual([
      expect.objectContaining({ source: "project-recovery", status: "pending", attempt: 0 }),
    ]);
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:bug-fix:quiet",
      "pending",
      "Recovery dispatch deferred: automation admission deferred: quiet-hours",
    );
  });

  it("does not claim or consume retries while a live project WorkOrder owns the project", async () => {
    process.env.TCB_STATE_DIR = join(tmpdir(), `project-recovery-live-${Date.now()}`);
    const now = Date.now();
    writeLoopSupervisorWorkOrderState({
      workOrder: {
        id: "live-recovery",
        projectId: "geo",
        projectName: "Geo",
        projectPath: "/repo/geo",
        scheduledAt: now,
        requiredFinalMarker: "[done]",
        task: { kind: "active-delegated-task" },
      } as never,
      supervisorSession: "tmux_proj_loop-supervisor-1",
      status: "in-flight",
      now,
    });
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "geo",
      projectPath: "/repo/geo",
      source: "project-recovery",
      taskFamily: "bug-fix",
      fingerprint: "worker-handoff",
      taskId: "loop:geo:bug-fix:live",
      now,
    });
    const dispatch = vi.fn();
    const updateRepairStatus = vi.fn();

    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:bug-fix:live",
          source: "loop-engineering",
          name: "geo bug-fix",
          status: "failed",
          summary: "supervisor-failed because worker handoff failed",
          scheduledAt: now,
          updatedAt: now,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [{ id: "geo", name: "Geo", path: "/repo/geo" }],
        repositories: [],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus,
      dispatch,
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ deferred: 1, dispatched: 0 });
    expect(dispatch).not.toHaveBeenCalled();
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "pending",
      attempt: 0,
    });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:bug-fix:live",
      "pending",
      expect.stringContaining("active WorkOrder"),
    );
  });

  it("does not dispatch while a nonterminal WorkOrder final summary awaits settlement", async () => {
    process.env.TCB_STATE_DIR = join(tmpdir(), `project-recovery-settling-${Date.now()}`);
    const now = Date.now();
    const runId = "settling-recovery";
    const runDir = join(process.env.TCB_STATE_DIR, "loop-runs", "geo", runId);
    writeLoopSupervisorWorkOrderState({
      workOrder: {
        id: runId,
        projectId: "geo",
        projectName: "Geo",
        projectPath: "/repo/geo",
        scheduledAt: now,
        requiredFinalMarker: "[done]",
        finalSummaryPath: join(runDir, "supervisor-final-summary.json"),
        task: { kind: "active-delegated-task" },
      } as never,
      supervisorSession: "tmux_proj_loop-supervisor-1",
      status: "in-flight",
      now,
    });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "completed",
        projectId: "geo",
        actionsTaken: [],
        delegatedTasks: [],
        finalVerification: "passed",
        commits: [],
        followUps: [],
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "geo",
      projectPath: "/repo/geo",
      source: "project-recovery",
      taskFamily: "bug-fix",
      fingerprint: "worker-handoff",
      taskId: "loop:geo:bug-fix:settling",
      now,
    });
    const dispatch = vi.fn();
    const updateRepairStatus = vi.fn();

    const result = await runProjectRecoveryPass({
      now: now + 1,
      records: [
        {
          taskId: "loop:geo:bug-fix:settling",
          source: "loop-engineering",
          name: "geo bug-fix",
          status: "failed",
          summary: "supervisor-failed because worker handoff failed",
          scheduledAt: now,
          updatedAt: now,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [{ id: "geo", name: "Geo", path: "/repo/geo" }],
        repositories: [],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus,
      dispatch,
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ deferred: 1, dispatched: 0 });
    expect(dispatch).not.toHaveBeenCalled();
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "pending",
      attempt: 0,
    });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:bug-fix:settling",
      "pending",
      expect.stringContaining("active WorkOrder"),
    );
  });

  it("does not dispatch while a failed WorkOrder final summary awaits settlement", async () => {
    process.env.TCB_STATE_DIR = join(tmpdir(), `project-recovery-recoverable-failed-${Date.now()}`);
    const now = Date.now();
    const runId = "recoverable-failed-recovery";
    const runDir = join(process.env.TCB_STATE_DIR, "loop-runs", "geo", runId);
    const finalSummaryPath = join(runDir, "supervisor-final-summary.json");
    writeLoopSupervisorWorkOrderState({
      workOrder: {
        id: runId,
        projectId: "geo",
        projectName: "Geo",
        projectPath: "/repo/geo",
        scheduledAt: now,
        requiredFinalMarker: "[done]",
        finalSummaryPath,
        task: { kind: "active-delegated-task" },
      } as never,
      supervisorSession: "tmux_proj_loop-supervisor-1",
      status: "failed",
      resultStatus: "invalid-output",
      now,
    });
    await writeFile(
      finalSummaryPath,
      JSON.stringify({
        status: "completed",
        projectId: "geo",
        actionsTaken: [],
        delegatedTasks: [],
        finalVerification: "passed",
        commits: [],
        followUps: [],
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "geo",
      projectPath: "/repo/geo",
      source: "project-recovery",
      taskFamily: "bug-fix",
      fingerprint: "worker-handoff",
      taskId: "loop:geo:bug-fix:recoverable-failed",
      now,
    });
    const dispatch = vi.fn();
    const updateRepairStatus = vi.fn();

    const result = await runProjectRecoveryPass({
      now: now + 1,
      records: [
        {
          taskId: "loop:geo:bug-fix:recoverable-failed",
          source: "loop-engineering",
          name: "geo bug-fix",
          status: "failed",
          summary: "supervisor-failed because worker handoff failed",
          scheduledAt: now,
          updatedAt: now,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [{ id: "geo", name: "Geo", path: "/repo/geo" }],
        repositories: [],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus,
      dispatch,
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ deferred: 1, dispatched: 0 });
    expect(dispatch).not.toHaveBeenCalled();
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "pending",
      attempt: 0,
    });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:bug-fix:recoverable-failed",
      "pending",
      expect.stringContaining("active WorkOrder"),
    );
  });

  it.each(["terminal-recovery", "new", "unbound", "leased"])(
    "checks recovery owner %s before releasing at admission",
    async (owner) => {
      vi.useFakeTimers({ now: 2000 });
      process.env.TCB_STATE_DIR = await mkdtemp(join(tmpdir(), "project-recovery-terminal-"));
      writeLoopSupervisorWorkOrderState({
        workOrder: {
          id: "terminal-recovery",
          projectId: "geo",
          projectName: "Geo",
          projectPath: "/repo/geo",
          scheduledAt: 1_000,
          requiredFinalMarker: "[done]",
          task: { kind: "active-delegated-task" },
        } as never,
        supervisorSession: "tmux_proj_loop-supervisor-1",
        status: "failed",
        resultStatus: "invalid-output",
        now: 1_500,
      });
      const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
      const active = coordinator.enqueue({
        projectId: "geo",
        projectPath: "/repo/geo",
        source: "project-recovery",
        taskFamily: "bug-fix",
        fingerprint: "old-failure",
        taskId: "autopilot:terminal-recovery",
        now: 1_000,
      });
      coordinator.claimIds([active.id], { now: 1_001, leaseId: "active", limit: 1 });

      if (owner !== "leased") coordinator.markRunning(active.id, "active", 1001);
      if (owner !== "unbound" && owner !== "leased")
        coordinator.attachWorkOrder(active.id, owner, 1001);
      const result = await runProjectRecoveryPass({
        now: 2_000,
        records: [
          {
            taskId: "loop:geo:bug-fix:2",
            source: "loop-engineering",
            name: "geo bug-fix",
            status: "failed",
            summary: "supervisor-failed because worker handoff failed",
            scheduledAt: 1_500,
            updatedAt: 1_900,
            repairStatus: "pending",
          },
        ],
        config: {
          projects: [{ id: "geo", name: "Geo", path: "/repo/geo" }],
          repositories: [],
          workspaces: [],
        },
        coordinator,
        updateRepairStatus: vi.fn(),
        canonicalize: (path) => path,
      });

      if (owner !== "terminal-recovery") {
        expect(result).toMatchObject({ deferred: 1, dispatched: 0 });
        expect(coordinator.list()[0]).toMatchObject({ leaseId: "active" });
        return;
      }
      expect(result).toMatchObject({ deferred: 0, dispatched: 0 });
      expect(coordinator.list()[0]).toMatchObject({
        status: "pending",
        recoveryRelease: { workOrderId: "terminal-recovery" },
      });
    },
  );

  it("closes a delegated recovery from an authoritative successful final summary", async () => {
    const root = join(tmpdir(), `project-recovery-${Date.now()}`);
    const runDir = join(root, "run");
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "completed",
        projectId: "geo",
        actionsTaken: ["restored worker environment"],
        delegatedTasks: [],
        finalVerification: "passed",
        reviewGate: {
          preMutationReview: ["reviewed the failure"],
          postMutationReview: ["reviewed the repair"],
          aiReview: "not-applicable",
          deterministicGates: [{ name: " tests ", result: "passed" }],
          decision: "pass",
          notes: "verified",
        },
        commits: [],
        followUps: [],
      }),
    );
    await writeFile(
      join(runDir, "system-gate.json"),
      JSON.stringify({
        workOrderId: "run",
        projectId: "geo",
        resultStatus: "completed",
        accepted: true,
        failures: [],
        supervisorReviewGate: {
          preMutationReview: ["reviewed the failure"],
          postMutationReview: ["reviewed the repair"],
          aiReview: "not-applicable",
          deterministicGates: [{ name: "tests", result: "passed" }],
          decision: "pass",
          notes: ["verified"],
        },
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "geo",
      projectPath: "/repo/geo",
      source: "project-recovery",
      taskFamily: "bug-fix",
      fingerprint: "worker-not-consumed",
      taskId: "loop:geo:bug-fix:3",
      now: 1_000,
    });
    coordinator.claimIds([queue.id], { now: 1_001, leaseId: "recovery", limit: 1 });
    coordinator.markRunning(queue.id, "recovery", 1_001);
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:bug-fix:3",
          source: "loop-engineering",
          name: "geo bug-fix",
          status: "failed",
          summary: "Project recovery delegated run recovery.",
          reportPath: join(runDir, "supervisor-final-summary.json"),
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 1, fixed: 1, blocked: 0 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:bug-fix:3",
      "fixed",
      expect.stringContaining("authoritative supervisor final summary"),
    );
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "fixed",
    });
  });

  it("closes a failed Autopilot record from its passing authoritative final summary", async () => {
    const runDir = join(tmpdir(), `project-recovery-autopilot-summary-${Date.now()}`);
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "completed",
        projectId: "bot",
        actionsTaken: ["verified existing repair"],
        delegatedTasks: [],
        finalVerification: "passed",
        reviewGate: { decision: "pass" },
        commits: [],
        followUps: [],
      }),
    );
    await writeFile(
      join(runDir, "system-gate.json"),
      JSON.stringify({
        workOrderId: runDir.split("/").at(-1),
        projectId: "bot",
        resultStatus: "completed",
        accepted: true,
        supervisorReviewGate: { decision: "pass" },
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "bot",
      projectPath: "/repo/bot",
      source: "project-recovery",
      taskFamily: "active delegated task",
      fingerprint: "missing-system-gate",
      taskId: "autopilot:completed-before-restart",
      now: 1_000,
    });
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:completed-before-restart",
          source: "autopilot-delegate",
          name: "bot active delegated task",
          status: "failed",
          error: "missing system gate during the earlier reconciliation pass",
          reportPath: runDir,
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 1, fixed: 1, blocked: 0 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:completed-before-restart",
      "fixed",
      expect.stringContaining("authoritative supervisor final summary"),
    );
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "fixed",
    });
  });

  it.each([
    ["missing", undefined],
    ["malformed", ["not-a-system-gate"]],
    [
      "rejected",
      {
        workOrderId: "run",
        projectId: "geo",
        resultStatus: "completed",
        accepted: false,
        supervisorReviewGate: { decision: "pass" },
      },
    ],
    [
      "wrong work order",
      {
        workOrderId: "another-run",
        projectId: "geo",
        resultStatus: "completed",
        accepted: true,
        supervisorReviewGate: { decision: "pass" },
      },
    ],
    [
      "wrong result",
      {
        workOrderId: "run",
        projectId: "geo",
        resultStatus: "blocked",
        accepted: true,
        supervisorReviewGate: { decision: "pass" },
      },
    ],
    [
      "wrong project",
      {
        workOrderId: "run",
        projectId: "another-project",
        resultStatus: "completed",
        accepted: true,
        supervisorReviewGate: { decision: "pass" },
      },
    ],
    [
      "reported failures",
      {
        workOrderId: "run",
        projectId: "geo",
        resultStatus: "completed",
        accepted: true,
        supervisorReviewGate: { decision: "pass" },
        failures: ["required CI failed"],
      },
    ],
    [
      "malformed failures",
      {
        workOrderId: "run",
        projectId: "geo",
        resultStatus: "completed",
        accepted: true,
        supervisorReviewGate: { decision: "pass" },
        failures: "required CI failed",
      },
    ],
    [
      "null failures",
      {
        workOrderId: "run",
        projectId: "geo",
        resultStatus: "completed",
        accepted: true,
        supervisorReviewGate: { decision: "pass" },
        failures: null,
      },
    ],
    [
      "wrong revision",
      {
        workOrderId: "run",
        projectId: "geo",
        resultStatus: "completed",
        accepted: true,
        supervisorReviewGate: { decision: "block" },
      },
    ],
  ])("keeps a passing recovery retryable when its system gate is %s", async (_case, gate) => {
    vi.useFakeTimers({ now: 2000 });
    const root = await mkdtemp(join(tmpdir(), "project-recovery-gate-"));
    process.env.TCB_STATE_DIR = root;
    const runDir = join(root, "run");
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "completed",
        projectId: "geo",
        actionsTaken: ["restored worker environment"],
        delegatedTasks: [],
        finalVerification: "passed",
        reviewGate: { decision: "pass" },
        commits: [],
        followUps: [],
      }),
    );
    if (gate !== undefined) {
      await writeFile(join(runDir, "system-gate.json"), JSON.stringify(gate));
    }
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "geo",
      projectPath: "/repo/geo",
      source: "project-recovery",
      taskFamily: "bug-fix",
      fingerprint: "missing-system-gate",
      taskId: "autopilot:run",
      now: 1_000,
    });
    coordinator.claimIds([queue.id], { now: 1_001, leaseId: "recovery", limit: 1 });
    coordinator.markRunning(queue.id, "recovery", 1_001, "run");
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:run",
          source: "autopilot-delegate",
          name: "geo bug-fix",
          status: "failed",
          summary: "Project recovery delegated run run.",
          reportPath: runDir,
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "running",
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 1, fixed: 0, blocked: 0 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:run",
      "pending",
      expect.stringContaining("system gate"),
    );
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "pending",
    });
  });

  it("keeps an unleased Loop original retryable without an accepted gate", async () => {
    vi.useFakeTimers({ now: 2000 });
    const reportPath = await mkdtemp(join(tmpdir(), "project-recovery-original-"));
    process.env.TCB_STATE_DIR = reportPath;
    await writeFile(
      join(reportPath, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "completed",
        finalVerification: "passed",
        reviewGate: { decision: "pass" },
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const taskId = "loop:geo:bug-fix:gate";
    coordinator.enqueue({
      projectId: "geo",
      projectPath: "/repo/geo",
      source: "project-recovery",
      taskFamily: "bug-fix",
      fingerprint: "missing-system-gate",
      taskId,
      now: 1000,
    });
    const updateRepairStatus = vi.fn();
    await reconcileProjectRecoveryArtifacts({
      now: 2000,
      coordinator,
      updateRepairStatus,
      records: [
        {
          taskId,
          source: "loop-engineering",
          name: "geo bug-fix",
          status: "failed",
          repairStatus: "running",
          reportPath,
          scheduledAt: 1000,
          updatedAt: 1500,
        },
      ],
    });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      taskId,
      "pending",
      expect.stringContaining("system gate"),
    );
    expect(coordinator.list()[0]).toMatchObject({
      status: "pending",
      attempt: 0,
      nextAttemptAt: 2000,
    });
  });

  it("closes pending project recovery when linked original tasks are already fixed", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "geo-backend",
      projectPath: "/repo/geo-backend",
      source: "project-recovery",
      taskFamily: "geo-backend security-maintenance",
      fingerprint: "security assessment exit 1",
      taskId: "loop:geo-backend:security-maintenance:1",
      now: 1_000,
    });
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo-backend:security-maintenance:1",
          source: "loop-engineering",
          name: "geo-backend security-maintenance",
          status: "skipped",
          repairStatus: "fixed",
          summary: "Assessment rerun succeeded with riskScore=0.",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 1, fixed: 1, blocked: 0 });
    expect(updateRepairStatus).not.toHaveBeenCalled();
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "fixed",
    });
  });

  it("closes pending project recovery from a successful delegated counterpart despite expected records", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "tmux-claude-bot active delegated task",
      fingerprint: "invalid-final-summary",
      taskId: "autopilot:run-1",
      now: 1_000,
    });
    coordinator.linkTaskIds(
      queue.id,
      [
        "loop:tmux-claude-bot:active-delegated-task:run-1",
        "loop:tmux-claude-bot:security-maintenance:future",
      ],
      1_001,
    );
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:run-1",
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          status: "success",
          repairStatus: "not-needed",
          summary: "completed",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
        {
          taskId: "loop:tmux-claude-bot:active-delegated-task:run-1",
          source: "loop-engineering",
          name: "tmux-claude-bot active-delegated-task",
          status: "failed",
          repairStatus: "pending",
          summary: "Reconciled terminal supervisor artifacts and found an incomplete closure.",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
        {
          taskId: "loop:tmux-claude-bot:security-maintenance:future",
          source: "loop-engineering",
          name: "tmux-claude-bot security-maintenance",
          status: "expected",
          summary: "loop-engineering schedule discovered; no explicit run record was found yet",
          scheduledAt: 1_500,
          updatedAt: 1_500,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 1, fixed: 1, blocked: 0 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:tmux-claude-bot:active-delegated-task:run-1",
      "fixed",
      "Closed from the authoritative successful project recovery delegation.",
    );
    expect(updateRepairStatus).not.toHaveBeenCalledWith(
      "loop:tmux-claude-bot:security-maintenance:future",
      expect.anything(),
      expect.anything(),
    );
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "fixed",
    });
  });

  it("keeps failed linked recovery pending despite an unlinked successful run-id mention", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "tmux-claude-bot automation-governance-review",
      fingerprint: "invalid-final-summary",
      taskId: "loop:tmux-claude-bot:automation-governance-review:1789785300000",
      now: 1_000,
    });
    coordinator.linkTaskIds(
      queue.id,
      ["autopilot:1789799523423-tmux-claude-bot-active-delegate"],
      1_001,
    );
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:tmux-claude-bot:automation-governance-review:1789785300000",
          source: "loop-engineering",
          name: "tmux-claude-bot automation-governance-review",
          status: "failed",
          repairStatus: "pending",
          summary:
            "Recovery dispatch deferred: automation admission deferred: capacity-constrained",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
        {
          taskId: "autopilot:1789799523423-tmux-claude-bot-active-delegate",
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          status: "failed",
          repairStatus: "superseded",
          summary: "Superseded by later successful task.",
          scheduledAt: 1_100,
          updatedAt: 1_600,
        },
        {
          taskId: "autopilot:1789803353639-tmux-claude-bot-active-delegate",
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          status: "success",
          repairStatus: "not-needed",
          summary:
            "Classified the failed automation-governance WorkOrder 1789785300000-tmux-claude-bot-automation-governance-review as bot-owned dispatch-timeout with recovery already represented.",
          scheduledAt: 1_200,
          updatedAt: 1_700,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 1, fixed: 0, blocked: 0 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:tmux-claude-bot:automation-governance-review:1789785300000",
      "pending",
      "Delegated recovery failed; returned to the repair queue for another worker.",
    );
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "pending",
    });
  });

  it("supersedes failed delegated recoveries when the original task is already fixed", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "loop-engineering",
      taskFamily: "tmux-claude-bot bug-fix",
      fingerprint: "unknown",
      taskId: "loop:tmux-claude-bot:bug-fix:1",
      now: 1_000,
    });
    coordinator.linkTaskIds(queue.id, ["autopilot:recovery-cancelled"], 1_001);
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:tmux-claude-bot:bug-fix:1",
          source: "loop-engineering",
          name: "tmux-claude-bot bug-fix",
          status: "failed",
          repairStatus: "fixed",
          summary:
            "Closed from the authoritative supervisor final summary; recovery completed and verification passed.",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
        {
          taskId: "autopilot:recovery-cancelled",
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          status: "failed",
          repairStatus: "pending",
          error: "active delegation ended with cancelled",
          summary: "Delegated recovery failed; returned to the repair queue for another worker.",
          scheduledAt: 1_100,
          updatedAt: 1_600,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 1, fixed: 1, blocked: 0 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:recovery-cancelled",
      "superseded",
      "Superseded by an authoritative terminal repair outcome for the original task.",
    );
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "fixed",
    });
  });

  it("keeps accepted blocked project recovery terminal after later deferral summaries", async () => {
    const store = new InMemoryRepairQueueStore();
    const coordinator = new RepairCoordinator(store);
    const queue = coordinator.enqueue({
      projectId: "knowledge-engine",
      projectPath: "/repo/knowledge-engine",
      source: "project-recovery",
      taskFamily: "knowledge-engine active-delegated-task",
      fingerprint: "score-null",
      taskId: "autopilot:original",
      now: 1_000,
    });
    store.set(queue.id, {
      ...queue,
      summaries: [
        "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
        "Recovery dispatch deferred: automation admission deferred: capacity-exhausted",
      ],
      updatedAt: 1_200,
    });
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:original",
          source: "autopilot-delegate",
          name: "knowledge-engine active delegated task",
          status: "failed",
          repairStatus: "pending",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 0, fixed: 0, blocked: 1 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:original",
      "blocked",
      "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
    );
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "blocked",
    });
  });

  it("closes pending recovery queues from system-accepted blocked artifacts even when final verification failed", async () => {
    const runDir = join(tmpdir(), `project-recovery-accepted-blocked-${Date.now()}`);
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        finalVerification: "failed",
        reviewGate: { decision: "block" },
        actionsTaken: [
          "The remaining issue is PR #115 dependency/toolchain policy, not a bot-owned repair.",
        ],
        reviewNotes: [
          "The original source worktree remained untouched on dev.",
          "The worker stayed in the isolated worktree for inspection.",
        ],
      }),
    );
    await writeFile(
      join(runDir, "system-gate.json"),
      JSON.stringify({
        accepted: true,
        resultStatus: "blocked",
        findings: [],
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "mesh-talk-all-prs",
      projectPath: "/repo/mesh-talk",
      source: "project-recovery",
      taskFamily: "mesh-talk-all-prs repository-pull-request-review",
      fingerprint: "missing-run-record",
      taskId: "loop:pr-review:mesh-talk-all-prs:1788581400000",
      summary:
        "loop-engineering schedule discovered; no explicit run record was found yet; Reconciled missing expected task after its scheduled time passed without a run record.",
      now: 1_000,
    });
    coordinator.linkTaskIds(queue.id, ["autopilot:1788858053785-mesh-talk-active-delegate"], 1_100);
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:pr-review:mesh-talk-all-prs:1788581400000",
          source: "loop-engineering",
          name: "mesh-talk-all-prs repository-pull-request-review",
          status: "failed",
          repairStatus: "pending",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
        {
          taskId: "autopilot:1788858053785-mesh-talk-active-delegate",
          source: "autopilot-delegate",
          name: "mesh-talk active delegated task",
          status: "failed",
          repairStatus: "pending",
          reportPath: runDir,
          scheduledAt: 1_100,
          updatedAt: 1_500,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 1, fixed: 0, blocked: 1 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:pr-review:mesh-talk-all-prs:1788581400000",
      "blocked",
      "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
    );
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:1788858053785-mesh-talk-active-delegate",
      "blocked",
      "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
    );
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "blocked",
    });
  });

  it("closes loop active-delegate ledger twins for terminal accepted blocked recoveries", async () => {
    const runDir = join(tmpdir(), `project-recovery-terminal-twin-${Date.now()}`);
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        finalVerification: "passed",
        reviewGate: { decision: "block" },
      }),
    );
    const store = new InMemoryRepairQueueStore();
    const coordinator = new RepairCoordinator(store);
    const queue = coordinator.enqueue({
      projectId: "knowledge-engine",
      projectPath: "/repo/knowledge-engine",
      source: "project-recovery",
      taskFamily: "knowledge-engine active-delegated-task",
      fingerprint: "accepted-blocked",
      taskId: "autopilot:1786971506424-knowledge-engine-active-delegate",
      summary:
        "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
      now: 1_000,
    });
    coordinator.linkTaskIds(
      queue.id,
      ["autopilot:1786972706589-knowledge-engine-active-delegate"],
      1_100,
    );
    coordinator.markTerminal(queue.id, "blocked", 1_200);
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:1786972706589-knowledge-engine-active-delegate",
          source: "autopilot-delegate",
          name: "knowledge-engine active delegated task",
          status: "failed",
          repairStatus: "blocked",
          scheduledAt: 1_100,
          updatedAt: 1_500,
        },
        {
          taskId: "loop:knowledge-engine:active-delegated-task:1786972706589",
          source: "loop-engineering",
          name: "knowledge-engine active-delegated-task",
          status: "failed",
          repairStatus: "pending",
          reportPath: runDir,
          scheduledAt: 1_100,
          updatedAt: 1_500,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 0, fixed: 0, blocked: 1 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:knowledge-engine:active-delegated-task:1786972706589",
      "blocked",
      "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
    );
    expect(updateRepairStatus).not.toHaveBeenCalledWith(
      "loop:knowledge-engine:active-delegated-task:1786972706589",
      "blocked",
      expect.stringContaining("Authoritative supervisor final summary reports blocked recovery"),
    );
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "blocked",
    });
  });

  it("does not requeue loop active-delegate twins already covered by terminal recovery", async () => {
    const store = new InMemoryRepairQueueStore();
    const coordinator = new RepairCoordinator(store);
    const queue = coordinator.enqueue({
      projectId: "knowledge-engine",
      projectPath: "/repo/knowledge-engine",
      source: "project-recovery",
      taskFamily: "knowledge-engine active-delegated-task",
      fingerprint: "accepted-blocked",
      taskId: "autopilot:1786971506424-knowledge-engine-active-delegate",
      summary:
        "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
      now: 1_000,
    });
    coordinator.linkTaskIds(
      queue.id,
      ["autopilot:1786972706589-knowledge-engine-active-delegate"],
      1_100,
    );
    coordinator.markTerminal(queue.id, "blocked", 1_200);
    const updateRepairStatus = vi.fn();
    const dispatch = vi.fn();

    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:knowledge-engine:active-delegated-task:1786972706589",
          source: "loop-engineering",
          name: "knowledge-engine active-delegated-task",
          status: "failed",
          repairStatus: "pending",
          error: "blocked",
          summary: "Recovery dispatch deferred: automation admission deferred: capacity-exhausted",
          scheduledAt: 1_100,
          updatedAt: 1_500,
        },
      ],
      config: {
        projects: [
          { id: "knowledge-engine", name: "Knowledge Engine", path: "/repo/knowledge-engine" },
        ],
        repositories: [],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus,
      dispatch,
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ classified: 0, ownerDecision: 0, dispatched: 0 });
    expect(dispatch).not.toHaveBeenCalled();
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:knowledge-engine:active-delegated-task:1786972706589",
      "blocked",
      "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
    );
  });

  it("blocks waiting-external recoveries instead of leaving them pending", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const updateRepairStatus = vi.fn();
    const dispatch = vi.fn();

    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:pr-review:fluent-frame-all-prs:1",
          source: "loop-engineering",
          name: "fluent-frame-all-prs repository-pull-request-review",
          status: "failed",
          error: "blocked",
          summary:
            "GitHub Actions job was not started because recent account payments failed or spending limit needs to be increased.",
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [],
        repositories: [{ id: "fluent-frame-all-prs", path: "/repo/fluent-frame" }],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus,
      dispatch,
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ waitingExternal: 1, dispatched: 0 });
    expect(dispatch).not.toHaveBeenCalled();
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:pr-review:fluent-frame-all-prs:1",
      "blocked",
      "Recovery classification: waiting-external; evidence points to an external service or execution dependency",
    );
    expect(coordinator.list()).toEqual([]);
  });

  it("blocks pending queues when a linked recovery has accepted blocked evidence", async () => {
    const runDir = join(tmpdir(), `project-recovery-current-blocked-${Date.now()}`);
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        finalVerification: "passed",
        reviewGate: { decision: "block" },
      }),
    );
    await writeFile(
      join(runDir, "system-gate.json"),
      JSON.stringify({ accepted: true, resultStatus: "blocked" }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "fluent-frame-all-prs",
      projectPath: "/repo/fluent-frame",
      source: "project-recovery",
      taskFamily: "fluent-frame-all-prs repository-pull-request-review",
      fingerprint: "unknown",
      taskId: "loop:pr-review:fluent-frame-all-prs:1",
      now: 1_000,
    });
    coordinator.linkTaskIds(
      queue.id,
      [
        "autopilot:1787720706612-fluent-frame-active-delegate",
        "loop:fluent-frame:active-delegated-task:1787720706612",
        "autopilot:1787723168018-fluent-frame-active-delegate",
      ],
      1_100,
    );
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:pr-review:fluent-frame-all-prs:1",
          source: "loop-engineering",
          name: "fluent-frame-all-prs repository-pull-request-review",
          status: "failed",
          repairStatus: "pending",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
        {
          taskId: "autopilot:1787723168018-fluent-frame-active-delegate",
          source: "autopilot-delegate",
          name: "fluent-frame active delegated task",
          status: "failed",
          repairStatus: "pending",
          reportPath: join(runDir, "supervisor.md"),
          scheduledAt: 1_200,
          updatedAt: 1_500,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 1, fixed: 0, blocked: 1 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:pr-review:fluent-frame-all-prs:1",
      "blocked",
      "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
    );
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:1787723168018-fluent-frame-active-delegate",
      "blocked",
      "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
    );
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "blocked",
    });
  });

  it.each([
    ["runtime-guardian", "dead-letter", 3],
    ["autopilot-delegate", "blocked", 0],
    ["project-recovery", "dead-letter", 0],
    ["project-recovery", "pending", 3],
    ["project-recovery", "retry-wait", 1],
    ["project-recovery", "pending", 1],
    ["project-recovery", "leased", 0],
    ["project-recovery", "running", 1],
    ["project-recovery", "running", 0],
  ] as const)(
    "preserves %s %s attempt %i on stale child failure",
    async (source, status, attempt) => {
      vi.useFakeTimers({ now: 2000 });
      process.env.TCB_STATE_DIR = await mkdtemp(join(tmpdir(), "tcb-stale-child-"));
      const store = new InMemoryRepairQueueStore();
      const queue = new RepairCoordinator(store).enqueue({
        projectId: "demo",
        projectPath: "/repo/demo",
        source,
        taskFamily: "recovery",
        fingerprint: "stale-child",
        taskId: "missing-original",
        now: 1000,
      });
      const owned = status === "running" || status === "leased";
      const future = status === "retry-wait" || (status === "pending" && attempt === 1);
      const reportPath = process.env.TCB_STATE_DIR;
      if (future) {
        await writeFile(
          join(reportPath, "supervisor-final-summary.json"),
          JSON.stringify({
            status: "completed",
            finalVerification: "passed",
            reviewGate: { decision: "pass" },
          }),
        );
      }
      const saved = {
        ...queue,
        linkedTaskIds: ["missing-original", "autopilot:old"],
        status,
        attempt,
        nextAttemptAt: future ? 9000 : 1000,
        ...(owned ? { leaseId: "new", leaseExpiresAt: 8000 } : {}),
        ...(status === "running" && attempt === 1 ? { workOrderId: "new" } : {}),
      };
      store.set(queue.id, saved);
      const writes = vi.spyOn(store, "set");
      const updates = vi.spyOn(store, "update");
      const updateRepairStatus = vi.fn();
      for (const now of [2000, 3000]) {
        await reconcileProjectRecoveryArtifacts({
          now,
          coordinator: new RepairCoordinator(store),
          updateRepairStatus,
          records: [
            {
              taskId: "autopilot:old",
              source: "autopilot-delegate",
              name: "demo active delegated task",
              status: "failed",
              repairStatus: future ? "pending" : "blocked",
              ...(future ? { reportPath } : {}),
              scheduledAt: 1100,
              updatedAt: 1200,
            },
          ],
        });
        expect(store.get(queue.id)).toEqual(saved);
      }
      expect(writes).not.toHaveBeenCalled();
      expect(updates).not.toHaveBeenCalled();
      expect(updateRepairStatus).not.toHaveBeenCalled();
    },
  );

  it.each(["loop", "bound-loop", "control", "stale", "bound-stale", "absent-live"] as const)(
    "keeps running ownership after appending a historical task (%s)",
    async (variant) => {
      vi.useFakeTimers({ now: 2200 });
      const reportPath = await mkdtemp(join(tmpdir(), "tcb-appended-"));
      process.env.TCB_STATE_DIR = reportPath;
      const loop = variant.endsWith("loop") || variant === "control";
      if (variant.endsWith("loop")) {
        await writeFile(
          join(reportPath, "supervisor-final-summary.json"),
          JSON.stringify({
            status: "completed",
            finalVerification: "passed",
            reviewGate: { decision: "pass" },
          }),
        );
      }
      if (!loop) {
        writeLoopSupervisorWorkOrderState({
          workOrder: {
            id: "old",
            projectId: "demo",
            projectName: "Demo",
            projectPath: "/repo/demo",
            scheduledAt: 1100,
            requiredFinalMarker: "[done]",
            task: { kind: "active-delegated-task" },
          } as never,
          supervisorSession: "tmux_proj_loop-supervisor-1",
          status: "failed",
          resultStatus: "invalid-output",
          now: 1200,
        });
      }
      const store = new InMemoryRepairQueueStore();
      const coordinator = new RepairCoordinator(store);
      const { id } = coordinator.enqueue({
        projectId: "demo",
        projectPath: "/repo/demo",
        source: "project-recovery",
        taskFamily: "recovery",
        fingerprint: "appended",
        taskId: "missing-original",
        now: 1000,
      });
      coordinator.claimIds([id], { now: 2000, leaseId: "live", limit: 1 });
      coordinator.linkTaskIds(id, ["autopilot:new"], 2000);
      coordinator.markRunning(id, "live", 2000);
      if (variant.startsWith("bound-")) coordinator.attachWorkOrder(id, "new", 2000);
      const taskId = loop ? "loop:demo:bug-fix:1100" : "autopilot:old";
      const saved = coordinator.linkTaskIds(id, [taskId], 2100);
      const writes = vi.spyOn(store, "set");
      const updates = vi.spyOn(store, "update");
      const updateRepairStatus = vi.fn();
      for (const now of [2200, 2300]) {
        await reconcileProjectRecoveryArtifacts({
          now,
          coordinator: new RepairCoordinator(store),
          updateRepairStatus,
          records: [
            ...(variant === "absent-live"
              ? []
              : [
                  {
                    taskId: "autopilot:new",
                    source: "autopilot-delegate",
                    name: "demo",
                    status: "running",
                    scheduledAt: 2000,
                    updatedAt: 2000,
                  } as const,
                ]),
            {
              taskId,
              source: loop ? "loop-engineering" : "autopilot-delegate",
              name: "demo",
              status: "failed",
              repairStatus: "pending",
              scheduledAt: 1100,
              endedAt: 1200,
              updatedAt: 2100,
              ...(variant.endsWith("loop") ? { reportPath } : {}),
            },
          ],
        });
        expect(store.get(id)).toEqual(saved);
      }
      expect(writes).not.toHaveBeenCalled();
      expect(updates).not.toHaveBeenCalled();
      expect(updateRepairStatus).not.toHaveBeenCalled();
      expect(coordinator.claimIds([id], { now: 2400, leaseId: "duplicate", limit: 1 })).toEqual([]);
    },
  );

  it.each([
    ["loop", "legacy"],
    ["delegate", "legacy"],
    ["loop", "generic"],
    ["loop", "late"],
    ["delegate", "generic"],
    ["delegate", "settled"],
    ["delegate", "qualified"],
    ["loop", "qualified"],
    ["loop", "unleased"],
    ["delegate", "unleased"],
  ] as const)("isolates qualified retry for %s with %s ownership", async (source, mode) => {
    vi.useFakeTimers({ now: 2200 });
    const reportPath = await mkdtemp(join(tmpdir(), "tcb-qualified-"));
    process.env.TCB_STATE_DIR = reportPath;
    await writeFile(
      join(reportPath, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        projectId: "demo",
        actionsTaken: ["Confirmed source dev is 12 ahead and 5 behind origin/dev."],
        finalVerification: "failed",
        reviewGate: { decision: "block" },
        followUps: ["Reconcile source branch divergence before retrying project recovery."],
      }),
    );
    const store = new InMemoryRepairQueueStore();
    const coordinator = new RepairCoordinator(store);
    const row = coordinator.enqueue({
      projectId: "demo",
      projectPath: "/repo/demo",
      source: "project-recovery",
      taskFamily: "recovery",
      fingerprint: "qualified",
      taskId: "missing-original",
      now: 1000,
    });
    if (mode === "late") {
      await writeFile(
        join(reportPath, "system-gate.json"),
        JSON.stringify({ workOrderId: "new", projectId: "demo" }),
      );
    }
    const old =
      mode === "late"
        ? "loop:demo:active-delegated-task:2000"
        : source === "loop"
          ? "loop:demo:bug-fix:1100"
          : "autopilot:old";
    store.set(row.id, {
      ...row,
      attempt: mode === "unleased" ? 0 : 2,
      ...(mode === "settled" ? { settledRecoveryTaskIds: [old] } : {}),
    });
    if (mode !== "unleased") {
      coordinator.claimIds([row.id], { now: 2000, leaseId: "live", limit: 1 });
      coordinator.linkTaskIds(row.id, ["autopilot:new"], 2000);
      coordinator.markRunning(row.id, "live", 2000, mode === "legacy" ? undefined : "new");
    }
    const before = coordinator.linkTaskIds(row.id, [old], 2100);
    const records = [
      {
        taskId: old,
        source: source === "loop" ? "loop-engineering" : "autopilot-delegate",
        name: "demo",
        status: "failed",
        repairStatus: "pending",
        scheduledAt: mode === "late" ? 2000 : 1100,
        endedAt: mode === "late" ? 2100 : 1200,
        updatedAt: 2100,
        reportPath,
      },
      ...(mode === "unleased"
        ? []
        : [
            {
              taskId: "autopilot:new",
              source: "autopilot-delegate",
              name: "demo",
              status: mode === "legacy" ? "running" : "failed",
              repairStatus: "pending",
              scheduledAt: 2000,
              updatedAt: 2000,
              ...(mode === "qualified" ? { reportPath } : {}),
            } as const,
          ]),
    ] as const;
    const updateRepairStatus = vi.fn();
    const writes = vi.spyOn(store, "set");
    const updates = vi.spyOn(store, "update");
    for (const now of [2200, 2300, 90000]) {
      await reconcileProjectRecoveryArtifacts({
        now,
        records,
        coordinator: new RepairCoordinator(store),
        updateRepairStatus,
      });
      if (mode === "legacy") {
        expect(store.get(row.id)).toEqual(before);
        expect(updateRepairStatus).not.toHaveBeenCalled();
        expect(writes).not.toHaveBeenCalled();
        expect(updates).not.toHaveBeenCalled();
      } else if (mode === "late") {
        expect(store.get(row.id)).toMatchObject({
          status: "dead-letter",
          attempt: 3,
          settledRecoveryTaskIds: [old],
        });
      } else if (mode === "qualified") {
        expect(store.get(row.id)).toMatchObject({
          status: "dead-letter",
          attempt: 3,
          settledRecoveryTaskIds: ["autopilot:new"],
        });
      } else if (mode === "unleased") {
        expect(store.get(row.id)).toMatchObject({
          status: "retry-wait",
          attempt: 1,
          nextAttemptAt: 32200,
          settledRecoveryTaskIds: [old],
        });
      } else {
        expect(store.get(row.id)).toMatchObject({
          status: "pending",
          attempt: 2,
          nextAttemptAt: 2200,
        });
        expect(store.get(row.id)?.leaseId).toBeUndefined();
        expect(writes).toHaveBeenCalledTimes(1);
        expect(updateRepairStatus).toHaveBeenCalledWith(
          "autopilot:new",
          "pending",
          expect.any(String),
        );
      }
    }
  });

  it("drops expired ownership and binds only the new lease to the next delegate", () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const { id } = coordinator.enqueue({
      projectId: "demo",
      projectPath: "/repo/demo",
      source: "project-recovery",
      taskFamily: "recovery",
      fingerprint: "expired",
      taskId: "original",
      now: 1000,
    });
    coordinator.claimIds([id], { now: 1000, leaseId: "first", limit: 1, leaseMs: 100 });
    coordinator.markRunning(id, "first", 1000, "old");
    expect(coordinator.reconcileExpiredLeases(1100)).toBe(1);
    const expired = coordinator.list()[0];
    expect(expired).toMatchObject({ status: "retry-wait", attempt: 1 });
    expect(expired?.workOrderId).toBeUndefined();
    const now = expired?.nextAttemptAt ?? 0;
    expect(
      coordinator.releaseForRetry(id, now, {
        settledTaskId: "autopilot:old",
        detachWorkOrder: true,
      }),
    ).toBeUndefined();
    expect(coordinator.list()[0]).toEqual(expired);
    coordinator.claimIds([id], { now, leaseId: "second", limit: 1 });
    expect(coordinator.markRunning(id, "first", now, "late")).toBeUndefined();
    expect(coordinator.markRunning(id, "second", now, "new")).toMatchObject({
      status: "running",
      attempt: 1,
      workOrderId: "new",
      linkedTaskIds: ["original", "autopilot:old", "autopilot:new"],
    });
  });

  it("releases a failed delegated recovery immediately instead of waiting for lease expiry", async () => {
    process.env.TCB_STATE_DIR = join(tmpdir(), `project-recovery-failed-${Date.now()}`);
    writeLoopSupervisorWorkOrderState({
      workOrder: {
        id: "failed-recovery",
        projectId: "geo",
        projectName: "Geo",
        projectPath: "/repo/geo",
        scheduledAt: 1_000,
        requiredFinalMarker: "[done]",
        task: { kind: "active-delegated-task" },
      } as never,
      supervisorSession: "tmux_proj_loop-supervisor-1",
      status: "failed",
      resultStatus: "invalid-output",
      now: 1_500,
    });
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "geo",
      projectPath: "/repo/geo",
      source: "project-recovery",
      taskFamily: "bug-fix",
      fingerprint: "orphaned-worker",
      taskId: "loop:geo:bug-fix:8",
      now: 1_000,
    });
    coordinator.linkTaskIds(queue.id, ["autopilot:failed-recovery"], 1_000);
    coordinator.claimIds([queue.id], { now: 1_001, leaseId: "recovery", limit: 1 });
    coordinator.markRunning(queue.id, "recovery", 1_001);
    coordinator.attachWorkOrder(queue.id, "failed-recovery", 1_001);
    coordinator.linkTaskIds(queue.id, ["loop:geo:bug-fix:9"], 1_900);
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:bug-fix:8",
          source: "loop-engineering",
          name: "geo bug-fix",
          status: "failed",
          repairStatus: "running",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
        {
          taskId: "autopilot:failed-recovery",
          source: "autopilot-delegate",
          name: "geo active delegated task",
          status: "failed",
          repairStatus: "pending",
          scheduledAt: 1_100,
          updatedAt: 1_500,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 1, fixed: 0, blocked: 0 });
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "pending",
      nextAttemptAt: 2_000,
    });
    expect(coordinator.list()[0]?.workOrderId).toBeUndefined();
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:bug-fix:8",
      "pending",
      expect.stringContaining("returned to the repair queue"),
    );
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:failed-recovery",
      "pending",
      expect.stringContaining("returned to the repair queue"),
    );
  });

  it("terminalizes accepted blocked delegated recovery instead of dispatching it again", async () => {
    const runDir = join(tmpdir(), `project-recovery-accepted-blocked-${Date.now()}`);
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        projectId: "geo",
        actionsTaken: ["verified no project-owned source bug"],
        delegatedTasks: [],
        finalVerification: "passed",
        reviewGate: { decision: "block" },
        commits: [],
        followUps: ["External system action is required before retrying."],
      }),
    );
    await writeFile(
      join(runDir, "system-gate.json"),
      JSON.stringify({
        accepted: true,
        resultStatus: "blocked",
        workOrderId: "blocked-recovery",
        projectId: "geo",
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "geo",
      projectPath: "/repo/geo",
      source: "project-recovery",
      taskFamily: "bug-fix",
      fingerprint: "worker-not-consumed",
      taskId: "loop:geo:bug-fix:9",
      now: 1_000,
    });
    coordinator.linkTaskIds(queue.id, ["autopilot:blocked-recovery"], 1_000);
    coordinator.claimIds([queue.id], { now: 1_001, leaseId: "recovery", limit: 1 });
    coordinator.markRunning(queue.id, "recovery", 1_001);
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:bug-fix:9",
          source: "loop-engineering",
          name: "geo bug-fix",
          status: "failed",
          repairStatus: "running",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
        {
          taskId: "autopilot:blocked-recovery",
          source: "autopilot-delegate",
          name: "geo active delegated task",
          status: "failed",
          repairStatus: "pending",
          error: "active delegation ended with blocked",
          reportPath: runDir,
          scheduledAt: 1_100,
          updatedAt: 1_500,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toMatchObject({ fixed: 0, blocked: 1 });
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "blocked",
    });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:bug-fix:9",
      "blocked",
      expect.stringContaining("accepted blocked project recovery"),
    );
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:blocked-recovery",
      "blocked",
      expect.stringContaining("accepted blocked project recovery"),
    );
  });

  it.each([
    [
      "successful worker recovery",
      "Recovered the absent dedicated worker by opening it with tcb open-worker before the final review.",
    ],
    [
      "superseded optional worker attempt",
      "An optional open-worker lease attempt was rejected before mutation; the valid direct supervisor review then completed.",
    ],
  ])("does not retry accepted blocked recovery after %s", async (_name, action) => {
    const runDir = join(tmpdir(), `project-recovery-open-worker-context-${Date.now()}-${_name}`);
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        projectId: "alcove",
        actionsTaken: [action],
        delegatedTasks: [],
        finalVerification: "passed",
        reviewGate: { decision: "block" },
        commits: [],
        followUps: ["Owner policy decision is required; no bot-owned repair remains."],
      }),
    );
    await writeFile(
      join(runDir, "system-gate.json"),
      JSON.stringify({
        accepted: true,
        resultStatus: "blocked",
        workOrderId: "blocked-recovery",
        projectId: "alcove",
        failures: [],
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "alcove",
      projectPath: "/repo/alcove",
      source: "project-recovery",
      taskFamily: "alcove opportunity-discovery",
      fingerprint: "accepted-blocked",
      taskId: "loop:alcove:opportunity-discovery:1",
      now: 1_000,
    });
    coordinator.linkTaskIds(queue.id, ["autopilot:blocked-recovery"], 1_000);
    coordinator.claimIds([queue.id], { now: 1_001, leaseId: "recovery", limit: 1 });
    coordinator.markRunning(queue.id, "recovery", 1_001);
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:alcove:opportunity-discovery:1",
          source: "loop-engineering",
          name: "alcove opportunity-discovery",
          status: "failed",
          repairStatus: "running",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
        {
          taskId: "autopilot:blocked-recovery",
          source: "autopilot-delegate",
          name: "alcove active delegated task",
          status: "failed",
          repairStatus: "pending",
          error: "active delegation ended with blocked",
          reportPath: runDir,
          scheduledAt: 1_100,
          updatedAt: 1_500,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toMatchObject({ fixed: 0, blocked: 1 });
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "blocked",
      attempt: 0,
    });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:blocked-recovery",
      "blocked",
      expect.stringContaining("accepted blocked project recovery"),
    );
  });

  it("requeues accepted blocked recovery with a structured bot-repairable finding", async () => {
    const runDir = join(tmpdir(), `project-recovery-stale-runtime-${Date.now()}`);
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        projectId: "tmux-claude-bot",
        actionsTaken: ["compared loaded and source revisions"],
        delegatedTasks: [],
        finalVerification: "failed",
        reviewGate: { decision: "block" },
        commits: [],
        followUps: [],
      }),
    );
    await writeFile(
      join(runDir, "system-gate.json"),
      JSON.stringify({
        accepted: true,
        resultStatus: "blocked",
        repairDisposition: "bot-repairable",
        findings: [
          {
            code: "stale-runtime-source-adoption",
            repairDisposition: "bot-repairable",
            retry: "automatic",
            evidence: ["loaded=old", "source=new"],
          },
        ],
      }),
    );
    const store = new InMemoryRepairQueueStore();
    const coordinator = new RepairCoordinator(store);
    const queue = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "tmux-claude-bot active delegated task",
      fingerprint: "stale-runtime-source-adoption",
      taskId: "autopilot:original-stale-runtime",
      now: 1_000,
    });
    coordinator.linkTaskIds(queue.id, ["autopilot:stale-runtime-recovery"], 1_000);
    coordinator.claimIds([queue.id], { now: 1_001, leaseId: "recovery", limit: 1 });
    coordinator.markRunning(queue.id, "recovery", 1_001, "stale-runtime-recovery");
    const updateRepairStatus = vi.fn((taskId, repairStatus, summary) => {
      const record = records.find((entry) => entry.taskId === taskId);
      if (record !== undefined) Object.assign(record, { repairStatus, summary });
    });

    const records = [
      {
        taskId: "autopilot:original-stale-runtime",
        source: "autopilot-delegate" as const,
        name: "tmux-claude-bot active delegated task",
        status: "failed" as const,
        repairStatus: "running" as const,
        reportPath: runDir,
        scheduledAt: 1_000,
        updatedAt: 1_500,
      },
      {
        taskId: "autopilot:stale-runtime-recovery",
        source: "autopilot-delegate" as const,
        name: "tmux-claude-bot active delegated task",
        status: "failed" as const,
        repairStatus: "pending" as const,
        reportPath: runDir,
        scheduledAt: 1_100,
        updatedAt: 1_600,
      },
    ];
    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records,
      coordinator,
      updateRepairStatus,
    });

    expect(result).toMatchObject({ fixed: 0, blocked: 0 });
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "retry-wait",
      attempt: 1,
    });
    expect(
      coordinator.list().find((record) => record.id === queue.id)?.nextAttemptAt,
    ).toBeGreaterThan(2_000);
    expect(
      coordinator.list().find((record) => record.id === queue.id)?.workOrderId,
    ).toBeUndefined();
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:original-stale-runtime",
      "pending",
      expect.stringContaining("returned to the repair queue"),
    );

    const settled = coordinator.list().find((record) => record.id === queue.id);
    for (const now of [2_100, 2_200, 40_000]) {
      updateRepairStatus.mockClear();
      await reconcileProjectRecoveryArtifacts({
        now,
        records,
        coordinator: new RepairCoordinator(store),
        updateRepairStatus,
      });
      expect(coordinator.list().find((record) => record.id === queue.id)).toEqual(settled);
      expect(updateRepairStatus).not.toHaveBeenCalled();
    }

    const retrying = coordinator.list().find((record) => record.id === queue.id);
    if (retrying === undefined) throw new Error("expected retrying repair queue record");
    store.set(queue.id, {
      ...retrying,
      status: "running",
      workOrderId: "newer-live-recovery",
      leaseId: "newer-live-recovery",
      leaseExpiresAt: 90_000,
    });
    const newerOwner = coordinator.list().find((record) => record.id === queue.id);
    await reconcileProjectRecoveryArtifacts({
      now: 41_000,
      records,
      coordinator,
      updateRepairStatus,
    });
    expect(coordinator.list().find((record) => record.id === queue.id)).toEqual(newerOwner);

    const newerRecovery = {
      ...records[1],
      taskId: "autopilot:newer-live-recovery",
      source: "autopilot-delegate" as const,
      name: "tmux-claude-bot active delegated task",
      status: "failed" as const,
      repairStatus: "pending" as const,
      scheduledAt: 40_000,
      updatedAt: 41_000,
    };
    coordinator.linkTaskIds(queue.id, [newerRecovery.taskId], 41_000);
    await reconcileProjectRecoveryArtifacts({
      now: 42_000,
      records: [...records, newerRecovery],
      coordinator,
      updateRepairStatus,
    });
    const second = coordinator.list().find((record) => record.id === queue.id);
    expect(second).toMatchObject({ status: "retry-wait", attempt: 2 });
    await reconcileProjectRecoveryArtifacts({
      now: 43_000,
      records: [...records, newerRecovery],
      coordinator,
      updateRepairStatus,
    });
    expect(coordinator.list().find((record) => record.id === queue.id)).toEqual(second);
  });

  it.each([0, 2])("settles standalone retryable artifacts once at attempt %s", async (attempt) => {
    const runDir = join(tmpdir(), `project-recovery-standalone-exhausted-${Date.now()}`);
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        projectId: "tmux-claude-bot",
        actionsTaken: ["compared loaded and source revisions"],
        delegatedTasks: [],
        finalVerification: "failed",
        reviewGate: { decision: "block" },
        commits: [],
        followUps: [],
      }),
    );
    await writeFile(
      join(runDir, "system-gate.json"),
      JSON.stringify({
        accepted: true,
        resultStatus: "blocked",
        repairDisposition: "bot-repairable",
        failures: [],
        findings: [
          {
            code: "stale-runtime-source-adoption",
            repairDisposition: "bot-repairable",
            retry: "automatic",
            evidence: ["loaded=old", "source=new"],
          },
        ],
      }),
    );
    const store = new InMemoryRepairQueueStore();
    const coordinator = new RepairCoordinator(store);
    const queue = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "tmux-claude-bot active delegated task",
      fingerprint: "standalone-stale-runtime-source-adoption",
      taskId: "autopilot:standalone-third-attempt",
      now: 1_000,
    });
    store.set(queue.id, {
      ...queue,
      status: "running",
      attempt,
      workOrderId: "standalone-third-attempt",
      leaseId: "standalone-third-attempt",
      leaseExpiresAt: 4_000,
    });
    const updateRepairStatus = vi.fn();

    const input = {
      now: 3_000,
      records: [
        {
          taskId: "autopilot:standalone-third-attempt",
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          status: "failed",
          repairStatus: "running",
          reportPath: runDir,
          scheduledAt: 1_000,
          updatedAt: 2_000,
        },
      ],
      coordinator,
      updateRepairStatus,
    } as const;
    const result = await reconcileProjectRecoveryArtifacts(input);

    expect(result).toEqual({ checked: 1, fixed: 0, blocked: attempt === 2 ? 1 : 0 });
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: attempt === 2 ? "dead-letter" : "retry-wait",
      attempt: attempt + 1,
    });
    expect(
      coordinator.list().find((record) => record.id === queue.id)?.workOrderId,
    ).toBeUndefined();
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:standalone-third-attempt",
      attempt === 2 ? "blocked" : "pending",
      expect.stringContaining(attempt === 2 ? "attempt limit" : "returned to the repair queue"),
    );
    // Model a process stopping after queue persistence but before ledger updates.
    if (attempt === 0) {
      updateRepairStatus.mockClear();
      await reconcileProjectRecoveryArtifacts({ ...input, now: 3_050 });
      expect(updateRepairStatus).toHaveBeenCalledWith(
        "autopilot:standalone-third-attempt",
        "pending",
        expect.any(String),
      );
    }
    const settled = coordinator.list();
    for (const now of [3_100, 90_000]) {
      await reconcileProjectRecoveryArtifacts({
        ...input,
        now,
        coordinator: new RepairCoordinator(store),
      });
      expect(coordinator.list()).toEqual(settled);
    }
  });

  it.each([
    ["unknown finding code", {}, { code: "unrecognized-repair", evidence: ["open-worker"] }],
    ["empty finding evidence", {}, { evidence: [] }],
    ["rejected system gate", { accepted: false }, {}],
    ["non-blocked system gate result", { resultStatus: "completed" }, {}],
    ["conflicting top-level disposition", { repairDisposition: "target-or-external-blocker" }, {}],
    ["deterministic gate failure", { failures: ["source worktree is dirty"] }, {}],
  ])(
    "does not retry stale-runtime evidence with %s",
    async (_name, gateOverride, findingOverride) => {
      const runDir = join(
        tmpdir(),
        `project-recovery-invalid-stale-runtime-${Date.now()}-${_name}`,
      );
      await mkdir(runDir, { recursive: true });
      await writeFile(
        join(runDir, "supervisor-final-summary.json"),
        JSON.stringify({
          status: "blocked",
          projectId: "tmux-claude-bot",
          finalVerification: "failed",
          reviewGate: { decision: "block" },
        }),
      );
      await writeFile(
        join(runDir, "system-gate.json"),
        JSON.stringify({
          accepted: true,
          resultStatus: "blocked",
          repairDisposition: "bot-repairable",
          failures: [],
          findings: [
            {
              code: "stale-runtime-source-adoption",
              repairDisposition: "bot-repairable",
              retry: "automatic",
              evidence: ["loaded=old", "source=new"],
              ...findingOverride,
            },
          ],
          ...gateOverride,
        }),
      );
      const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
      const queue = coordinator.enqueue({
        projectId: "tmux-claude-bot",
        projectPath: "/repo/tmux-claude-bot",
        source: "project-recovery",
        taskFamily: "tmux-claude-bot active delegated task",
        fingerprint: `invalid-${_name}`,
        taskId: `autopilot:original-${_name}`,
        now: 1_000,
      });
      const recoveryTaskId = `autopilot:recovery-${_name}`;
      coordinator.linkTaskIds(queue.id, [recoveryTaskId], 1_000);
      coordinator.claimIds([queue.id], { now: 1_001, leaseId: "recovery", limit: 1 });
      coordinator.markRunning(queue.id, "recovery", 1_001);

      await reconcileProjectRecoveryArtifacts({
        now: 2_000,
        records: [
          {
            taskId: `autopilot:original-${_name}`,
            source: "autopilot-delegate",
            name: "tmux-claude-bot active delegated task",
            status: "failed",
            repairStatus: "running",
            scheduledAt: 1_000,
            updatedAt: 1_500,
          },
          {
            taskId: recoveryTaskId,
            source: "autopilot-delegate",
            name: "tmux-claude-bot active delegated task",
            status: "failed",
            repairStatus: "pending",
            reportPath: runDir,
            scheduledAt: 1_100,
            updatedAt: 1_600,
          },
        ],
        coordinator,
        updateRepairStatus: vi.fn(),
      });

      expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
        attempt: 0,
      });
      expect(coordinator.list().find((record) => record.id === queue.id)?.status).not.toBe(
        "retry-wait",
      );
    },
  );

  it.each([
    [
      "external disposition despite an action token",
      { repairDisposition: "target-or-external-blocker" },
      { actionsTaken: ["open-worker failed while checking the runtime"] },
    ],
    [
      "manual finding despite a follow-up token",
      {
        repairDisposition: "target-or-external-blocker",
        findings: [
          {
            code: "owner-action-required",
            repairDisposition: "target-or-external-blocker",
            retry: "manual",
            evidence: ["owner approval is required"],
          },
        ],
      },
      { followUps: ["Retry open-worker after owner approval."] },
    ],
    [
      "deterministic conflicting failure despite a review-note token",
      { failures: ["source worktree is dirty after supervisor completion: modified.ts"] },
      { reviewGate: { decision: "block", notes: ["open-worker must not override this gate"] } },
    ],
  ])("preserves %s", async (_name, gateOverride, summaryOverride) => {
    const runDir = join(tmpdir(), `project-recovery-authoritative-gate-${Date.now()}-${_name}`);
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        projectId: "tmux-claude-bot",
        actionsTaken: [],
        finalVerification: "failed",
        reviewGate: { decision: "block" },
        followUps: [],
        ...summaryOverride,
      }),
    );
    await writeFile(
      join(runDir, "system-gate.json"),
      JSON.stringify({
        accepted: true,
        resultStatus: "blocked",
        repairDisposition: "bot-repairable",
        failures: [],
        findings: [
          {
            code: "stale-runtime-source-adoption",
            repairDisposition: "bot-repairable",
            retry: "automatic",
            evidence: ["loaded=old", "source=new"],
          },
        ],
        ...gateOverride,
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "tmux-claude-bot active delegated task",
      fingerprint: `authoritative-${_name}`,
      taskId: `autopilot:original-${_name}`,
      now: 1_000,
    });
    const recoveryTaskId = `autopilot:recovery-${_name}`;
    coordinator.linkTaskIds(queue.id, [recoveryTaskId], 1_000);
    coordinator.claimIds([queue.id], { now: 1_001, leaseId: "recovery", limit: 1 });
    coordinator.markRunning(queue.id, "recovery", 1_001);

    await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: `autopilot:original-${_name}`,
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          status: "failed",
          repairStatus: "running",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
        {
          taskId: recoveryTaskId,
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          status: "failed",
          repairStatus: "pending",
          reportPath: runDir,
          scheduledAt: 1_100,
          updatedAt: 1_600,
        },
      ],
      coordinator,
      updateRepairStatus: vi.fn(),
    });

    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      attempt: 0,
    });
    expect(coordinator.list().find((record) => record.id === queue.id)?.status).not.toBe(
      "retry-wait",
    );
  });

  it("reopens an older accepted blocked recovery when newer source divergence is retryable", async () => {
    const oldRunDir = join(tmpdir(), `project-recovery-old-blocked-${Date.now()}`);
    const newRunDir = join(tmpdir(), `project-recovery-new-divergence-${Date.now()}`);
    await mkdir(oldRunDir, { recursive: true });
    await mkdir(newRunDir, { recursive: true });
    await writeFile(
      join(oldRunDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        projectId: "tmux-claude-bot",
        actionsTaken: ["verified no project-owned source bug"],
        delegatedTasks: [],
        finalVerification: "passed",
        reviewGate: { decision: "block" },
        commits: [],
        followUps: ["External system action is required before retrying."],
      }),
    );
    await writeFile(
      join(oldRunDir, "system-gate.json"),
      JSON.stringify({
        accepted: true,
        resultStatus: "blocked",
        workOrderId: "old-blocked-recovery",
        projectId: "tmux-claude-bot",
      }),
    );
    await writeFile(
      join(newRunDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        projectId: "tmux-claude-bot",
        actionsTaken: ["Confirmed source dev is 12 ahead and 5 behind origin/dev."],
        delegatedTasks: [],
        finalVerification: "failed",
        reviewGate: { decision: "block" },
        commits: [],
        followUps: ["Reconcile source branch divergence before retrying project recovery."],
      }),
    );
    await writeFile(
      join(newRunDir, "system-gate.json"),
      JSON.stringify({
        accepted: true,
        resultStatus: "blocked",
        workOrderId: "new-divergence-recovery",
        projectId: "tmux-claude-bot",
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "tmux-claude-bot active delegated task",
      fingerprint: "invalid-final-summary",
      taskId: "autopilot:original-failure",
      now: 1_000,
    });
    coordinator.linkTaskIds(
      queue.id,
      ["autopilot:old-blocked-recovery", "autopilot:new-divergence-recovery"],
      1_000,
    );
    coordinator.claimIds([queue.id], { now: 1_001, leaseId: "recovery", limit: 1 });
    coordinator.markRunning(queue.id, "recovery", 1_001, "new-divergence-recovery");
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:original-failure",
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          status: "failed",
          repairStatus: "running",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
        {
          taskId: "autopilot:old-blocked-recovery",
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          status: "failed",
          repairStatus: "blocked",
          error: "active delegation ended with blocked",
          reportPath: oldRunDir,
          scheduledAt: 1_100,
          updatedAt: 1_600,
        },
        {
          taskId: "autopilot:new-divergence-recovery",
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          status: "failed",
          repairStatus: "pending",
          error: "active delegation ended with blocked",
          reportPath: newRunDir,
          scheduledAt: 1_200,
          updatedAt: 1_700,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toMatchObject({ fixed: 0, blocked: 0 });
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "retry-wait",
      attempt: 1,
    });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:original-failure",
      "pending",
      expect.stringContaining("returned to the repair queue"),
    );
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:new-divergence-recovery",
      "pending",
      expect.stringContaining("returned to the repair queue"),
    );
  });

  it("returns accepted blocked worker-control failures to the recovery queue", async () => {
    const runDir = join(tmpdir(), `project-recovery-worker-control-${Date.now()}`);
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        projectId: "tmux-claude-bot",
        actionsTaken: [
          "Attempted worker compact; control request timed out after 30000ms.",
          "Attempted tcb send --no-wait; the request timed out before enqueue.",
        ],
        delegatedTasks: [{ projectId: "tmux-claude-bot", status: "blocked" }],
        finalVerification: "failed",
        reviewGate: {
          decision: "block",
          notes:
            "Blocked before substantive delegated execution because the required tcb worker control path could not reliably compact or send to the configured isolated worker.",
        },
        commits: [],
      }),
    );
    await writeFile(
      join(runDir, "system-gate.json"),
      JSON.stringify({
        accepted: true,
        resultStatus: "blocked",
        workOrderId: "blocked-recovery",
        projectId: "tmux-claude-bot",
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "tmux-claude-bot active-delegated-task",
      fingerprint: "worker-control-timeout",
      taskId: "loop:tmux-claude-bot:active-delegated-task:1",
      now: 1_000,
    });
    coordinator.linkTaskIds(queue.id, ["autopilot:blocked-recovery"], 1_000);
    coordinator.claimIds([queue.id], { now: 1_001, leaseId: "recovery", limit: 1 });
    coordinator.markRunning(queue.id, "recovery", 1_001, "blocked-recovery");
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:tmux-claude-bot:active-delegated-task:1",
          source: "loop-engineering",
          name: "tmux-claude-bot active-delegated-task",
          status: "failed",
          repairStatus: "running",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
        {
          taskId: "autopilot:blocked-recovery",
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          status: "failed",
          repairStatus: "pending",
          error: "active delegation ended with blocked",
          reportPath: runDir,
          scheduledAt: 1_100,
          updatedAt: 1_500,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 1, fixed: 0, blocked: 0 });
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "retry-wait",
      attempt: 1,
    });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:tmux-claude-bot:active-delegated-task:1",
      "pending",
      expect.stringContaining("returned to the repair queue"),
    );
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:blocked-recovery",
      "pending",
      expect.stringContaining("returned to the repair queue"),
    );
  });

  it.each([
    "exact",
    "foreign-project",
    "foreign-run",
    "unaccepted",
    "live",
    "other-report",
  ] as const)(
    "checks exhausted delegated aliases before retrying a blocked WorkOrder (%s)",
    async (variant) => {
      const state = await mkdtemp(join(tmpdir(), "recovery-alias-"));
      process.env.TCB_STATE_DIR = state;
      const id = "1000-suite-active-delegate";
      const dir = join(state, id);
      await mkdir(dir);
      const reportPath = join(dir, "supervisor.md");
      await writeFile(
        reportPath,
        "Reconcile source branch divergence before retrying project recovery.",
      );
      const artifact = (name: string, value: object) =>
        writeFile(join(dir, `${name}.json`), JSON.stringify({ projectId: "suite", ...value }));
      await artifact("work-order", {
        id,
        scheduledAt: 1000,
        task: { kind: "active-delegated-task" },
      });
      await artifact("system-gate", {
        accepted: variant !== "unaccepted",
        resultStatus: "blocked",
        workOrderId: variant === "foreign-run" ? "other" : id,
        projectId: variant === "foreign-project" ? "other" : "suite",
      });
      await artifact("supervisor-final-summary", {
        status: "blocked",
        actionsTaken: [
          "Verified the source worktree dev is neither ancestor nor descendant of origin/dev.",
        ],
      });
      const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
      const records = [`autopilot:${id}`, "loop:suite:active-delegated-task:1000"].map(
        (taskId, i) => ({
          taskId,
          source: i ? ("loop-engineering" as const) : ("autopilot-delegate" as const),
          name: i ? "suite active-delegated-task" : "suite active delegated task",
          status: "failed" as const,
          repairStatus: "pending" as const,
          scheduledAt: 1000,
          updatedAt: 1500,
          error: i ? "supervisor-failed" : "active delegation ended with blocked",
          reportPath: !i && variant === "other-report" ? dir : reportPath,
        }),
      );
      for (const [i, record] of records.entries()) {
        const row = coordinator.enqueue({
          projectId: "suite",
          projectPath: "/repo/suite",
          source: "project-recovery",
          taskFamily: record.name,
          fingerprint: "unknown",
          taskId: record.taskId,
          originalAttempt: i ? 1 : 3,
          now: 2000,
        });
        if (i && variant === "live") {
          coordinator.claimIds([row.id], { now: 2100, leaseId: "owner", limit: 1 });
          coordinator.markRunning(row.id, "owner", 2100);
        }
      }
      const dispatch = vi.fn(async () => ({ status: "queued" as const, runId: "stub" }));
      const updateRepairStatus = vi.fn();
      await runProjectRecoveryPass({
        now: 5000,
        records,
        coordinator,
        dispatch,
        updateRepairStatus,
        config: {
          projects: [{ id: "suite", name: "Suite", path: "/repo/suite" }],
          repositories: [],
          workspaces: [],
        },
        canonicalize: (path) => path,
      });
      if (variant === "live") expect(updateRepairStatus).not.toHaveBeenCalled();
      const matched = variant === "exact" || variant === "live";
      expect(dispatch).toHaveBeenCalledTimes(matched ? 0 : 1);
      expect(coordinator.list().find((row) => row.attempt === 1)).toMatchObject({
        status: variant === "exact" ? "dead-letter" : "running",
        ...(variant === "live" ? { leaseId: "owner" } : {}),
      });
    },
  );

  it("returns accepted blocked source-branch divergence to the recovery queue", async () => {
    const runDir = join(tmpdir(), `project-recovery-source-diverged-${Date.now()}`);
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        projectId: "alcove",
        actionsTaken: [
          "Verified the source worktree dev is neither ancestor nor descendant of origin/dev.",
        ],
        delegatedTasks: [],
        finalVerification: "passed",
        reviewGate: { decision: "block" },
        commits: [],
        followUps: ["Reconcile source branch divergence before retrying project recovery."],
      }),
    );
    await writeFile(
      join(runDir, "system-gate.json"),
      JSON.stringify({
        accepted: true,
        resultStatus: "blocked",
        workOrderId: "blocked-recovery",
        projectId: "alcove",
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "alcove",
      projectPath: "/repo/alcove",
      source: "project-recovery",
      taskFamily: "alcove pull-request-review",
      fingerprint: "source-branch-diverged",
      taskId: "loop:alcove:pull-request-review:1",
      now: 1_000,
    });
    coordinator.linkTaskIds(queue.id, ["autopilot:blocked-recovery"], 1_000);
    coordinator.claimIds([queue.id], { now: 1_001, leaseId: "recovery", limit: 1 });
    coordinator.markRunning(queue.id, "recovery", 1_001, "blocked-recovery");
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:alcove:pull-request-review:1",
          source: "loop-engineering",
          name: "alcove pull-request-review",
          status: "failed",
          repairStatus: "running",
          scheduledAt: 1_000,
          updatedAt: 1_500,
        },
        {
          taskId: "autopilot:blocked-recovery",
          source: "autopilot-delegate",
          name: "alcove active delegated task",
          status: "failed",
          repairStatus: "pending",
          error: "active delegation ended with blocked",
          reportPath: runDir,
          scheduledAt: 1_100,
          updatedAt: 1_500,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 1, fixed: 0, blocked: 0 });
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "retry-wait",
      attempt: 1,
    });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:alcove:pull-request-review:1",
      "pending",
      expect.stringContaining("returned to the repair queue"),
    );
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:blocked-recovery",
      "pending",
      expect.stringContaining("returned to the repair queue"),
    );
  });

  it("terminalizes stale pending recoveries already closed by accepted blocked evidence", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "geo",
      projectPath: "/repo/geo",
      source: "project-recovery",
      taskFamily: "active delegated task",
      fingerprint: "unknown",
      taskId: "autopilot:blocked-recovery",
      summary:
        "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
      now: 1_000,
    });

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [],
      coordinator,
      updateRepairStatus: vi.fn(),
    });

    expect(result).toEqual({ checked: 0, fixed: 0, blocked: 1 });
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "blocked",
      updatedAt: 2_000,
    });
  });

  it("does not close an active recovery that is still running from accepted blocked artifacts", async () => {
    const root = join(tmpdir(), `project-recovery-running-artifact-${Date.now()}`);
    const runDir = join(root, "blocked");
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        finalVerification: "passed",
        reviewGate: { decision: "block" },
      }),
    );
    await writeFile(
      join(runDir, "system-gate.json"),
      JSON.stringify({ accepted: true, resultStatus: "blocked" }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "geo",
      projectPath: "/repo/geo",
      source: "project-recovery",
      taskFamily: "geo active delegated task",
      fingerprint: "unknown",
      taskId: "autopilot:original",
      summary: "original failed",
      now: 1_000,
    });
    coordinator.linkTaskIds(
      queue.id,
      ["autopilot:blocked-recovery", "autopilot:live-recovery"],
      1_100,
    );
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:original",
          source: "autopilot-delegate",
          name: "geo active delegated task",
          status: "failed",
          repairStatus: "pending",
          scheduledAt: 1_000,
          updatedAt: 1_050,
        },
        {
          taskId: "autopilot:blocked-recovery",
          source: "autopilot-delegate",
          name: "geo active delegated task",
          status: "failed",
          repairStatus: "pending",
          reportPath: runDir,
          scheduledAt: 1_050,
          updatedAt: 1_100,
        },
        {
          taskId: "autopilot:live-recovery",
          source: "autopilot-delegate",
          name: "geo active delegated task",
          status: "running",
          scheduledAt: 1_100,
          updatedAt: 1_500,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 1, fixed: 0, blocked: 1 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:original",
      "blocked",
      "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
    );
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:blocked-recovery",
      "blocked",
      "Closed from the authoritative accepted blocked project recovery; no retryable project repair remains.",
    );
    expect(updateRepairStatus).not.toHaveBeenCalledWith(
      "autopilot:live-recovery",
      expect.anything(),
      expect.anything(),
    );
  });

  it("does not classify a successful original task as an incomplete recovery", async () => {
    const root = join(tmpdir(), `project-recovery-success-${Date.now()}`);
    const runDir = join(root, "run");
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "completed",
        finalVerification: "passed",
        reviewGate: { decision: "block" },
      }),
    );
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:bug-fix:success",
          source: "loop-engineering",
          name: "geo bug-fix",
          status: "success",
          reportPath: join(runDir, "supervisor-final-summary.json"),
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
      ],
      coordinator: new RepairCoordinator(new InMemoryRepairQueueStore()),
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 0, fixed: 0, blocked: 0 });
    expect(updateRepairStatus).not.toHaveBeenCalled();
  });

  it("reuses a due pending project recovery instead of creating another queue record", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    coordinator.enqueue({
      projectId: "geo",
      projectPath: "/repo/geo",
      source: "project-recovery",
      taskFamily: "bug-fix",
      fingerprint: "older-worker-handoff",
      taskId: "loop:geo:bug-fix:4",
      now: 1_000,
    });
    const dispatch = vi.fn(async () => ({ status: "queued" as const, runId: "recovery-4" }));
    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:bug-fix:5",
          source: "loop-engineering",
          name: "geo bug-fix",
          status: "failed",
          summary: "supervisor-failed because worker handoff failed",
          scheduledAt: 1_500,
          updatedAt: 1_900,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [{ id: "geo", name: "Geo", path: "/repo/geo" }],
        repositories: [],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus: vi.fn(),
      dispatch,
      canonicalize: (path) => path,
    });
    expect(result).toMatchObject({ enqueued: 0, dispatched: 1 });
    expect(dispatch).toHaveBeenCalledOnce();
    expect(coordinator.list()).toHaveLength(1);
  });

  it("blocks a delegated recovery when the authoritative summary fails verification", async () => {
    const root = join(tmpdir(), `project-recovery-blocked-${Date.now()}`);
    const runDir = join(root, "run");
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        projectId: "geo",
        actionsTaken: [],
        delegatedTasks: [],
        finalVerification: "failed",
        reviewGate: { decision: "block" },
        commits: [],
        followUps: [],
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "geo",
      projectPath: "/repo/geo",
      source: "project-recovery",
      taskFamily: "bug-fix",
      fingerprint: "blocked",
      taskId: "loop:geo:bug-fix:6",
      now: 1_000,
    });
    coordinator.claimIds([queue.id], { now: 1_001, leaseId: "recovery", limit: 1 });
    coordinator.markRunning(queue.id, "recovery", 1_001);
    const updateRepairStatus = vi.fn();
    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:bug-fix:6",
          source: "loop-engineering",
          name: "geo bug-fix",
          status: "failed",
          reportPath: runDir,
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "running",
        },
      ],
      coordinator,
      updateRepairStatus,
    });
    expect(result).toEqual({ checked: 1, fixed: 0, blocked: 1 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:bug-fix:6",
      "blocked",
      "Authoritative supervisor final summary reports blocked recovery (status=blocked).",
    );
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "blocked",
    });
  });

  it("terminalizes accepted blocked recoveries that proved no project repair applies", async () => {
    const root = join(tmpdir(), `project-recovery-not-reproducible-${Date.now()}`);
    const runDir = join(root, "run");
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "blocked",
        projectId: "english-pilot",
        actionsTaken: ["verified current gates and found no project-side bug"],
        delegatedTasks: [],
        finalVerification: "passed",
        reviewGate: {
          decision: "block",
          deterministicGates: [{ name: "tests", result: "passed" }],
        },
        commits: [],
        followUps: ["repair worker/control reconciliation in tmux-claude-bot"],
      }),
    );
    await writeFile(
      join(runDir, "system-gate.json"),
      JSON.stringify({
        accepted: true,
        resultStatus: "blocked",
      }),
    );
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queue = coordinator.enqueue({
      projectId: "english-pilot",
      projectPath: "/repo/english-pilot",
      source: "project-recovery",
      taskFamily: "active delegated task",
      fingerprint: "invalid-final-summary",
      taskId: "autopilot:1786946946679-english-pilot-active-delegate",
      now: 1_000,
    });
    coordinator.claimIds([queue.id], { now: 1_001, leaseId: "recovery", limit: 1 });
    coordinator.markRunning(queue.id, "recovery", 1_001);
    const updateRepairStatus = vi.fn();

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:1786946946679-english-pilot-active-delegate",
          source: "autopilot-delegate",
          name: "english-pilot active delegated task",
          status: "failed",
          failureKind: "invalid-final-summary",
          reportPath: runDir,
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "running",
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 1, fixed: 0, blocked: 1 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:1786946946679-english-pilot-active-delegate",
      "not-reproducible",
      expect.stringContaining("no project repair was applicable"),
    );
    expect(coordinator.list().find((record) => record.id === queue.id)).toMatchObject({
      status: "not-reproducible",
    });
  });

  it("does not mutate a running ledger item when its final artifact is absent", async () => {
    const updateRepairStatus = vi.fn();
    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:bug-fix:7",
          source: "loop-engineering",
          name: "geo bug-fix",
          status: "failed",
          reportPath: "/missing/supervisor.md",
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "running",
        },
      ],
      coordinator: new RepairCoordinator(new InMemoryRepairQueueStore()),
      updateRepairStatus,
    });
    expect(result).toEqual({ checked: 0, fixed: 0, blocked: 0 });
    expect(updateRepairStatus).not.toHaveBeenCalled();
  });

  it("queues and dispatches retryable configured projects but stops owner decisions", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const updateRepairStatus = vi.fn();
    const dispatch = vi.fn(async () => ({ status: "queued" as const, runId: "recovery-1" }));

    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:alcove:architecture:1000",
          source: "loop-engineering",
          name: "alcove architecture",
          status: "failed",
          summary: "supervisor-failed because the worker handoff did not start",
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
        {
          taskId: "loop:geo:pull-request-review:1002",
          source: "loop-engineering",
          name: "geo pull-request-review",
          status: "failed",
          summary:
            "Recovery classification: needs-owner-decision; failure evidence is not specific enough",
          scheduledAt: 1_002,
          updatedAt: 1_500,
          repairStatus: "blocked",
          reportPath: "/missing/supervisor.md",
        },
        {
          taskId: "loop:geo:pull-request-review:1001",
          source: "loop-engineering",
          name: "geo pull-request-review",
          status: "failed",
          summary: "PR is draft and mergeable=CONFLICTING",
          scheduledAt: 1_001,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [
          { id: "alcove", name: "Alcove", path: "/repo/alcove" },
          { id: "geo", name: "Geo", path: "/repo/geo" },
        ],
        repositories: [],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus,
      dispatch,
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ classified: 3, enqueued: 1, dispatched: 1 });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:pull-request-review:1001",
      "blocked",
      expect.stringContaining("needs-owner-decision"),
    );
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:pull-request-review:1002",
      "blocked",
      expect.stringContaining("needs-owner-decision"),
    );
    expect(coordinator.list()).toHaveLength(1);
  });

  it("classifies recovery evidence from a run directory instead of falling back to owner decision", async () => {
    const root = join(tmpdir(), `project-recovery-directory-evidence-${Date.now()}`);
    const reportPath = join(root, "run");
    process.env.TCB_STATE_DIR = join(root, "state");
    await mkdir(reportPath, { recursive: true });
    await writeFile(
      join(reportPath, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "completed",
        actionsTaken: ["recovered a failed worktree branch preparation"],
      }),
    );
    await writeFile(
      join(reportPath, "system-gate.json"),
      JSON.stringify({ accepted: false, resultStatus: "supervisor-failed" }),
    );
    const dispatch = vi.fn(async () => ({ status: "queued" as const, runId: "recovery-2" }));

    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:run-1-geo-active-delegate",
          source: "autopilot-delegate",
          name: "geo active delegated task",
          status: "failed",
          error: "terminal summary status=blocked",
          summary:
            "Recovery classification: needs-owner-decision; failure evidence is not specific enough",
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "blocked",
          reportPath,
        },
      ],
      config: {
        projects: [{ id: "geo", name: "Geo", path: "/repo/geo" }],
        repositories: [],
        workspaces: [],
      },
      coordinator: new RepairCoordinator(new InMemoryRepairQueueStore()),
      updateRepairStatus: vi.fn(),
      dispatch,
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ ownerDecision: 0, enqueued: 1, dispatched: 1 });
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it("queues and dispatches failed Autopilot delegations for configured projects", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const updateRepairStatus = vi.fn();
    const dispatch = vi.fn(async () => ({
      status: "queued" as const,
      runId: "recovery-autopilot",
    }));

    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:1785948345737-alcove-active-delegate",
          source: "autopilot-delegate",
          name: "alcove active delegated task",
          status: "failed",
          error: "invalid-summary",
          failureKind: "invalid-final-summary",
          summary:
            "Active delegated task did not pass its final execution or system acceptance gate.",
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [{ id: "alcove", name: "Alcove", path: "/repo/alcove" }],
        repositories: [],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus,
      dispatch,
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ classified: 1, enqueued: 1, dispatched: 1 });
    expect(dispatch).toHaveBeenCalledOnce();
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:1785948345737-alcove-active-delegate",
      "running",
      expect.stringContaining("Project recovery delegated"),
    );
    expect(coordinator.list()).toHaveLength(1);
    expect(coordinator.list()[0]?.linkedTaskIds).toEqual([
      "autopilot:1785948345737-alcove-active-delegate",
      "autopilot:recovery-autopilot",
    ]);
  });

  it("deduplicates repeated project recovery evidence while linking all source tasks", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const summary =
      "loop-engineering schedule discovered; no explicit run record was found yet; Reconciled missing expected task after its scheduled time passed without a run record.";

    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:tmux-claude-bot:bug-fix:1",
          source: "loop-engineering",
          name: "tmux-claude-bot bug-fix",
          status: "failed",
          summary,
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
        {
          taskId: "loop:tmux-claude-bot:security-maintenance:2",
          source: "loop-engineering",
          name: "tmux-claude-bot security-maintenance",
          status: "failed",
          summary,
          scheduledAt: 1_100,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [{ id: "tmux-claude-bot", name: "tmux-claude-bot", path: "/repo/bot" }],
        repositories: [],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus: vi.fn(),
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ classified: 2, enqueued: 1 });
    expect(coordinator.list()).toHaveLength(1);
    expect(coordinator.list()[0]).toMatchObject({
      fingerprint: summary,
      linkedTaskIds: [
        "loop:tmux-claude-bot:bug-fix:1",
        "loop:tmux-claude-bot:security-maintenance:2",
      ],
    });
  });

  it("closes the original task when its project recovery delegation succeeds", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const updateRepairStatus = vi.fn();
    const queueRecord = coordinator.enqueue({
      projectId: "alcove",
      projectPath: "/repo/alcove",
      source: "project-recovery",
      taskFamily: "alcove active delegated task",
      fingerprint: "invalid-summary",
      taskId: "autopilot:original",
      now: 1_000,
    });
    coordinator.linkTaskIds(queueRecord.id, ["autopilot:recovery"], 1_001);
    coordinator.claimIds([queueRecord.id], { now: 1_002, leaseId: "recovery", limit: 1 });
    coordinator.markRunning(queueRecord.id, "recovery", 1_003);

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:original",
          source: "autopilot-delegate",
          name: "alcove active delegated task",
          scheduledAt: 1,
          status: "failed",
          repairStatus: "running",
          updatedAt: 1_003,
        },
        {
          taskId: "autopilot:recovery",
          source: "autopilot-delegate",
          name: "alcove active delegated task",
          scheduledAt: 1_004,
          status: "success",
          repairStatus: "not-needed",
          updatedAt: 1_999,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toMatchObject({ checked: 1, fixed: 1, blocked: 0 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:original",
      "fixed",
      expect.stringContaining("project recovery delegation"),
    );
    expect(coordinator.list()[0]).toMatchObject({ status: "fixed" });
  });

  it("closes stale blocked originals when their linked project recovery delegation succeeds", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const updateRepairStatus = vi.fn();
    const queueRecord = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "tmux-claude-bot active delegated task",
      fingerprint: "unknown",
      taskId: "autopilot:lease-failure",
      now: 1_000,
    });
    coordinator.linkTaskIds(queueRecord.id, ["autopilot:successful-recovery"], 1_001);

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:lease-failure",
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          scheduledAt: 1,
          status: "failed",
          repairStatus: "blocked",
          error: "queued task could not acquire its supervisor lease",
          updatedAt: 1_003,
        },
        {
          taskId: "autopilot:successful-recovery",
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          scheduledAt: 1_004,
          status: "success",
          repairStatus: "not-needed",
          updatedAt: 1_999,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toMatchObject({ checked: 1, fixed: 1, blocked: 0 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:lease-failure",
      "fixed",
      expect.stringContaining("project recovery delegation"),
    );
    expect(coordinator.list()[0]).toMatchObject({ status: "fixed" });
  });

  it("keeps originals pending when an unlinked successful final summary names them", async () => {
    const stateDir = join(tmpdir(), `project-recovery-summary-match-${Date.now()}`);
    process.env.TCB_STATE_DIR = stateDir;
    const runDir = join(stateDir, "loop-runs", "fluent-frame", "recovery-run");
    await mkdir(runDir, { recursive: true });
    await writeFile(
      join(runDir, "supervisor-final-summary.json"),
      JSON.stringify({
        status: "completed",
        projectId: "fluent-frame",
        actionsTaken: [
          "Original task autopilot:stale-fluent-frame final repair status: recovered/no-delta.",
        ],
        delegatedTasks: [],
        finalVerification: "passed",
        reviewGate: { decision: "pass" },
        commits: [],
        followUps: [],
      }),
    );

    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const updateRepairStatus = vi.fn();
    coordinator.enqueue({
      projectId: "fluent-frame",
      projectPath: "/repo/fluent-frame",
      source: "project-recovery",
      taskFamily: "fluent-frame active delegated task",
      fingerprint: "unknown",
      taskId: "autopilot:stale-fluent-frame",
      now: 1_000,
    });

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:stale-fluent-frame",
          source: "autopilot-delegate",
          name: "fluent-frame active delegated task",
          scheduledAt: 1,
          status: "failed",
          repairStatus: "pending",
          updatedAt: 1_003,
        },
        {
          taskId: "autopilot:recovery-run",
          source: "autopilot-delegate",
          name: "fluent-frame active delegated task",
          scheduledAt: 1_004,
          status: "success",
          repairStatus: "not-needed",
          updatedAt: 1_999,
          reportPath: runDir,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toMatchObject({ checked: 0, fixed: 0, blocked: 0 });
    expect(updateRepairStatus).not.toHaveBeenCalled();
    expect(coordinator.list()[0]).toMatchObject({ status: "pending", attempt: 0 });
  });

  it("closes a terminal blocked project recovery record when a linked recovery later succeeds", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const updateRepairStatus = vi.fn();
    const queueRecord = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "tmux-claude-bot security-maintenance",
      fingerprint: "missing-run-record",
      taskId: "loop:tmux-claude-bot:automation-governance-review:1787538900000",
      now: 1_000,
    });
    coordinator.markTerminal(queueRecord.id, "blocked", 1_001);
    coordinator.linkTaskIds(
      queueRecord.id,
      ["autopilot:1787540909921-tmux-claude-bot-active-delegate"],
      1_002,
    );

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:tmux-claude-bot:automation-governance-review:1787538900000",
          source: "loop-engineering",
          name: "tmux-claude-bot automation-governance-review",
          scheduledAt: 1,
          status: "failed",
          repairStatus: "blocked",
          summary: "Authoritative supervisor final summary reports blocked recovery.",
          updatedAt: 1_003,
        },
        {
          taskId: "autopilot:1787540909921-tmux-claude-bot-active-delegate",
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          scheduledAt: 1_004,
          status: "success",
          repairStatus: "not-needed",
          summary:
            "Original task loop:tmux-claude-bot:automation-governance-review:1787538900000 is fixed by merged PR #206.",
          updatedAt: 1_999,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toMatchObject({ checked: 1, fixed: 1, blocked: 0 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:tmux-claude-bot:automation-governance-review:1787538900000",
      "fixed",
      expect.stringContaining("project recovery delegation"),
    );
    expect(coordinator.list()[0]).toMatchObject({ status: "fixed" });
  });

  it("keeps terminal blocked project recovery records closed without linked recovery evidence", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const updateRepairStatus = vi.fn();
    const queueRecord = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "project-recovery",
      taskFamily: "tmux-claude-bot security-maintenance",
      fingerprint: "missing-run-record",
      taskId: "loop:tmux-claude-bot:security-maintenance:1787332800000",
      now: 1_000,
    });
    coordinator.markTerminal(queueRecord.id, "blocked", 1_001);

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:tmux-claude-bot:security-maintenance:1787332800000",
          source: "loop-engineering",
          name: "tmux-claude-bot security-maintenance",
          scheduledAt: 1,
          status: "failed",
          repairStatus: "blocked",
          summary: "Authoritative supervisor final summary reports blocked recovery.",
          updatedAt: 1_003,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toEqual({ checked: 0, fixed: 0, blocked: 0 });
    expect(updateRepairStatus).not.toHaveBeenCalled();
    expect(coordinator.list()[0]).toMatchObject({ status: "blocked" });
  });

  it("closes legacy loop-engineering queue records when their linked project recovery succeeds", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const updateRepairStatus = vi.fn();
    const queueRecord = coordinator.enqueue({
      projectId: "tmux-claude-bot",
      projectPath: "/repo/tmux-claude-bot",
      source: "loop-engineering",
      taskFamily: "tmux-claude-bot architecture",
      fingerprint: "unknown",
      taskId: "loop:tmux-claude-bot:1000",
      now: 1_000,
    });
    coordinator.linkTaskIds(queueRecord.id, ["autopilot:successful-recovery"], 1_001);

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:tmux-claude-bot:1000",
          source: "loop-engineering",
          name: "tmux-claude-bot architecture",
          scheduledAt: 1,
          status: "failed",
          repairStatus: "pending",
          error: "assessment result did not include a numeric score",
          updatedAt: 1_003,
        },
        {
          taskId: "autopilot:successful-recovery",
          source: "autopilot-delegate",
          name: "tmux-claude-bot active delegated task",
          scheduledAt: 1_004,
          status: "success",
          repairStatus: "not-needed",
          updatedAt: 1_999,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toMatchObject({ checked: 1, fixed: 1, blocked: 0 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:tmux-claude-bot:1000",
      "fixed",
      expect.stringContaining("project recovery delegation"),
    );
    expect(coordinator.list()[0]).toMatchObject({ status: "fixed" });
  });

  it("closes the original task when a later recovery succeeds after an earlier failed attempt", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const updateRepairStatus = vi.fn();
    const queueRecord = coordinator.enqueue({
      projectId: "alcove",
      projectPath: "/repo/alcove",
      source: "project-recovery",
      taskFamily: "alcove active delegated task",
      fingerprint: "invalid-summary",
      taskId: "autopilot:original",
      now: 1_000,
    });
    coordinator.linkTaskIds(queueRecord.id, ["autopilot:failed-recovery"], 1_001);
    coordinator.linkTaskIds(queueRecord.id, ["autopilot:successful-recovery"], 1_002);
    coordinator.claimIds([queueRecord.id], { now: 1_003, leaseId: "recovery", limit: 1 });
    coordinator.markRunning(queueRecord.id, "recovery", 1_004);

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "autopilot:original",
          source: "autopilot-delegate",
          name: "alcove active delegated task",
          scheduledAt: 1,
          status: "failed",
          repairStatus: "running",
          updatedAt: 1_004,
        },
        {
          taskId: "autopilot:failed-recovery",
          source: "autopilot-delegate",
          name: "alcove active delegated task",
          scheduledAt: 1_005,
          status: "failed",
          repairStatus: "pending",
          updatedAt: 1_500,
        },
        {
          taskId: "autopilot:successful-recovery",
          source: "autopilot-delegate",
          name: "alcove active delegated task",
          scheduledAt: 1_006,
          status: "success",
          repairStatus: "not-needed",
          updatedAt: 1_999,
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toMatchObject({ checked: 1, fixed: 1, blocked: 0 });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "autopilot:original",
      "fixed",
      expect.stringContaining("project recovery delegation"),
    );
    expect(updateRepairStatus).not.toHaveBeenCalledWith(
      "autopilot:original",
      "pending",
      expect.any(String),
    );
    expect(coordinator.list()[0]).toMatchObject({ status: "fixed" });
  });

  it("keeps project recovery pending when an unlinked successful summary names the original task", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const updateRepairStatus = vi.fn();
    coordinator.enqueue({
      projectId: "knowledge-engine",
      projectPath: "/repo/knowledge-engine",
      source: "project-recovery",
      taskFamily: "knowledge-engine security-maintenance",
      fingerprint: "unknown",
      taskId: "loop:knowledge-engine:security-maintenance:1786636200000",
      now: 1_000,
    });

    const result = await reconcileProjectRecoveryArtifacts({
      now: 2_000,
      records: [
        {
          taskId: "loop:knowledge-engine:security-maintenance:1786636200000",
          source: "loop-engineering",
          name: "knowledge-engine security-maintenance",
          scheduledAt: 1,
          status: "failed",
          repairStatus: "pending",
          updatedAt: 1_500,
        },
        {
          taskId: "autopilot:successful-recovery",
          source: "autopilot-delegate",
          name: "knowledge-engine active delegated task",
          scheduledAt: 1_600,
          status: "success",
          repairStatus: "not-needed",
          updatedAt: 1_999,
          summary:
            "Per-original-task final repair status: loop:knowledge-engine:security-maintenance:1786636200000 completed-no-delta.",
        },
      ],
      coordinator,
      updateRepairStatus,
    });

    expect(result).toMatchObject({ checked: 0, fixed: 0, blocked: 0 });
    expect(updateRepairStatus).not.toHaveBeenCalled();
    expect(coordinator.list()[0]).toMatchObject({ status: "pending", attempt: 0 });
  });

  it("blocks external waits without dispatching them", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const updateRepairStatus = vi.fn();
    const dispatch = vi.fn();
    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:security-maintenance:1000",
          source: "loop-engineering",
          name: "geo security-maintenance",
          status: "failed",
          summary: "GitHub runner is unavailable",
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [{ id: "geo", name: "Geo", path: "/repo/geo" }],
        repositories: [],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus,
      dispatch,
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({
      classified: 1,
      enqueued: 0,
      dispatched: 0,
      waitingExternal: 1,
    });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:security-maintenance:1000",
      "blocked",
      "Recovery classification: waiting-external; evidence points to an external service or execution dependency",
    );
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("queues retryable work without claiming it when dispatch is not configured", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:architecture:1006",
          source: "loop-engineering",
          name: "geo architecture",
          status: "failed",
          summary: "supervisor-failed because worker handoff failed",
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [{ id: "geo", name: "Geo", path: "/repo/geo" }],
        repositories: [],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus: vi.fn(),
      canonicalize: (path) => path,
    });

    expect(result).toMatchObject({ classified: 1, enqueued: 1, dispatched: 0 });
    expect(coordinator.list()[0]).toMatchObject({ status: "pending" });
  });

  it("keeps stale external waits blocked when better evidence is found", async () => {
    const updateRepairStatus = vi.fn();
    await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:security-maintenance:1003",
          source: "loop-engineering",
          name: "geo security-maintenance",
          status: "failed",
          summary:
            "Recovery classification: needs-owner-decision; failure evidence is not specific enough",
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "blocked",
          reportPath: "/missing/supervisor.md",
          error: "runner is unavailable",
        },
      ],
      config: {
        projects: [{ id: "geo", name: "Geo", path: "/repo/geo" }],
        repositories: [],
        workspaces: [],
      },
      coordinator: new RepairCoordinator(new InMemoryRepairQueueStore()),
      updateRepairStatus,
      canonicalize: (path) => path,
    });
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:security-maintenance:1003",
      "blocked",
      expect.stringContaining("waiting-external"),
    );
  });

  it("marks unavailable configured paths as owner decisions", async () => {
    const updateRepairStatus = vi.fn();
    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:architecture:1004",
          source: "loop-engineering",
          name: "geo architecture",
          status: "failed",
          summary: "supervisor-failed",
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [{ id: "geo", name: "Geo", path: "/repo/geo" }],
        repositories: [],
        workspaces: [],
      },
      coordinator: new RepairCoordinator(new InMemoryRepairQueueStore()),
      updateRepairStatus,
      canonicalize: (path) => path,
      verifyProjectPath: () => false,
    });
    expect(result.unconfigured).toBe(1);
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:architecture:1004",
      "blocked",
      expect.stringContaining("configured project is unavailable"),
    );
  });

  it("dead-letters a project recovery after the persisted retry limit", async () => {
    const coordinator = new RepairCoordinator(new InMemoryRepairQueueStore());
    const queued = coordinator.enqueue({
      projectId: "geo",
      projectPath: "/repo/geo",
      source: "project-recovery",
      taskFamily: "architecture",
      fingerprint: "supervisor-failed",
      taskId: "loop:geo:architecture:1005",
      now: 1_000,
    });
    for (let attempt = 0; attempt < 3; attempt++) {
      coordinator.claimIds([queued.id], {
        now: 1_100 + attempt * 100,
        leaseId: `lease-${attempt}`,
        limit: 1,
      });
      coordinator.releaseForRetry(queued.id, 1_101 + attempt * 100);
    }
    const updateRepairStatus = vi.fn();
    const result = await runProjectRecoveryPass({
      now: 2_000,
      records: [
        {
          taskId: "loop:geo:architecture:1005",
          source: "loop-engineering",
          name: "geo architecture",
          status: "failed",
          summary: "supervisor-failed",
          scheduledAt: 1_000,
          updatedAt: 1_500,
          repairStatus: "pending",
        },
      ],
      config: {
        projects: [{ id: "geo", name: "Geo", path: "/repo/geo" }],
        repositories: [],
        workspaces: [],
      },
      coordinator,
      updateRepairStatus,
      canonicalize: (path) => path,
    });
    expect(result.deadLetter).toBe(1);
    expect(updateRepairStatus).toHaveBeenCalledWith(
      "loop:geo:architecture:1005",
      "blocked",
      expect.stringContaining("attempt limit"),
    );
  });
});
