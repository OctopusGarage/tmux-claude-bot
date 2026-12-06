import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_CONTEXT_DELEGATE_REQUIREMENT } from "../../src/core/autopilot/delegated-task.js";
import { type LoopProjectConfig, parseLoopConfigYaml } from "../../src/core/loop/config.js";
import {
  buildActiveDelegatedTaskWorkOrder,
  buildLoopWorkOrder,
  buildLoopWorkspaceWorkOrder,
  buildRepositoryPullRequestReviewWorkOrder,
  buildWorkspaceArchitectureWorkOrder,
  finalMarkerForWorkOrder,
  parseSupervisorFinalSummary,
  parseSupervisorFinalSummaryFile,
  withLoopExecutionWorktree,
} from "../../src/core/loop/work-order.js";
import type { OpportunityCategory } from "../../src/core/opportunities/types.js";
import {
  buildLoopSupervisorFinalizationPrompt,
  buildLoopSupervisorPrompt,
  buildLoopSupervisorRevisionPrompt,
} from "../../src/core/prompts/loop-supervisor.js";

const config = parseLoopConfigYaml(`
skills:
  approved:
    - id: improve-codebase-architecture
      sourceUrl: https://github.com/mattpocock/skills
      sourcePath: skills/engineering/improve-codebase-architecture
      ref: 082131022ca026f353ab74d9a6e1dcc11adbd954
      checksum: sha256:abc
      platforms: [codex]
      tags: [architecture]
      trustLevel: approved
      risk: medium
      updatePolicy: notify
projects:
  - id: datavibe
    name: Datavibe
    path: /repo/datavibe
    agent: codex
    schedule: "30 5 * * *"
    runner:
      kind: agent-supervised
      timeoutMs: 7200000
      maxTurns: 20
    goal: Improve architecture.
    maxRounds: 3
    targetScore: 90
    assessment:
      command: pnpm assess
    execution:
      agent: true
    allowedActions: [tests, docs, small-refactor]
    blockedActions: [direct-model-api, dependency-upgrade, broad-rewrite]
`);

function firstProject() {
  const project = config.projects[0];
  if (project === undefined) throw new Error("expected test config project");
  return project;
}

function automationGovernanceReviewProject(): LoopProjectConfig {
  return {
    ...firstProject(),
    automationGovernanceReview: {
      enabled: true,
      schedule: "35 2 * * *",
      branch: "loop/datavibe/automation-governance-review",
      targetScore: 90,
      maxFindings: 4,
      allowRepairPr: true,
      requireAiEval: true,
      prompt: "Focus on Loop Supervisor and system gate logic.",
    },
    commit: {
      enabled: true,
      perRound: false,
      branch: "loop/datavibe/architecture",
    },
    pullRequest: {
      enabled: true,
      base: "dev",
      switchBack: "dev",
      autoMerge: true,
      mergeMethod: "squash" as const,
    },
  };
}

describe("loop supervisor work order", () => {
  it("keeps all supervisor prompts aligned with strict follow-up and learning shapes", () => {
    const workOrder = buildLoopWorkOrder({
      config,
      project: firstProject(),
      scheduledAt: 1_750_000_000_000,
      runId: "summary-shapes",
    });
    const summary = {
      status: "blocked",
      projectId: "datavibe",
      actionsTaken: ["Inspected the blocked execution."],
      delegatedTasks: [],
      finalVerification: "failed",
      commits: [],
      followUps: ["Recheck the recorded blocker."],
      learning: {
        regressionCandidates: [],
        capabilityEvalCandidates: [],
        monitorOrTraceCandidates: [],
        documentationCandidates: [],
      },
    };
    const parse = (value: unknown) =>
      parseSupervisorFinalSummary(
        `${workOrder.requiredFinalMarker}\n${JSON.stringify(value)}`,
        workOrder.id,
      );
    expect(parse(summary).ok).toBe(true);
    expect(parse({ ...summary, learning: undefined }).ok).toBe(true);
    expect(parse({ ...summary, followUps: [{ action: "Recheck", evidence: [] }] })).toEqual({
      ok: false,
      reason: "invalid-summary",
    });
    for (const key of Object.keys(summary.learning)) {
      expect(parse({ ...summary, learning: { ...summary.learning, [key]: undefined } })).toEqual({
        ok: false,
        reason: "invalid-summary",
      });
    }
    for (const prompt of [
      buildLoopSupervisorPrompt(workOrder),
      buildLoopSupervisorFinalizationPrompt(workOrder, "invalid-summary"),
      buildLoopSupervisorRevisionPrompt({
        workOrder,
        failures: ["invalid-summary"],
        attempt: 1,
        maxAttempts: 2,
        previousOutput: "invalid-summary",
      }),
    ]) {
      expect(prompt).toContain("followUps must be an array of strings, never objects");
      expect(prompt).toContain(
        "If learning is present, all four fields are required string arrays",
      );
      expect(prompt).toContain("use [] for categories with no candidates");
    }
  });

  it("builds a bounded work order from project config", () => {
    const project = firstProject();
    const workOrder = buildLoopWorkOrder({
      config,
      project,
      scheduledAt: Date.parse("2026-07-16T05:30:00Z"),
      runId: "1752643800000-datavibe",
    });

    expect(workOrder).toMatchObject({
      id: "1752643800000-datavibe",
      projectId: "datavibe",
      projectPath: "/repo/datavibe",
      executionIsolation: {
        mode: "supervised-worker",
        expectedWorktree: "/repo/datavibe",
        contextReset: "compact",
        cleanup: {
          success: "release-worker",
          failure: "retain-for-ttl",
          retainFailureForHours: 0,
        },
      },
      agent: "codex",
      maxRounds: 3,
      targetScore: 90,
      runner: {
        kind: "agent-supervised",
        timeoutMs: 7200000,
        maxTurns: 20,
        requireConfirmation: false,
      },
      requiredFinalMarker: "[LOOP_SUPERVISOR_DONE:1752643800000-datavibe]",
    });
    expect(workOrder.finalSummaryPath).toContain(
      "loop-runs/datavibe/1752643800000-datavibe/supervisor-final-summary.json",
    );
    expect(workOrder.skills.approved[0]?.id).toBe("improve-codebase-architecture");
  });

  it("derives a run-specific branch from a configured commit branch", () => {
    const project = {
      ...firstProject(),
      commit: {
        enabled: true,
        perRound: true,
        branch: "loop/datavibe/architecture",
      },
    };

    const workOrder = buildLoopWorkOrder({
      config,
      project,
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe",
    });

    expect(workOrder.commitPolicy.branch).toBe("loop/datavibe/architecture/1752643800000-datavibe");
  });

  it("renders a prompt with policy, commands, and the final marker", () => {
    const workOrder = buildLoopWorkOrder({
      config,
      project: firstProject(),
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe",
      projectSessionPrefix: "tmux_proj_",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder.notificationSession).toBe("tmux_proj_-repo-datavibe");
    expect(workOrder.workerSession).toBe("tmux_proj_loop-worker-datavibe-1752643800000-datavibe");
    expect(prompt).toContain("You are the Loop Supervisor for tmux-claude-bot.");
    expect(prompt).toContain("Do not call model-provider APIs.");
    expect(prompt).toContain('send <project> "<task>"');
    expect(prompt).toContain("TCB_STATE_DIR=");
    expect(prompt).toContain("dashboard --json");
    expect(prompt).toContain(
      "open-worker 'tmux_proj_loop-worker-datavibe-1752643800000-datavibe' '/repo/datavibe' --agent codex",
    );
    expect(prompt).not.toContain("open '/repo/datavibe' --agent codex");
    expect(prompt).toContain("Execution isolation:");
    expect(prompt).toContain("lease a dedicated supervised worker context");
    expect(prompt).toContain("Expected worktree: /repo/datavibe");
    expect(prompt).toContain("git -C '/repo/datavibe' rev-parse --show-toplevel");
    expect(prompt).toContain("must equal /repo/datavibe");
    expect(prompt).toContain("do not inject this WorkOrder into ordinary user chat");
    expect(prompt).toContain("Use native agent capabilities inside the worker when useful");
    expect(prompt).toContain(
      "Do not create tmux-claude-bot service roles, queues, leases, or lifecycle state for researcher, planner, evaluator, or subagent work",
    );
    expect(prompt).toContain(
      "Agentic coding loop: Explore -> Plan -> Code -> Verify -> Review -> Record.",
    );
    expect(prompt).toContain(
      "Explore before editing: inspect relevant code, tests, errors, logs, reports, prior handoff, and system-gate evidence",
    );
    expect(prompt).toContain("Plan the smallest verifiable slice");
    expect(prompt).toContain("Code in minimal bounded changes");
    expect(prompt).toContain(
      "Verify with deterministic tests, typecheck, lint, CI, browser/E2E, reproduction commands, or the narrowest available check",
    );
    expect(prompt).toContain(
      "Review behavior, boundaries, regressions, over-engineering, and security risk before finalizing",
    );
    expect(prompt).toContain(
      "Record what failed or was skipped, and say whether it should become a regression test, eval, monitor, trace, checklist, or doc update",
    );
    expect(prompt).toContain("release the worker after successful system acceptance");
    expect(prompt).toContain("configured retention: 0 hour(s)");
    expect(prompt).toContain("git -C '/repo/datavibe' status --short must be clean");
    expect(prompt).toContain("git -C '/repo/datavibe' fetch origin main");
    expect(prompt).toContain("git -C '/repo/datavibe' switch main");
    expect(prompt).toContain("git -C '/repo/datavibe' pull --rebase origin main");
    expect(prompt).not.toContain("cd '/repo/datavibe' && git status");
    expect(prompt).toContain("do not optimize stale code");
    expect(prompt).toContain("supervisor-final-summary.json");
    expect(prompt).toContain("verify");
    expect(prompt).toContain(
      "dashboard --json shows tmux_proj_loop-worker-datavibe-1752643800000-datavibe running with the configured agent and path /repo/datavibe",
    );
    expect(prompt).toContain(
      "control tmux_proj_loop-worker-datavibe-1752643800000-datavibe compact --yes before each delegated optimization round.",
    );
    expect(prompt).toContain(
      'status must be exactly one of: "completed", "blocked", "failed", "timeout", "cancelled"',
    );
    expect(prompt).toContain('Use "completed" for successful no-op runs');
    expect(prompt).toContain(
      "A verified no-delta result is successful completion even when commit and PR policy are enabled",
    );
    expect(prompt).toContain("Do not create an empty commit or no-op PR");
    expect(prompt).toContain('finalVerification must be one string only: "passed"');
    expect(prompt).toContain("reviewGate must be an object");
    expect(prompt).toContain("preMutationReview must list the evidence checked before editing");
    expect(prompt).toContain("AI review is advisory evidence only");
    expect(prompt).toContain("Deterministic gates remain authoritative");
    expect(prompt).toContain("long or potentially unbounded verification commands");
    expect(prompt).toContain("explicit timeout");
    expect(prompt).toContain("portable timeout wrapper");
    expect(prompt).toContain("Do not assume GNU timeout is installed");
    expect(prompt).toContain("gh pr diff <number> --name-only");
    expect(prompt).toContain("gh pr diff <number> --patch");
    expect(prompt).not.toContain("gh pr diff --stat");
    expect(prompt).not.toContain("tcb status");
    expect(prompt).toContain(finalMarkerForWorkOrder("1752643800000-datavibe"));
  });

  it("renders an active delegated task prompt with review, coverage, and eval gates", () => {
    const workOrder = buildActiveDelegatedTaskWorkOrder({
      session: "tmux_proj_repo",
      projectId: "repo",
      projectName: "Repo",
      projectPath: "/repo/app",
      agent: "codex",
      requirement: "Implement the agreed settings flow.",
      scheduledAt: 1752643800000,
      runId: "1752643800000-repo-active-delegate",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder.task).toMatchObject({
      kind: "active-delegated-task",
      sourceSession: "tmux_proj_repo",
      requirement: "Implement the agreed settings flow.",
      requireReview: true,
      requireTests: true,
      requireCoverageReview: true,
      allowAiEval: true,
    });
    expect(workOrder.planning).toMatchObject({
      required: true,
      source: "active-delegation",
      requireOwnerConfirmation: false,
    });
    expect(workOrder.planning?.rubric).toEqual(
      expect.arrayContaining([
        expect.stringContaining("delegationBrief states the objective"),
        expect.stringContaining("implementation stays inside the confirmed requirement"),
      ]),
    );
    expect(workOrder.planning?.acceptanceCriteria).toEqual(
      expect.arrayContaining([
        expect.stringContaining("requested behavior is implemented"),
        expect.stringContaining("final report is sufficient to audit"),
      ]),
    );
    expect(workOrder.planning?.stopConditions).toEqual(
      expect.arrayContaining([expect.stringContaining("too broad, ambiguous, high-risk")]),
    );
    expect(workOrder.commitPolicy.enabled).toBe(false);
    expect(workOrder.pullRequestPolicy?.enabled).toBe(false);
    expect(prompt).toContain("Active delegated task.");
    expect(prompt).toContain("not a cron maintenance run");
    expect(prompt).toContain("Requirement: Implement the agreed settings flow.");
    expect(prompt).toContain("Drive the target project agent until the requested behavior");
    expect(prompt).toContain(
      "Do not split this delegated task into parallel work unless the delegationBrief proves independent acceptance boundaries",
    );
    expect(prompt).toContain("perform an independent review pass");
    expect(prompt).toContain("Run the target project's relevant tests");
    expect(prompt).toContain("Review test coverage for the touched behavior");
    expect(prompt).toContain("agent-backed or deterministic AI eval surface");
    expect(prompt).toContain("preserve the user's active branch context");
    expect(prompt).toContain("must preserve the user's current branch by default");
    expect(prompt).toContain("WorkOrder planning contract:");
    expect(prompt).toContain('"source": "active-delegation"');
    expect(prompt).not.toContain("git fetch origin main");
  });

  it("rejects planned final summaries without a top-level planReview", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "tcb-work-order-"));
    try {
      const finalSummaryPath = join(tempDir, "supervisor-final-summary.json");
      const workOrder = {
        ...buildActiveDelegatedTaskWorkOrder({
          session: "tmux_proj_repo",
          projectId: "repo",
          projectName: "Repo",
          projectPath: "/repo/app",
          agent: "codex",
          requirement: "Implement the agreed settings flow.",
          scheduledAt: 1752643800000,
          runId: "1752643800000-repo-active-delegate",
        }),
        finalSummaryPath,
      };

      writeFileSync(
        finalSummaryPath,
        JSON.stringify({
          status: "completed",
          projectId: "repo",
          actionsTaken: ["Completed the bounded task."],
          delegatedTasks: [],
          finalVerification: "passed",
          reviewGate: {
            preMutationReview: [],
            postMutationReview: [],
            aiReview: "not-applicable",
            deterministicGates: [],
            decision: "pass",
            notes: [],
          },
          commits: [],
          followUps: [],
        }),
      );

      expect(parseSupervisorFinalSummaryFile(workOrder)).toEqual({
        ok: false,
        reason: "invalid-summary",
      });
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("inherits project PR policy for active delegated tasks when a loop project matches", () => {
    const projectPolicy: LoopProjectConfig = {
      ...firstProject(),
      commit: {
        enabled: true,
        perRound: true,
        branch: "loop/datavibe/architecture",
      },
      pullRequest: {
        enabled: true,
        base: "dev",
        switchBack: "dev",
        autoMerge: true,
        mergeMethod: "squash" as const,
        githubAccount: "example-owner",
      },
      recovery: {
        agent: true,
        dirtyWorktree: true,
        maxAttempts: 2,
      },
      eval: {
        command: "pnpm verify:delegation",
        minScore: 95,
      },
      allowedActions: ["tests", "docs", "small-refactor", "dependency-upgrade"],
      blockedActions: ["direct-model-api", "broad-rewrite"],
    };
    const workOrder = buildActiveDelegatedTaskWorkOrder({
      session: "tmux_proj_datavibe",
      projectId: "datavibe",
      projectName: "Datavibe",
      projectPath: "/repo/datavibe",
      agent: "codex",
      requirement: DEFAULT_CONTEXT_DELEGATE_REQUIREMENT,
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe-active-delegate",
      projectPolicy,
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder.commitPolicy).toMatchObject({
      enabled: true,
      perRound: false,
      branch: "loop/datavibe/active-delegate/1752643800000-datavibe-active-delegate",
    });
    expect(workOrder.pullRequestPolicy).toMatchObject({
      enabled: true,
      base: "dev",
      switchBack: "dev",
      autoMerge: true,
      mergeMethod: "squash" as const,
      githubAccount: "example-owner",
    });
    expect(workOrder.recovery).toMatchObject({
      agent: true,
      dirtyWorktree: true,
      maxAttempts: 2,
    });
    expect(workOrder.eval).toEqual({
      command: "pnpm verify:delegation",
      minScore: 95,
    });
    expect(workOrder.allowedActions).toContain("dependency-upgrade");
    expect(prompt).toContain("git -C '/repo/datavibe' fetch origin dev");
    expect(prompt).toContain("git -C '/repo/datavibe' switch dev");
    expect(prompt).toContain("git -C '/repo/datavibe' pull --rebase origin dev");
    expect(prompt).toContain("inherits the target project's PR policy");
    expect(prompt).toContain(
      "loop/datavibe/active-delegate/1752643800000-datavibe-active-delegate",
    );
    expect(prompt).toContain("open or update one PR against dev");
    expect(prompt).toContain("allow auto-merge with --squash only after all gates pass");
    expect(prompt).toContain(
      "In isolated execution, leave the worker on the WorkOrder branch: never checkout or rebase the shared base/switch-back branch",
    );
    expect(prompt).not.toContain("then switch the local worktree back to the configured branch");
    expect(prompt).toContain("GH_TOKEN=\"$(gh auth token --user 'example-owner')\"");
    expect(prompt).toContain(
      "Never expand or paste the token value into prompts, summaries, logs, or chat",
    );
    expect(prompt).not.toContain("must preserve the user's current branch by default");
  });

  it("keeps isolated workers off the shared switch-back branch", () => {
    const workOrder = buildActiveDelegatedTaskWorkOrder({
      session: "tmux_proj_datavibe",
      projectId: "datavibe",
      projectName: "Datavibe",
      projectPath: "/repo/datavibe",
      agent: "codex",
      requirement: "Implement the accepted opportunity.",
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe-active-delegate",
      projectPolicy: {
        ...firstProject(),
        commit: { enabled: true, perRound: false, branch: "loop/datavibe/active-delegate" },
        pullRequest: {
          enabled: true,
          base: "dev",
          switchBack: "dev",
          autoMerge: true,
          mergeMethod: "squash",
        },
      },
    });

    const prompt = buildLoopSupervisorPrompt(
      withLoopExecutionWorktree(workOrder, "/state/loop-worktree/datavibe/run"),
    );

    expect(prompt).toContain(
      "Never checkout, rebase, or merge the configured base or switch-back branch from this isolated worktree",
    );
    expect(prompt).toContain("git -C '/state/loop-worktree/datavibe/run' fetch origin dev");
    expect(prompt).toContain(
      "git -C '/state/loop-worktree/datavibe/run' switch loop/datavibe/active-delegate/1752643800000-datavibe-active-delegate",
    );
    expect(prompt).not.toContain(
      "then switch the local worktree back to dev and rebase it onto origin/dev",
    );
    expect(prompt).not.toContain("git -C '/state/loop-worktree/datavibe/run' switch dev");
    expect(prompt).not.toContain(
      "git -C '/state/loop-worktree/datavibe/run' pull --rebase origin dev",
    );
    expect(prompt).toContain("the bot system owns source branch switch-back after acceptance");
    expect(prompt).toContain(
      "git -C '/state/loop-worktree/datavibe/run' switch loop/datavibe/active-delegate/1752643800000-datavibe-active-delegate",
    );
    expect(prompt).not.toContain("git -C '/state/loop-worktree/datavibe/run' switch dev");
    expect(prompt).not.toContain(
      "git -C '/state/loop-worktree/datavibe/run' pull --rebase origin dev",
    );
  });

  it("keeps non-dependency preflight for explicit read-only smoke active delegations", () => {
    const projectPolicy: LoopProjectConfig = {
      ...firstProject(),
      preflight: {
        commands: [
          "test -d node_modules",
          "test -x node_modules/.bin/vitest",
          "test -x node_modules/.bin/eslint",
          "test -f .env.guard",
        ],
        repair: {
          agent: true,
          prompt: "Install project dependencies before continuing.",
        },
      },
    };

    const workOrder = buildActiveDelegatedTaskWorkOrder({
      session: "tmux_proj_repo",
      projectId: "repo",
      projectName: "Repo",
      projectPath: "/repo/app",
      agent: "codex",
      requirement:
        "Read-only smoke validation of the active delegation contract. Do not modify files, do not commit, do not open a pull request. Inspect repository state and available verification hints only.",
      scheduledAt: 1752643800000,
      runId: "1752643800000-repo-active-delegate",
      projectPolicy,
    });

    expect(workOrder.preflight).toEqual({
      commands: ["test -f .env.guard"],
      repair: { agent: false },
    });
  });

  it("renders a bug-fix prompt that separates real bug repair from architecture work", () => {
    const project = {
      ...firstProject(),
      bugFix: {
        enabled: true,
        schedule: "45 10 * * *",
        branch: "loop/datavibe/bug-fix",
        maxRounds: 4,
        maxBugsPerRound: 1,
        requireRegressionTest: true,
        cleanupPolicy: "balanced" as const,
        prompt: "Focus on scheduler, gate, and state consistency bugs.",
      },
      commit: {
        enabled: true,
        perRound: false,
        branch: "loop/datavibe/architecture",
      },
      pullRequest: {
        enabled: true,
        base: "dev",
        switchBack: "dev",
        autoMerge: false,
        mergeMethod: "squash" as const,
      },
    };
    const workOrder = buildLoopWorkOrder({
      config,
      project,
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe-bug-fix",
      jobKind: "bug-fix",
      projectSessionPrefix: "tmux_proj_",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder.task).toMatchObject({
      kind: "bug-fix",
      maxRounds: 4,
      maxBugsPerRound: 1,
      requireRegressionTest: true,
      cleanupPolicy: "balanced",
    });
    expect(workOrder.cleanupPolicy).toBe("balanced");
    expect(workOrder.maxRounds).toBe(4);
    expect(workOrder.commitPolicy.branch).toBe(
      "loop/datavibe/bug-fix/1752643800000-datavibe-bug-fix",
    );
    expect(prompt).toContain("Bug finding and repair task.");
    expect(prompt).toContain("Search for real bugs only");
    expect(prompt).toContain("Audit through concrete risk lenses");
    expect(prompt).toContain("money, quota, billing, permissions");
    expect(prompt).toContain("Do not nitpick");
    expect(prompt).toContain("Do not add product features");
    expect(prompt).toContain("Cleanup policy is balanced");
    expect(prompt).toContain("Separate candidate bugs from confirmed bugs");
    expect(prompt).toContain(
      "Native parallel exploration may collect candidate bugs, but confirmation and repair must be evidence-chain driven and sequenced through the bounded WorkOrder",
    );
    expect(prompt).toContain("entry point or trigger, affected path, expected behavior");
    expect(prompt).toContain("Before editing, prove the issue is real");
    expect(prompt).toContain("inspect that boundary before confirming the bug");
    expect(prompt).toContain("perform an independent verification pass");
    expect(prompt).toContain("deferred candidate or skipped candidate");
    expect(prompt).toContain("Add or update a focused regression test");
    expect(prompt).toContain("independently re-check the same evidence chain");
    expect(prompt).toContain("checked areas, skipped areas, deferred candidates");
    expect(prompt).toContain("partial coverage must not be presented as proof");
    expect(prompt).toContain("Stop when a round finds no confirmed real bugs");
    expect(prompt).toContain(
      "control tmux_proj_loop-worker-datavibe-1752643800000-datavibe-bug-fix compact --yes before each delegated bug-fix round.",
    );
    expect(prompt).toContain("Focus on scheduler, gate, and state consistency bugs.");
    expect(prompt).toContain("loop/datavibe/bug-fix/1752643800000-datavibe-bug-fix");
    expect(prompt).not.toContain("Architecture target score");
  });

  it("renders an opportunity-discovery prompt that proposes work without editing", () => {
    const project = {
      ...firstProject(),
      opportunityDiscovery: {
        enabled: true,
        schedule: "15 9 * * *",
        scheduleJitterMinutes: 5,
        notificationChannel: "both" as const,
        maxSuggestions: 2,
        minConfidence: "medium" as const,
        categories: ["product-feature", "developer-experience"] satisfies OpportunityCategory[],
        cooldownDays: 14,
        requireEvidence: true,
        prompt: "Prefer ideas that reduce owner coordination.",
      },
      commit: {
        enabled: true,
        perRound: true,
        branch: "loop/datavibe/architecture",
      },
      pullRequest: {
        enabled: true,
        base: "dev",
        switchBack: "dev",
        autoMerge: true,
        mergeMethod: "squash" as const,
      },
      eval: {
        command: "pnpm eval",
        minScore: 95,
      },
    };
    const workOrder = buildLoopWorkOrder({
      config,
      project,
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe-opportunity-discovery",
      jobKind: "opportunity-discovery",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder.task).toMatchObject({
      kind: "opportunity-discovery",
      maxSuggestions: 2,
      minConfidence: "medium",
      categories: ["product-feature", "developer-experience"],
      cooldownDays: 14,
      requireEvidence: true,
      notificationChannel: "both",
    });
    expect(workOrder.opportunityReportPath).toContain(
      "loop-runs/datavibe/1752643800000-datavibe-opportunity-discovery/opportunities.json",
    );
    expect(workOrder.commitPolicy.enabled).toBe(false);
    expect(workOrder.pullRequestPolicy?.enabled).toBe(false);
    expect(workOrder.pullRequestPolicy).toMatchObject({
      base: "dev",
      switchBack: "dev",
      autoMerge: false,
      mergeMethod: "squash" as const,
    });
    expect(workOrder.assessment).toEqual({ command: "true" });
    expect(workOrder.eval).toBeUndefined();
    expect(prompt).toContain("Opportunity discovery task.");
    expect(prompt).toContain("git -C '/repo/datavibe' fetch origin dev");
    expect(prompt).toContain("git -C '/repo/datavibe' switch dev");
    expect(prompt).toContain("do not edit files, commit, push, create branches");
    expect(prompt).toContain("Produce at most 2 suggestion(s)");
    expect(prompt).toContain("Minimum confidence is medium");
    expect(prompt).toContain("Allowed categories: product-feature, developer-experience");
    expect(prompt).toContain("Every suggestion must cite concrete evidence");
    expect(prompt).toContain(
      "Use broad native exploration when useful, then synthesize each suggestion with evidence, uncertainty, confidence, and the recommended next step",
    );
    expect(prompt).toContain("Write the opportunity report JSON");
    expect(prompt).toContain("delegateRequirement");
    expect(prompt).toContain("must not create a branch, commit, PR, or code change");
  });

  it("renders a test-coverage prompt that rejects meaningless coverage padding", () => {
    const project = {
      ...firstProject(),
      testCoverage: {
        enabled: true,
        schedule: "20 14 * * *",
        branch: "loop/datavibe/test-coverage",
        targetCoverage: 80,
        maxRounds: 5,
        requireMeaningfulTests: true,
        allowIntegrationTests: true,
        allowSmokeTests: true,
        allowE2ETests: false,
        allowAiEvalTests: false,
        prompt: "Prioritize billing, auth, and queue workflows.",
      },
      commit: {
        enabled: true,
        perRound: false,
        branch: "loop/datavibe/architecture",
      },
      pullRequest: {
        enabled: true,
        base: "dev",
        switchBack: "dev",
        autoMerge: false,
        mergeMethod: "squash" as const,
      },
    };
    const workOrder = buildLoopWorkOrder({
      config,
      project,
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe-test-coverage",
      jobKind: "test-coverage",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder.task).toMatchObject({
      kind: "test-coverage",
      targetCoverage: 80,
      maxRounds: 5,
      requireMeaningfulTests: true,
      allowIntegrationTests: true,
      allowSmokeTests: true,
      allowE2ETests: false,
      allowAiEvalTests: false,
    });
    expect(workOrder.maxRounds).toBe(5);
    expect(workOrder.commitPolicy.branch).toBe(
      "loop/datavibe/test-coverage/1752643800000-datavibe-test-coverage",
    );
    expect(prompt).toContain("Test coverage improvement task.");
    expect(prompt).toContain("Target effective test coverage is at least 80%");
    expect(prompt).toContain("current test stack, coverage command/report");
    expect(prompt).toContain(
      "Use native exploration to compare coverage gaps and risk paths when useful, then choose the highest-value behavior tests rather than padding metrics",
    );
    expect(prompt).toContain("Add tests only when they assert real behavior");
    expect(prompt).toContain("Do not add import-only tests");
    expect(prompt).toContain("snapshot padding");
    expect(prompt).toContain("unit tests");
    expect(prompt).toContain("Integration tests are allowed");
    expect(prompt).toContain("Smoke tests are allowed");
    expect(prompt).toContain("Do not add E2E tests");
    expect(prompt).toContain("Do not add AI eval tests");
    expect(prompt).toContain("smallest necessary refactor");
    expect(prompt).toContain("If you discover a real bug");
    expect(prompt).toContain("no reliable unified coverage command");
    expect(prompt).toContain("compact --yes before each delegated test-coverage round");
    expect(prompt).toContain("Prioritize billing, auth, and queue workflows.");
  });

  it("builds automation governance review work orders with self-maintenance policy", () => {
    const workOrder = buildLoopWorkOrder({
      config,
      project: automationGovernanceReviewProject(),
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe-automation-governance-review",
      jobKind: "automation-governance-review",
    });

    expect(workOrder.task).toMatchObject({
      kind: "automation-governance-review",
      targetScore: 90,
      maxFindings: 4,
      allowRepairPr: true,
      requireAiEval: true,
    });
    expect(workOrder.governance).toMatchObject({
      scope: "bot-self-maintenance",
      repair: {
        allowPullRequest: true,
        autoMerge: false,
        minimumSeverity: "P1",
        maxPullRequests: 1,
      },
    });
    expect(workOrder.planning).toMatchObject({
      required: true,
      source: "task-family",
      requireOwnerConfirmation: false,
    });
    expect(workOrder.planning?.acceptanceCriteria).toContain(
      "The final governance report reaches the configured target score or records the concrete blocker.",
    );
    expect(workOrder.commitPolicy.branch).toBe(
      "loop/datavibe/automation-governance-review/1752643800000-datavibe-automation-governance-review",
    );
    expect(workOrder.pullRequestPolicy).toMatchObject({
      enabled: true,
      base: "dev",
      autoMerge: false,
    });
  });

  it("renders automation governance instructions with severity-gated repair PRs", () => {
    const workOrder = buildLoopWorkOrder({
      config,
      project: automationGovernanceReviewProject(),
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe-automation-governance-review",
      jobKind: "automation-governance-review",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(prompt).toContain("Automation governance review task.");
    expect(prompt).toContain("scope=bot-self-maintenance");
    expect(prompt).toContain("allowPullRequest=true");
    expect(prompt).toContain("autoMerge=false");
    expect(prompt).toContain("minimumSeverity=P1");
    expect(prompt).toContain("P0 or P1");
    expect(prompt).toContain(
      "You may review governance surfaces as separate perspectives inside the active worker, but do not create bot-managed evaluator or researcher roles",
    );
    expect(prompt).toContain("must not be auto-merged");
    expect(prompt).toContain("pullRequestDecisions[]");
    expect(prompt).toContain("Focus on Loop Supervisor and system gate logic.");
  });

  it("renders a security-maintenance prompt for verified security fixes", () => {
    const project = {
      ...firstProject(),
      securityMaintenance: {
        enabled: true,
        schedule: "10 16 * * *",
        branch: "loop/datavibe/security-maintenance",
        maxRounds: 3,
        allowDependencyUpdates: true,
        allowConfigHardening: true,
        allowStaticAnalysisFixes: true,
        prompt: "Prioritize reachable auth, webhook, and supply-chain findings.",
      },
      commit: {
        enabled: true,
        perRound: false,
        branch: "loop/datavibe/architecture",
      },
      pullRequest: {
        enabled: true,
        base: "dev",
        switchBack: "dev",
        autoMerge: false,
        mergeMethod: "squash" as const,
      },
    };
    const workOrder = buildLoopWorkOrder({
      config,
      project,
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe-security-maintenance",
      jobKind: "security-maintenance",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder.task).toMatchObject({
      kind: "security-maintenance",
      maxRounds: 3,
      allowDependencyUpdates: true,
      allowConfigHardening: true,
      allowStaticAnalysisFixes: true,
    });
    expect(workOrder.maxRounds).toBe(3);
    expect(workOrder.allowedActions).toContain("dependency-upgrade");
    expect(workOrder.blockedActions).not.toContain("dependency-upgrade");
    expect(workOrder.blockedActions).toContain("direct-model-api");
    expect(workOrder.commitPolicy.branch).toBe(
      "loop/datavibe/security-maintenance/1752643800000-datavibe-security-maintenance",
    );
    expect(prompt).toContain("Security maintenance task.");
    expect(prompt).toContain("not only dependency advisories");
    expect(prompt).toContain("GitHub security findings");
    expect(prompt).toContain(
      "Use native exploration to inspect independent security surfaces when useful, but repair only confirmed or plausibly reachable findings",
    );
    expect(prompt).toContain("secret or token exposure");
    expect(prompt).toContain("prove the issue is real or plausibly reachable");
    expect(prompt).toContain("Dependency updates are allowed only when");
    expect(prompt).toContain("PR content must clearly separate");
    expect(prompt).toContain("compact --yes before each delegated security-maintenance round");
    expect(prompt).toContain("Prioritize reachable auth, webhook, and supply-chain findings.");
    expect(prompt).not.toContain("Architecture target score");
  });

  it("renders a harness-auto prompt that orchestrates health subtasks", () => {
    const project = {
      ...firstProject(),
      harnessAuto: {
        enabled: true,
        schedule: "50 16 * * *",
        scheduleJitterMinutes: 13,
        branch: "loop/datavibe/harness-auto",
        maxRounds: 4,
        strategy: "risk-first" as const,
        cleanupPolicy: "aggressive" as const,
        tasks: [
          { kind: "bug-fix" as const, enabled: true, weight: 50 },
          { kind: "security-maintenance" as const, enabled: true, weight: 30 },
          { kind: "test-coverage" as const, enabled: true, weight: 15 },
          { kind: "architecture" as const, enabled: true, weight: 5 },
        ],
        stopWhen: { healthScoreAtLeast: 96, noConfirmedIssues: true },
        prompt: "Prioritize production reliability and security.",
      },
      bugFix: {
        enabled: true,
        schedule: "45 10 * * *",
        maxRounds: 2,
        maxBugsPerRound: 1,
        requireRegressionTest: true,
      },
      testCoverage: {
        enabled: true,
        schedule: "20 14 * * *",
        targetCoverage: 82,
        maxRounds: 3,
        requireMeaningfulTests: true,
        allowIntegrationTests: true,
        allowSmokeTests: true,
        allowE2ETests: false,
        allowAiEvalTests: false,
      },
      securityMaintenance: {
        enabled: true,
        schedule: "10 16 * * *",
        maxRounds: 2,
        allowDependencyUpdates: true,
        allowConfigHardening: true,
        allowStaticAnalysisFixes: true,
      },
      commit: {
        enabled: true,
        perRound: false,
        branch: "loop/datavibe/architecture",
      },
      pullRequest: {
        enabled: true,
        base: "dev",
        switchBack: "dev",
        autoMerge: false,
        mergeMethod: "squash" as const,
      },
    };
    const workOrder = buildLoopWorkOrder({
      config,
      project,
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe-harness-auto",
      jobKind: "harness-auto",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder.task).toMatchObject({
      kind: "harness-auto",
      maxRounds: 4,
      strategy: "risk-first",
      stopWhen: { healthScoreAtLeast: 96, noConfirmedIssues: true },
      cleanupPolicy: "aggressive",
    });
    expect(workOrder.cleanupPolicy).toBe("aggressive");
    const harnessTask = workOrder.task;
    expect(harnessTask?.kind).toBe("harness-auto");
    if (harnessTask?.kind !== "harness-auto") throw new Error("expected harness-auto task");
    expect(harnessTask.tasks.map((task) => task.cleanupPolicy)).toEqual([
      "aggressive",
      "aggressive",
      "aggressive",
      "aggressive",
    ]);
    expect(workOrder.maxRounds).toBe(4);
    expect(workOrder.targetScore).toBe(96);
    expect(workOrder.allowedActions).toContain("dependency-upgrade");
    expect(workOrder.commitPolicy.branch).toBe(
      "loop/datavibe/harness-auto/1752643800000-datavibe-harness-auto",
    );
    expect(prompt).toContain("Harness-auto health orchestration task.");
    expect(prompt).toContain("Strategy is risk-first");
    expect(prompt).toContain("Enabled subtasks: bug-fix(weight=50)");
    expect(prompt).toContain("security-maintenance(weight=30)");
    expect(prompt).toContain("test-coverage(weight=15)");
    expect(prompt).toContain("architecture(weight=5)");
    expect(prompt).toContain("Do not run all subtasks mechanically");
    expect(prompt).toContain(
      "Use assessment-first worker reasoning: native subagents or parallel exploration may inform selection, but tmux-claude-bot must still produce one bounded WorkOrder result",
    );
    expect(prompt).toContain(
      "Do not start multiple bot-managed mutation workers for child subtasks",
    );
    expect(prompt).toContain("Cleanup policy is aggressive");
    expect(prompt).toContain("one run id and one PR branch/PR per repository");
    expect(prompt).toContain('send <project> "<long task>" --no-wait');
    expect(prompt).toContain('send <project> "<task>" --no-wait');
    expect(prompt).toContain("do not treat the absence of an immediate reply as a failed send");
    expect(prompt).toContain("Harness subtask policy: bug-fix.");
    expect(prompt).toContain("Bug finding and repair task.");
    expect(prompt).toContain("Harness subtask policy: security-maintenance.");
    expect(prompt).toContain("Security maintenance task.");
    expect(prompt).toContain("Harness subtask policy: test-coverage.");
    expect(prompt).toContain("Test coverage improvement task.");
    expect(prompt).toContain("Harness subtask policy: architecture.");
    expect(prompt).toContain("Architecture target score is 90");
    expect(prompt).toContain("compact --yes before each delegated harness-auto round");
    expect(prompt).toContain("Prioritize production reliability and security.");
  });

  it("renders a pull request review prompt with two-pass merge guidance", () => {
    const project = {
      ...firstProject(),
      pullRequest: {
        enabled: true,
        base: "dev",
        switchBack: "dev",
        autoMerge: true,
        mergeMethod: "squash" as const,
        githubAccount: "example-maintainer",
      },
      pullRequestReview: {
        enabled: true,
        schedule: "30 9 * * *",
        lookbackHours: 36,
        consecutivePasses: 2,
        autoMerge: true,
        mergeMethod: "squash" as const,
        prompt: "Review yesterday's loop PRs. Focus on introduced bugs, not nitpicks.",
      },
    };
    const workOrder = buildLoopWorkOrder({
      config,
      project,
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe-pr-review",
      jobKind: "pull-request-review",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder.task).toMatchObject({ kind: "pull-request-review" });
    expect(prompt).toContain("Pull request review and merge task.");
    expect(prompt).toContain("Run two independent review passes");
    expect(prompt).toContain(
      "The review passes may use the worker agent's native review capabilities, but merge decisions remain serialized and gated by PR, CI, mergeability, and system evidence",
    );
    expect(prompt).toContain("Do not nitpick");
    expect(prompt).toContain("mergeability");
    expect(prompt).toContain("CI/status checks");
    expect(prompt).toContain("gh auth token --user 'example-maintainer'");
    expect(prompt).toContain("git -C '/repo/datavibe' switch dev");
    expect(prompt).toContain("git -C '/repo/datavibe' pull --rebase origin dev");
  });

  it.each([
    { reviewer: "native", commitEnabled: false },
    { reviewer: "native", commitEnabled: true },
    { reviewer: "ralphworks", commitEnabled: false },
    { reviewer: "ralphworks", commitEnabled: true },
  ] as const)(
    "limits $reviewer project-review repair to the existing PR head (commit enabled: $commitEnabled)",
    ({ reviewer, commitEnabled }) => {
      const project = structuredClone(firstProject());
      project.pullRequestReview.enabled = true;
      project.pullRequestReview.autoMerge = true;
      project.pullRequestReview.reviewer = { kind: reviewer };
      project.commit = commitEnabled
        ? { enabled: true, perRound: true, branch: "loop/datavibe/architecture" }
        : { enabled: false, perRound: false };
      project.pullRequest = {
        ...project.pullRequest,
        enabled: true,
        base: "dev",
        switchBack: "dev",
      };
      const workOrder = buildLoopWorkOrder({
        config,
        project,
        scheduledAt: 1752643800000,
        runId: "project-review-repair",
        jobKind: "pull-request-review",
      });

      const prompt = buildLoopSupervisorPrompt(workOrder);

      expect(workOrder.commitPolicy.enabled).toBe(commitEnabled);
      expect(prompt.includes("must not create a new PR branch or commit code changes")).toBe(false);
      expect(prompt).toContain(
        "must not create a new implementation branch or PR, regardless of commitPolicy",
      );
      expect(prompt).toContain(
        "native supervisor may commit and push bounded repair only on an eligible PR's existing same-repository head branch under the review policy",
      );
      expect(prompt).toContain(
        "sync the configured base, resolve the conflict when it is safe and bounded",
      );
      expect(prompt).toContain("push, and repeat the review/check gates");
      expect(prompt).toContain("CI/status checks are successful");
      expect(prompt).not.toContain("Use the WorkOrder commitPolicy.branch exactly");
      if (reviewer === "ralphworks") {
        expect(prompt).toContain("delegates each immutable PR review pass to RalphWorks");
        expect(prompt).toContain("native supervisor still owns candidate discovery, repair");
        expect(prompt).toContain("consecutive clean external passes on that exact revision");
        expect(prompt).toContain("discard previous clean-pass counts");
        expect(prompt).toContain("native repair never substitutes for a required external pass");
        expect(prompt).toContain("never bypass required checks or branch policy");
      } else {
        expect(prompt).toContain("Run two independent review passes");
        expect(prompt).toContain("gated by PR, CI, mergeability, and system evidence");
      }
    },
  );

  it.each([
    { enabled: false, maxAttempts: 1 },
    { enabled: true, maxAttempts: 0 },
  ])("preserves repository-review commit bans for repair=$enabled/$maxAttempts", (repair) => {
    const workOrder = buildRepositoryPullRequestReviewWorkOrder({
      config,
      repository: {
        id: "review",
        name: "Review",
        path: "/repo/review",
        repo: "example/review",
        agent: "codex",
        enabled: true,
        schedule: "0 2 * * *",
        switchBack: "main",
        lookbackHours: 72,
        consecutivePasses: 2,
        autoMerge: false,
        mergeMethod: "squash",
        repair,
        runner: { kind: "agent-supervised", requireConfirmation: false },
      },
      scheduledAt: 1752643800000,
      runId: "repository-review-read-only",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(prompt).toContain("must not create a new PR branch or commit code changes");
    expect(prompt).not.toContain("bounded repair may commit only on an eligible PR");
    expect(prompt).not.toContain("native supervisor may commit and push bounded repair");
  });

  it("renders security-maintenance GitHub checks with the configured project account", () => {
    const project = {
      ...firstProject(),
      securityMaintenance: {
        enabled: true,
        schedule: "10 16 * * *",
        maxRounds: 2,
        allowDependencyUpdates: true,
        allowConfigHardening: true,
        allowStaticAnalysisFixes: true,
      },
      pullRequest: {
        enabled: false,
        base: "dev",
        switchBack: "dev",
        autoMerge: false,
        mergeMethod: "squash" as const,
        githubAccount: "example-maintainer",
      },
    };
    const workOrder = buildLoopWorkOrder({
      config,
      project,
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe-security",
      jobKind: "security-maintenance",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder.pullRequestPolicy).toMatchObject({ githubAccount: "example-maintainer" });
    expect(prompt).toContain("Security maintenance task.");
    expect(prompt).toContain("gh auth token --user 'example-maintainer'");
    expect(prompt).toContain("For every GitHub CLI command");
    expect(prompt).toContain("gh api");
    expect(prompt).toContain("do not rely on the global gh active account");
  });

  it("renders a repository-wide pull request review prompt for all open PRs", () => {
    const reviewConfig = parseLoopConfigYaml(`
projects:
  - id: placeholder
    name: Placeholder
    path: /repo/placeholder
    agent: codex
    goal: Keep placeholder architecture healthy.
    maxRounds: 1
    targetScore: 90
    assessment:
      command: pnpm assess
prReview:
  repositories:
    - id: tmux-claude-bot
      name: tmux-claude-bot
      path: /repo/tmux-claude-bot
      repo: OctopusGarage/tmux-claude-bot
      agent: codex
      schedule: "0 2 * * *"
      switchBack: dev
      githubAccount: example-owner
      lookbackHours: 72
      consecutivePasses: 2
      autoMerge: true
      mergeMethod: rebase
      repair:
        enabled: true
        maxAttempts: 1
        prompt: Only repair small deterministic check failures.
      prompt: Review all open PRs. Focus on introduced bugs, CI, and mergeability.
`);
    const repository = reviewConfig.prReview.repositories[0];
    if (repository === undefined) throw new Error("expected repository review config");

    const workOrder = buildRepositoryPullRequestReviewWorkOrder({
      config: reviewConfig,
      repository,
      scheduledAt: 1752643800000,
      runId: "1752643800000-tmux-claude-bot-repo-pr-review",
      projectSessionPrefix: "tmux_proj_",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder.task).toMatchObject({
      kind: "repository-pull-request-review",
      repo: "OctopusGarage/tmux-claude-bot",
      repair: {
        enabled: true,
        maxAttempts: 1,
        prompt: "Only repair small deterministic check failures.",
      },
      mergeMethod: "rebase",
    });
    expect(workOrder.task).not.toHaveProperty("base");
    expect(workOrder.pullRequestPolicy).toMatchObject({ base: "dev", switchBack: "dev" });
    expect(workOrder.notificationSession).toBe("tmux_proj_-repo-tmux-claude-bot");
    expect(workOrder.workerSession).toBe(
      "tmux_proj_loop-worker-tmux-claude-bot-1752643800000-tmux-claude-bot-repo-pr-review",
    );
    expect(prompt).toContain("Repository pull request review and merge task.");
    expect(prompt).toContain("Review every open pull request in OctopusGarage/tmux-claude-bot");
    expect(prompt).toContain("all base branches");
    expect(prompt).toContain(
      "gh pr list --repo OctopusGarage/tmux-claude-bot --state open --limit 100",
    );
    expect(prompt).not.toContain("--base dev --limit 100");
    expect(prompt).toContain("open PR count and each in-scope PR number/base/head/decision");
    expect(prompt).toContain("approved");
    expect(prompt).toContain("reviewedHeadSha");
    expect(prompt).toContain(
      'Final status must be "completed" only when every pullRequestDecisions entry is merged',
    );
    expect(prompt).toContain("inspect every open PR before finalizing");
    expect(prompt).toContain("Run two independent review passes");
    expect(prompt).toContain(
      "The review passes may use the worker agent's native review capabilities, but merge decisions remain serialized and gated by PR, CI, mergeability, and system evidence",
    );
    expect(prompt).toContain("merge the PR with GitHub CLI using --rebase");
    expect(prompt).toContain("required reviews are missing");
    expect(prompt).toContain("boundary code");
    expect(prompt).toContain("organization-policy");
    expect(prompt).toContain("action_required");
    expect(prompt).toContain("system-repairable");
    expect(prompt).toContain("state=MERGED");
    expect(prompt).toContain("stop waiting on mergeability");
    expect(prompt).toContain("Draft is a review state, not an exclusion");
    expect(prompt).toContain("gh pr ready");
    expect(prompt).toContain("gh pr close");
    expect(prompt).toContain("same-repository conflicting PR");
    expect(prompt).toContain("resolve the conflict");
    expect(prompt).toContain("Do not silently skip it");
    expect(prompt).toContain("PR's original head branch");
    expect(prompt).toContain("same-repository branches");
    expect(prompt).toContain("Do not modify external fork PRs");
    expect(prompt).toContain("same-repository PR branch is behind the base branch");
    expect(prompt).toContain("gh pr update-branch");
    expect(prompt).toContain(
      "bounded repair may commit only on an eligible PR's existing same-repository head branch",
    );
    expect(prompt).toContain("push to the PR head branch");
    expect(prompt).toContain("review passes are repeated on the updated PR");
    expect(prompt).toContain("Only repair small deterministic check failures.");
    expect(prompt).toContain("gh auth token --user 'example-owner'");
    expect(prompt).toContain("git -C '/repo/tmux-claude-bot' switch dev");
    expect(prompt).toContain("do not call tcb open for the synthetic *-all-prs id");
    expect(prompt).toContain(
      "open-worker 'tmux_proj_loop-worker-tmux-claude-bot-1752643800000-tmux-claude-bot-repo-pr-review' '/repo/tmux-claude-bot' --agent codex",
    );
    expect(prompt).not.toContain("open tmux-claude-bot --agent codex");
    expect(prompt).not.toContain("open tmux-claude-bot-all-prs --agent codex");
    expect(prompt).not.toContain("loop-created PRs");
    expect(prompt).not.toContain("must not create a new PR branch or commit code changes");
  });

  it("keeps the mandatory draft and conflict policy after a legacy repair override", () => {
    const reviewConfig = parseLoopConfigYaml(`
projects:
  - id: placeholder
    name: Placeholder
    path: /repo/placeholder
    agent: codex
    goal: Keep placeholder architecture healthy.
    maxRounds: 1
    targetScore: 90
    assessment:
      command: pnpm assess
prReview:
  repositories:
    - id: legacy-review
      name: Legacy review
      path: /repo/legacy-review
      repo: example/legacy-review
      agent: codex
      schedule: "0 2 * * *"
      switchBack: main
      githubAccount: example-owner
      lookbackHours: 72
      consecutivePasses: 2
      autoMerge: true
      mergeMethod: squash
      repair:
        enabled: true
        maxAttempts: 1
        prompt: Do not repair fork PRs, drafts, conflicts, broad refactors, or changes needing product/security design judgment.
`);
    const repository = reviewConfig.prReview.repositories[0];
    if (repository === undefined) throw new Error("expected repository review config");

    const workOrder = buildRepositoryPullRequestReviewWorkOrder({
      config: reviewConfig,
      repository,
      scheduledAt: 1752643800000,
      runId: "1752643800000-legacy-review-repo-pr-review",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(prompt).toContain(
      "Mandatory policy: Draft status and same-repository merge conflicts are active review states, not automatic human blockers",
    );
    expect(prompt).toContain(
      "repair bounded conflicts and run `gh pr ready <number>` when appropriate",
    );
  });

  it("preserves workspace repository policies in active recovery requirements", () => {
    const workspaceConfig = parseLoopConfigYaml(`
projects: []
workspaces:
  - id: suite
    name: Suite
    root: /repo/suite
    architecture:
      goal: Improve suite architecture.
    agent: codex
    worktreeIsolation: isolated
    allowedActions: [tests, docs]
    blockedActions: [direct-model-api, broad-rewrite]
    repositories:
      - id: api
        name: API
        path: /repo/suite/api
        role: backend
        agent: claude
        pullRequest:
          enabled: true
          base: release
          switchBack: release
          githubAccount: fixture-maintainer
      - id: web
        name: Web
        path: /repo/suite/web
        role: frontend
        pullRequest:
          enabled: true
          base: dev
          switchBack: dev
`);
    const workspace = workspaceConfig.workspaces[0];
    if (!workspace) throw new Error("missing workspace fixture");
    const order = buildActiveDelegatedTaskWorkOrder({
      session: "tmux_proj_suite",
      projectId: "suite",
      projectName: "Suite",
      projectPath: "/repo/suite",
      agent: "codex",
      requirement: "Recover the failed workspace task",
      scheduledAt: 100,
      runId: "100-suite-recovery",
      projectSessionPrefix: "tmux_proj_",
      workspacePolicy: { config: workspaceConfig, workspace },
    });
    expect(order.workspace?.repositories).toMatchObject([
      {
        id: "api",
        agent: "claude",
        pullRequest: { enabled: true, base: "release", githubAccount: "fixture-maintainer" },
      },
      { id: "web", agent: "codex", pullRequest: { enabled: true, base: "dev" } },
    ]);
    expect(order).toMatchObject({
      task: { kind: "active-delegated-task", requirement: "Recover the failed workspace task" },
      allowedActions: ["tests", "docs"],
      blockedActions: ["direct-model-api", "broad-rewrite"],
      executionIsolation: { worktreeIsolation: "isolated" },
    });
    const prompt = buildLoopSupervisorPrompt(order);
    expect(prompt).toContain("Workspace coordination root: /repo/suite");
    expect(prompt).toContain("fixture-maintainer");
    expect(prompt).toContain("Recover the failed workspace task");
  });

  it("renders a workspace architecture prompt for coordinated multi-repository work", () => {
    const workspaceConfig = parseLoopConfigYaml(`
projects:
  - id: placeholder
    name: Placeholder
    path: /repo/placeholder
    agent: codex
    goal: Keep placeholder architecture healthy.
    maxRounds: 1
    targetScore: 90
    assessment:
      command: pnpm assess
workspaces:
  - id: geo
    name: Geo Workspace
    root: /repo/realestate
    agent: codex
    repositories:
      - id: geo-backend
        name: Geo Backend
        path: /repo/realestate/geo-backend
        role: backend
        pullRequest:
          enabled: true
          base: main
          switchBack: main
          githubAccount: example-maintainer
      - id: geo-frontend
        name: Geo Frontend
        path: /repo/realestate/geo-frontend
        role: frontend
        pullRequest:
          enabled: true
          base: main
          switchBack: main
    architecture:
      enabled: true
      schedule: "10 11 * * *"
      goal: Improve frontend/backend architecture together.
      maxRounds: 3
      targetScore: 95
      prompt: Focus on API contracts and shared data semantics.
`);
    const workspace = workspaceConfig.workspaces[0];
    if (workspace === undefined) throw new Error("expected workspace config");

    const workOrder = buildWorkspaceArchitectureWorkOrder({
      config: workspaceConfig,
      workspace,
      scheduledAt: 1752643800000,
      runId: "1752643800000-geo-workspace",
      projectSessionPrefix: "tmux_proj_",
    });
    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder).toMatchObject({
      task: { kind: "workspace-architecture" },
      projectId: "geo",
      projectPath: "/repo/realestate",
      executionIsolation: {
        mode: "supervised-worker",
        expectedWorktree: "/repo/realestate",
        contextReset: "compact",
      },
      maxRounds: 3,
      targetScore: 95,
      workspace: {
        repositories: [
          {
            id: "geo-backend",
            workerSession: "tmux_proj_loop-worker-geo-backend-1752643800000-geo-workspace",
            role: "backend",
            path: "/repo/realestate/geo-backend",
            agent: "codex",
          },
          {
            id: "geo-frontend",
            workerSession: "tmux_proj_loop-worker-geo-frontend-1752643800000-geo-workspace",
            role: "frontend",
            path: "/repo/realestate/geo-frontend",
            agent: "codex",
          },
        ],
      },
    });
    expect(prompt).toContain("Workspace architecture task.");
    expect(prompt).toContain("Workspace coordination root: /repo/realestate");
    expect(prompt).toContain(
      "repository work must happen in the repository-specific expected worktrees",
    );
    expect(prompt).toContain(
      "For workspace repository geo-backend, expected worktree is /repo/realestate/geo-backend",
    );
    expect(prompt).toContain(
      "For workspace repository geo-frontend, expected worktree is /repo/realestate/geo-frontend",
    );
    expect(prompt).toContain("Treat Geo Workspace as one bounded workspace with 2 repositories.");
    expect(prompt).toContain(
      "Workspace root /repo/realestate is a coordination directory and may contain multiple independent git repositories.",
    );
    expect(prompt).toContain("do not require the workspace root itself to be a git repository");
    expect(prompt).toContain(
      "verify the affected repository's git toplevel equals that repository path",
    );
    expect(prompt).toContain("cross-repository evaluation reaches or exceeds it");
    expect(prompt).toContain(
      "Use native exploration to compare repository roles and contracts when useful, then synthesize one workspace-level decision with evidence and uncertainty",
    );
    expect(prompt).toContain("contracts between repositories");
    expect(prompt).toContain("API routes, schemas, generated clients, shared DTOs");
    expect(prompt).toContain("Do not force every repository to change.");
    expect(prompt).toContain("update all affected repositories in the same round");
    expect(prompt).toContain("Each repository keeps its own git branch and pull request.");
    expect(prompt).toContain("Use one shared run id");
    expect(prompt).toContain(
      "workspace task uses the repository-scoped branch and PR policy listed above",
    );
    expect(prompt).not.toContain("do not create a PR branch");
    expect(prompt).toContain(
      "For geo-backend, use branch loop/geo-backend/architecture/1752643800000-geo-workspace",
    );
    expect(prompt).toContain("open the PR against main");
    expect(prompt).toContain("gh auth token --user 'example-maintainer'");
    expect(prompt).toContain("do not rely on the global gh active account");
    expect(prompt).toContain(
      "For geo-frontend, use branch loop/geo-frontend/architecture/1752643800000-geo-workspace",
    );
    expect(prompt).toContain("use the repository's normal GitHub CLI identity");
    expect(prompt).toContain("geo-backend: git -C '/repo/realestate/geo-backend' status --short");
    expect(prompt).toContain("geo-frontend: git -C '/repo/realestate/geo-frontend' status --short");
    expect(prompt).not.toContain("cd '/repo/realestate/geo-backend' && git status");
    expect(prompt).not.toContain("cd '/repo/realestate/geo-frontend' && git status");
    expect(prompt).toContain(
      "open-worker 'tmux_proj_loop-worker-geo-backend-1752643800000-geo-workspace' '/repo/realestate/geo-backend' --agent codex",
    );
    expect(prompt).toContain(
      "open-worker 'tmux_proj_loop-worker-geo-frontend-1752643800000-geo-workspace' '/repo/realestate/geo-frontend' --agent codex",
    );
    expect(prompt).toContain("Focus on API contracts and shared data semantics.");
  });

  it("renders a workspace bug-fix prompt for coordinated multi-repository repair", () => {
    const workspaceConfig = parseLoopConfigYaml(`
projects:
  - id: placeholder
    name: Placeholder
    path: /repo/placeholder
    agent: codex
    goal: Keep placeholder architecture healthy.
    maxRounds: 1
    targetScore: 90
    assessment:
      command: pnpm assess
workspaces:
  - id: geo
    name: Geo Workspace
    root: /repo/realestate
    agent: codex
    repositories:
      - id: geo-backend
        name: Geo Backend
        path: /repo/realestate/geo-backend
        role: backend
        pullRequest:
          enabled: true
          base: main
          switchBack: main
      - id: geo-frontend
        name: Geo Frontend
        path: /repo/realestate/geo-frontend
        role: frontend
        pullRequest:
          enabled: true
          base: main
          switchBack: main
    architecture:
      enabled: false
      goal: Improve frontend/backend architecture together.
    bugFix:
      enabled: true
      schedule: "20 11 * * *"
      maxRounds: 5
      maxBugsPerRound: 1
      prompt: Focus on backend/frontend contract bugs.
`);
    const workspace = workspaceConfig.workspaces[0];
    if (workspace === undefined) throw new Error("expected workspace config");

    const workOrder = buildLoopWorkspaceWorkOrder({
      config: workspaceConfig,
      workspace,
      scheduledAt: 1752643800000,
      runId: "1752643800000-geo-workspace-bug-fix",
      jobKind: "bug-fix",
      projectSessionPrefix: "tmux_proj_",
    });
    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder).toMatchObject({
      task: { kind: "bug-fix", maxRounds: 5, maxBugsPerRound: 1 },
      projectId: "geo",
      projectPath: "/repo/realestate",
      maxRounds: 5,
      targetScore: 100,
    });
    expect(prompt).toContain("Workspace multi-repository task.");
    expect(prompt).toContain("Bug finding and repair task.");
    expect(prompt).toContain("Do not force every repository to change.");
    expect(prompt).toContain("contracts between repositories");
    expect(prompt).toContain(
      "For geo-backend, use branch loop/geo-backend/bug-fix/1752643800000-geo-workspace-bug-fix",
    );
    expect(prompt).toContain(
      "For geo-frontend, use branch loop/geo-frontend/bug-fix/1752643800000-geo-workspace-bug-fix",
    );
    expect(prompt).toContain(
      "open-worker 'tmux_proj_loop-worker-geo-backend-1752643800000-geo-workspace-bug-fix' '/repo/realestate/geo-backend' --agent codex",
    );
    expect(prompt).toContain(
      "open-worker 'tmux_proj_loop-worker-geo-frontend-1752643800000-geo-workspace-bug-fix' '/repo/realestate/geo-frontend' --agent codex",
    );
    expect(prompt).toContain(
      "control <worker-session> compact --yes before each delegated bug-fix round.",
    );
    expect(prompt).toContain("Focus on backend/frontend contract bugs.");
    expect(prompt).not.toContain("Architecture target score");
  });

  it("renders a workspace harness-auto prompt for coordinated health improvement", () => {
    const workspaceConfig = parseLoopConfigYaml(`
projects:
  - id: placeholder
    name: Placeholder
    path: /repo/placeholder
    agent: codex
    goal: Keep placeholder architecture healthy.
    maxRounds: 1
    targetScore: 90
    assessment:
      command: pnpm assess
workspaces:
  - id: geo
    name: Geo Workspace
    root: /repo/realestate
    agent: codex
    repositories:
      - id: geo-backend
        name: Geo Backend
        path: /repo/realestate/geo-backend
        role: backend
        pullRequest:
          enabled: true
          base: main
          switchBack: main
      - id: geo-frontend
        name: Geo Frontend
        path: /repo/realestate/geo-frontend
        role: frontend
        pullRequest:
          enabled: true
          base: main
          switchBack: main
    architecture:
      enabled: false
      goal: Improve frontend/backend architecture together.
      targetScore: 95
    harnessAuto:
      enabled: true
      schedule: "50 16 * * *"
      maxRounds: 4
      strategy: health-first
      stopWhen:
        healthScoreAtLeast: 96
        noConfirmedIssues: true
      prompt: Prioritize cross-repository health.
`);
    const workspace = workspaceConfig.workspaces[0];
    if (workspace === undefined) throw new Error("expected workspace config");

    const workOrder = buildLoopWorkspaceWorkOrder({
      config: workspaceConfig,
      workspace,
      scheduledAt: 1752643800000,
      runId: "1752643800000-geo-workspace-harness-auto",
      jobKind: "harness-auto",
    });
    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder.task).toMatchObject({
      kind: "harness-auto",
      maxRounds: 4,
      stopWhen: { healthScoreAtLeast: 96, noConfirmedIssues: true },
    });
    expect(workOrder.projectPath).toBe("/repo/realestate");
    expect(workOrder.targetScore).toBe(96);
    expect(prompt).toContain("Workspace multi-repository task.");
    expect(prompt).toContain("Harness-auto health orchestration task.");
    expect(prompt).toContain(
      "For geo-backend, use branch loop/geo-backend/harness-auto/1752643800000-geo-workspace-harness-auto",
    );
    expect(prompt).toContain(
      "For geo-frontend, use branch loop/geo-frontend/harness-auto/1752643800000-geo-workspace-harness-auto",
    );
    expect(prompt).toContain("one run id and one PR branch/PR per repository");
    expect(prompt).toContain("Harness subtask policy: architecture.");
    expect(prompt).toContain("cross-repository evaluation reaches or exceeds it");
    expect(prompt).toContain("compact --yes before each delegated harness-auto round");
    expect(prompt).toContain("Prioritize cross-repository health.");
  });

  it("renders a workspace pull-request-review prompt for coordinated PR review", () => {
    const workspaceConfig = parseLoopConfigYaml(`
projects:
  - id: placeholder
    name: Placeholder
    path: /repo/placeholder
    agent: codex
    goal: Keep placeholder architecture healthy.
    maxRounds: 1
    targetScore: 90
    assessment:
      command: pnpm assess
workspaces:
  - id: geo
    name: Geo Workspace
    root: /repo/realestate
    agent: codex
    repositories:
      - id: geo-backend
        name: Geo Backend
        path: /repo/realestate/geo-backend
        role: backend
        pullRequest:
          enabled: true
          base: main
          switchBack: main
          autoMerge: true
      - id: geo-frontend
        name: Geo Frontend
        path: /repo/realestate/geo-frontend
        role: frontend
        pullRequest:
          enabled: true
          base: dev
          switchBack: dev
          autoMerge: false
    architecture:
      enabled: false
      goal: Improve frontend/backend architecture together.
    pullRequestReview:
      enabled: true
      schedule: "5 17 * * *"
      lookbackHours: 48
      consecutivePasses: 2
      autoMerge: true
`);
    const workspace = workspaceConfig.workspaces[0];
    if (workspace === undefined) throw new Error("expected workspace config");

    const workOrder = buildLoopWorkspaceWorkOrder({
      config: workspaceConfig,
      workspace,
      scheduledAt: 1752643800000,
      runId: "1752643800000-geo-workspace-pr-review",
      jobKind: "pull-request-review",
    });
    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder.task).toMatchObject({
      kind: "pull-request-review",
      lookbackHours: 48,
      autoMerge: true,
      mergeMethod: "squash" as const,
    });
    expect(workOrder.maxRounds).toBe(1);
    expect(prompt).toContain("Workspace pull request review and merge task.");
    expect(prompt).toContain("geo-backend(main->main, autoMerge=true)");
    expect(prompt).toContain("geo-frontend(dev->dev, autoMerge=false)");
    expect(prompt).toContain("loop-created PRs");
    expect(prompt).toContain("merge the PR according to that repository's pullRequest policy");
    expect(prompt).not.toContain("Review open loop-created PRs for this repository");
  });

  it("keeps repository PR review base separate from the local switch-back branch", () => {
    const reviewConfig = parseLoopConfigYaml(`
projects:
  - id: placeholder
    name: Placeholder
    path: /repo/placeholder
    agent: codex
    goal: Keep placeholder architecture healthy.
    maxRounds: 1
    targetScore: 90
    assessment:
      command: pnpm assess
prReview:
  repositories:
    - id: release-prs
      name: Release PRs
      path: /repo/app
      repo: OctopusGarage/app
      agent: codex
      schedule: "0 2 * * *"
      base: main
      switchBack: dev
      autoMerge: true
`);
    const repository = reviewConfig.prReview.repositories[0];
    if (repository === undefined) throw new Error("expected repository review config");

    const workOrder = buildRepositoryPullRequestReviewWorkOrder({
      config: reviewConfig,
      repository,
      scheduledAt: 1752643800000,
      runId: "1752643800000-release-prs-repo-pr-review",
    });
    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(workOrder.task).toMatchObject({
      kind: "repository-pull-request-review",
      base: "main",
    });
    expect(workOrder.pullRequestPolicy).toMatchObject({ base: "main", switchBack: "dev" });
    expect(prompt).toContain(
      "Review every open pull request in OctopusGarage/app for base branch main",
    );
    expect(prompt).toContain("gh pr list --repo OctopusGarage/app --state open --base main");
    expect(prompt).toContain("git -C '/repo/app' switch dev");
    expect(prompt).toContain("git -C '/repo/app' pull --rebase origin dev");
  });

  it("syncs an isolated repository review without checking out the source worktree branch", () => {
    const reviewConfig = parseLoopConfigYaml(`
projects:
  - id: placeholder
    name: Placeholder
    path: /repo/app
    agent: codex
    goal: Keep the placeholder valid.
    maxRounds: 1
    targetScore: 90
    assessment:
      command: "true"
    execution:
      agent: true
    allowedActions: [tests]
prReview:
  repositories:
    - id: release-prs
      name: Release PRs
      path: /repo/app
      repo: OctopusGarage/app
      agent: codex
      schedule: "0 2 * * *"
      switchBack: dev
`);
    const repository = reviewConfig.prReview.repositories[0];
    if (repository === undefined) throw new Error("expected repository review config");
    const built = buildRepositoryPullRequestReviewWorkOrder({
      config: reviewConfig,
      repository,
      scheduledAt: 1752643800000,
      runId: "1752643800000-release-prs-repo-pr-review",
    });
    const isolation = built.executionIsolation;
    if (isolation === undefined) throw new Error("expected repository review execution isolation");
    const prompt = buildLoopSupervisorPrompt({
      ...built,
      projectPath: "/state/loop-worktrees/release-prs/run",
      executionIsolation: {
        ...isolation,
        expectedWorktree: "/state/loop-worktrees/release-prs/run",
        sourceWorktree: "/repo/app",
        worktreeIsolation: "isolated",
        preparedBy: "system-git-worktree",
      },
    });

    expect(prompt).toContain(
      "git -C '/state/loop-worktrees/release-prs/run' switch --detach origin/dev",
    );
    expect(prompt).not.toContain("git -C '/state/loop-worktrees/release-prs/run' switch dev");
    expect(prompt).not.toContain(
      "git -C '/state/loop-worktrees/release-prs/run' pull --rebase origin dev",
    );
  });

  it("syncs the configured switchBack branch when a PR policy defines one", () => {
    const project = {
      ...firstProject(),
      pullRequest: {
        enabled: true,
        base: "dev",
        switchBack: "release",
        autoMerge: true,
        mergeMethod: "squash" as const,
        githubAccount: "example-owner",
      },
    };
    const workOrder = buildLoopWorkOrder({
      config,
      project,
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);

    expect(prompt).toContain("git -C '/repo/datavibe' fetch origin release");
    expect(prompt).toContain("git -C '/repo/datavibe' switch release");
    expect(prompt).toContain("git -C '/repo/datavibe' pull --rebase origin release");
    expect(prompt).toContain("gh auth token --user 'example-owner'");
    expect(prompt).toContain("do not rely on the global gh active account");
  });

  it("parses the final marker and JSON summary", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        '{"status":"completed","projectId":"datavibe","actionsTaken":["verified"],"delegatedTasks":[],"finalVerification":"passed","reviewGate":{"preMutationReview":["confirmed bounded issue"],"postMutationReview":["diff reviewed"],"aiReview":"passed","deterministicGates":["pnpm test"],"decision":"pass","notes":[]},"commits":[],"followUps":[]}',
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.status).toBe("completed");
      expect(result.summary.finalVerification).toBe("passed");
      expect(result.summary.reviewGate).toMatchObject({
        aiReview: "passed",
        decision: "pass",
        deterministicGates: ["pnpm test"],
      });
    }
  });

  it("instructs supervisors to report stale runtime adoption structurally", () => {
    const workOrder = buildLoopWorkOrder({
      config,
      project: firstProject(),
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe",
    });

    const prompt = buildLoopSupervisorPrompt(workOrder);
    expect(prompt).toContain('repairFinding with code "stale-runtime-source-adoption"');
    expect(prompt).toContain(
      "Do not block solely for the expected pre-gate source gap when this WorkOrder's validated bot-owned PR is already merged",
    );
    expect(prompt).toContain(
      "report completed so the deterministic system gate can validate and fast-forward the configured clean source switch-back branch before independent assessment",
    );
  });

  it("parses structured deterministic gate evidence in reviewGate", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        JSON.stringify({
          status: "completed",
          projectId: "datavibe",
          actionsTaken: ["verified"],
          delegatedTasks: [],
          finalVerification: "passed",
          reviewGate: {
            preMutationReview: [],
            postMutationReview: ["no diff"],
            aiReview: "not-applicable",
            deterministicGates: [
              {
                name: "git status",
                command: "git status --short",
                result: "passed",
                evidence: "clean",
                ignoredExtra: "not part of the persisted contract",
              },
            ],
            decision: "pass",
            notes: ["read-only task"],
          },
          commits: [],
          followUps: [],
        }),
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.reviewGate?.deterministicGates).toEqual([
        {
          name: "git status",
          command: "git status --short",
          result: "passed",
          evidence: "clean",
        },
      ]);
    }
  });

  it("preserves a structured bot-repairable finding in a blocked summary", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        JSON.stringify({
          status: "blocked",
          projectId: "tmux-claude-bot",
          actionsTaken: ["verified the checked-out source is newer than the loaded runtime"],
          delegatedTasks: [],
          finalVerification: "failed",
          repairFinding: {
            code: "stale-runtime-source-adoption",
            repairDisposition: "bot-repairable",
            retry: "automatic",
            evidence: ["loaded=old", "source=new"],
          },
          commits: [],
          followUps: ["Adopt the current source revision, then retry."],
        }),
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.repairFinding).toEqual({
        code: "stale-runtime-source-adoption",
        repairDisposition: "bot-repairable",
        retry: "automatic",
        evidence: ["loaded=old", "source=new"],
      });
    }
  });

  it("parses structured evaluator evidence and learning candidates from supervisor summaries", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        JSON.stringify({
          status: "completed",
          projectId: "datavibe",
          actionsTaken: ["verified"],
          delegatedTasks: [],
          finalVerification: "passed",
          reviewGate: {
            preMutationReview: ["confirmed task was bounded"],
            postMutationReview: ["reviewed final behavior"],
            aiReview: "passed",
            deterministicGates: ["pnpm test"],
            decision: "pass",
            notes: [],
            evidence: [
              {
                questionInvestigated: "Does the UI flow match the accepted task?",
                conclusion: "The flow completed without console errors.",
                evidence: ["Playwright trace t_123", "screenshot checkout.png"],
                uncertainty: "Mobile viewport was not covered in this run.",
                recommendedNextStep: "Add mobile regression coverage if this flow changes again.",
                ignoredExtra: "not persisted",
              },
            ],
          },
          learning: {
            regressionCandidates: ["Checkout completion should stay covered by E2E."],
            capabilityEvalCandidates: ["Mobile checkout rubric needs a capability eval."],
            monitorOrTraceCandidates: ["Keep Playwright trace for checkout failures."],
            documentationCandidates: ["Document checkout verification command."],
          },
          commits: [],
          followUps: [],
        }),
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.reviewGate?.evidence).toEqual([
        {
          questionInvestigated: "Does the UI flow match the accepted task?",
          conclusion: "The flow completed without console errors.",
          evidence: ["Playwright trace t_123", "screenshot checkout.png"],
          uncertainty: "Mobile viewport was not covered in this run.",
          recommendedNextStep: "Add mobile regression coverage if this flow changes again.",
        },
      ]);
      expect(result.summary.learning).toEqual({
        regressionCandidates: ["Checkout completion should stay covered by E2E."],
        capabilityEvalCandidates: ["Mobile checkout rubric needs a capability eval."],
        monitorOrTraceCandidates: ["Keep Playwright trace for checkout failures."],
        documentationCandidates: ["Document checkout verification command."],
      });
    }
  });

  it("normalizes a single review evidence string from older supervisor summaries", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        JSON.stringify({
          status: "completed",
          projectId: "datavibe",
          actionsTaken: ["verified"],
          delegatedTasks: [],
          finalVerification: "passed",
          reviewGate: {
            preMutationReview: ["confirmed bounded task"],
            postMutationReview: ["reviewed final state"],
            aiReview: "passed",
            deterministicGates: ["pnpm test"],
            decision: "pass",
            notes: [],
            evidence: [
              {
                questionInvestigated: "Was the historical failure reproducible?",
                conclusion: "The failure was environment-only.",
                evidence: "pnpm install --frozen-lockfile restored the missing local toolchain.",
                uncertainty: "The original lease failure was not reproducible.",
                recommendedNextStep: "Monitor the next worker lease.",
              },
            ],
          },
          commits: [],
          followUps: [],
        }),
      ].join("\n"),
      "wo-1",
    );

    expect(result).toMatchObject({
      ok: true,
      summary: {
        reviewGate: {
          evidence: [
            { evidence: ["pnpm install --frozen-lockfile restored the missing local toolchain."] },
          ],
        },
      },
    });
  });

  it("parses structured plan review from supervisor summaries", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        JSON.stringify({
          status: "completed",
          projectId: "datavibe",
          actionsTaken: ["verified"],
          delegatedTasks: [],
          finalVerification: "passed",
          reviewGate: {
            preMutationReview: ["delegation brief recorded"],
            postMutationReview: ["diff reviewed"],
            aiReview: "not-applicable",
            deterministicGates: [
              {
                name: "verify",
                command: "pnpm verify:local",
                result: "passed",
                evidence: "ok",
              },
            ],
            decision: "pass",
            notes: [],
          },
          planReview: {
            checklistCompleted: true,
            targetScoreMet: "not-applicable",
            stopConditionReached: false,
            overOptimizationAvoided: true,
            verificationCompleted: true,
            remainingRisks: ["CI not run locally"],
          },
          commits: [],
          followUps: [],
        }),
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.planReview).toEqual({
        checklistCompleted: true,
        targetScoreMet: "not-applicable",
        stopConditionReached: false,
        overOptimizationAvoided: true,
        verificationCompleted: true,
        remainingRisks: ["CI not run locally"],
      });
    }
  });

  it("accepts explanatory not-applicable target scores in structured plan reviews", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        JSON.stringify({
          status: "completed",
          projectId: "datavibe",
          actionsTaken: ["verified"],
          delegatedTasks: [],
          finalVerification: "passed",
          reviewGate: {
            preMutationReview: [],
            postMutationReview: [],
            aiReview: "not-applicable",
            deterministicGates: [],
            decision: "pass",
            notes: [],
          },
          planReview: {
            checklistCompleted: true,
            targetScoreMet: "not-applicable: no meaningful implementation score existed",
            stopConditionReached: false,
            overOptimizationAvoided: true,
            verificationCompleted: true,
            remainingRisks: [],
          },
          commits: [],
          followUps: [],
        }),
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.planReview?.targetScoreMet).toBe("not-applicable");
    }
  });

  it("normalizes explanatory target score decisions from supervisor plan reviews", () => {
    const parseWithTargetScoreMet = (targetScoreMet: string) =>
      parseSupervisorFinalSummary(
        [
          "done",
          "[LOOP_SUPERVISOR_DONE:wo-1]",
          JSON.stringify({
            status: "completed",
            projectId: "datavibe",
            actionsTaken: ["verified"],
            delegatedTasks: [],
            finalVerification: "passed",
            reviewGate: {
              preMutationReview: ["confirmed bounded task"],
              postMutationReview: ["reviewed final state"],
              aiReview: "passed",
              deterministicGates: [
                {
                  name: "assessment",
                  command: "pnpm assess",
                  result: "passed",
                  evidence: "score 100",
                },
              ],
              decision: "pass",
              notes: [],
            },
            planReview: {
              checklistCompleted: true,
              targetScoreMet,
              stopConditionReached: false,
              overOptimizationAvoided: true,
              verificationCompleted: true,
              remainingRisks: [],
            },
            commits: [],
            followUps: [],
          }),
        ].join("\n"),
        "wo-1",
      );

    const met = parseWithTargetScoreMet("yes: isolated assessment returned score 100");
    const notApplicable = parseWithTargetScoreMet(
      "not-applicable on retry: previous assessment already met score 100",
    );

    expect(met).toMatchObject({
      ok: true,
      summary: { planReview: { targetScoreMet: true } },
    });
    expect(notApplicable).toMatchObject({
      ok: true,
      summary: { planReview: { targetScoreMet: "not-applicable" } },
    });
  });

  it("normalizes explanatory plan review completion fields from supervisor summaries", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        JSON.stringify({
          status: "completed",
          projectId: "datavibe",
          actionsTaken: ["verified no-delta recovery"],
          delegatedTasks: [{ projectId: "datavibe", status: "completed" }],
          finalVerification: "passed",
          reviewGate: {
            preMutationReview: ["confirmed bounded task"],
            postMutationReview: ["reviewed final state"],
            aiReview: "passed",
            deterministicGates: [
              {
                name: "project health",
                command: "pnpm verify:local",
                result: "passed",
                evidence: "all checks passed",
              },
            ],
            decision: "pass",
            notes: [],
          },
          planReview: {
            checklistCompleted: [
              "Verified isolated worktree and branch.",
              "Ran deterministic gates and inspected tracked diff/status.",
            ],
            targetScoreMet: "not-applicable: configured assessment emitted score:null",
            stopConditionReached:
              "none: no wrong worktree, dirty tracked state, permissions failure, or unsafe action was required.",
            overOptimizationAvoided:
              "No architecture slice implementation was attempted because no project-caused source issue was proven.",
            verificationCompleted: [
              "Preflight executables passed after setup.",
              "Final tracked worktree status clean.",
            ],
            remainingRisks: [
              "The orchestrator may continue to classify score:null as a blocked pre-score.",
            ],
          },
          commits: [],
          followUps: [],
        }),
      ].join("\n"),
      "wo-1",
    );

    expect(result).toMatchObject({
      ok: true,
      summary: {
        planReview: {
          checklistCompleted: true,
          targetScoreMet: "not-applicable",
          stopConditionReached: true,
          overOptimizationAvoided: true,
          verificationCompleted: true,
        },
      },
    });
  });

  it("normalizes a singleton remaining risk from a supervisor plan review", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        JSON.stringify({
          status: "blocked",
          projectId: "datavibe",
          actionsTaken: ["verified"],
          delegatedTasks: [],
          finalVerification: "passed",
          planReview: {
            checklistCompleted: true,
            targetScoreMet: true,
            stopConditionReached: true,
            overOptimizationAvoided: true,
            verificationCompleted: true,
            remainingRisks: "Remote mergeability remains unresolved.",
          },
          commits: [],
          followUps: [],
        }),
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.planReview?.remainingRisks).toEqual([
        "Remote mergeability remains unresolved.",
      ]);
    }
  });

  it("accepts a singleton reviewGate notes string from supervisor summaries", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        JSON.stringify({
          status: "blocked",
          projectId: "datavibe",
          actionsTaken: ["verified"],
          delegatedTasks: [],
          finalVerification: "failed",
          reviewGate: {
            preMutationReview: [],
            postMutationReview: ["full test gate did not finish"],
            aiReview: "passed",
            deterministicGates: [
              {
                name: "full test",
                command: "pnpm test",
                result: "failed",
                evidence: "timeout",
              },
            ],
            decision: "block",
            notes: "Do not accept without a completed deterministic test gate.",
          },
          commits: [],
          followUps: ["rerun with an explicit timeout"],
        }),
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.reviewGate?.notes).toEqual([
        "Do not accept without a completed deterministic test gate.",
      ]);
      expect(result.summary.reviewGate?.decision).toBe("block");
    }
  });

  it("normalizes structured reviewGate notes from a supervisor summary", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        JSON.stringify({
          status: "blocked",
          projectId: "datavibe",
          actionsTaken: ["verified"],
          delegatedTasks: [],
          finalVerification: "passed",
          reviewGate: {
            preMutationReview: [],
            postMutationReview: [],
            aiReview: "passed",
            deterministicGates: [],
            decision: "block",
            notes: {
              delegationBrief: { objective: "Review PRs." },
              planReview: { verificationCompleted: true },
            },
          },
          commits: [],
          followUps: [],
        }),
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.reviewGate?.notes).toEqual([
        "delegationBrief=objective=Review PRs.; planReview=verificationCompleted=true",
      ]);
    }
  });

  it("keeps old final summaries parseable when reviewGate is absent", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        '{"status":"completed","projectId":"datavibe","actionsTaken":["verified"],"delegatedTasks":[],"finalVerification":"passed","commits":[],"followUps":[]}',
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.summary.reviewGate).toBeUndefined();
  });

  it("normalizes structured final verification from supervisor output", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        '{"status":"completed","projectId":"datavibe","actionsTaken":["verified"],"delegatedTasks":[],"finalVerification":{"git":"clean","assessment":"score=95"},"commits":[],"followUps":[]}',
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.finalVerification).toBe("passed");
    }
  });

  it("normalizes common successful supervisor status aliases", () => {
    const passed = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        '{"status":"passed","projectId":"datavibe","actionsTaken":["score=95"],"delegatedTasks":[{"projectId":"datavibe","status":"complete"}],"finalVerification":"passed","commits":[],"followUps":[]}',
      ].join("\n"),
      "wo-1",
    );
    const complete = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-2]",
        '{"status":"complete","projectId":"datavibe","actionsTaken":["score=95"],"delegatedTasks":[],"finalVerification":"passed","commits":[],"followUps":[]}',
      ].join("\n"),
      "wo-2",
    );

    expect(passed.ok).toBe(true);
    if (passed.ok) {
      expect(passed.summary.status).toBe("completed");
      expect(passed.summary.delegatedTasks).toEqual([
        { projectId: "datavibe", status: "complete" },
      ]);
    }
    expect(complete.ok).toBe(true);
    if (complete.ok) {
      expect(complete.summary.status).toBe("completed");
    }
  });

  it("accepts delegated task descriptions in supervisor summaries", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        '{"status":"completed","projectId":"datavibe","actionsTaken":["verified"],"delegatedTasks":["Round 1: narrowed a module"],"finalVerification":"passed","commits":[],"followUps":[]}',
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.delegatedTasks).toEqual(["Round 1: narrowed a module"]);
    }
  });

  it("accepts descriptive delegated task record statuses in supervisor summaries", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        '{"status":"completed","projectId":"datavibe","actionsTaken":["verified"],"delegatedTasks":[{"projectId":"datavibe","status":"interrupted-read-only-discovery-after-local-report-completed"}],"finalVerification":"passed","commits":[],"followUps":[]}',
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.delegatedTasks).toEqual([
        {
          projectId: "datavibe",
          status: "interrupted-read-only-discovery-after-local-report-completed",
        },
      ]);
    }
  });

  it("accepts delegated task records with round, agent, task, and result details", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        JSON.stringify({
          status: "completed",
          projectId: "datavibe",
          actionsTaken: ["verified"],
          delegatedTasks: [
            {
              round: 1,
              agent: "codex",
              task: "Inspect coverage gaps and add meaningful tests only.",
              result: "Added focused adapter tests.",
            },
          ],
          finalVerification: "passed",
          commits: [],
          followUps: [],
        }),
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.delegatedTasks).toEqual([
        "Round 1: Inspect coverage gaps and add meaningful tests only. Result: Added focused adapter tests.",
      ]);
    }
  });

  it("normalizes structured actionsTaken entries from supervisor summaries", () => {
    const result = parseSupervisorFinalSummary(
      [
        "done",
        "[LOOP_SUPERVISOR_DONE:wo-1]",
        JSON.stringify({
          status: "completed",
          projectId: "datavibe",
          actionsTaken: [
            {
              delegationBrief: {
                objective: "Verify active delegation contract.",
                currentAssessment: "Worktree is clean.",
              },
            },
            {
              planReview: {
                checklistCompleted: true,
                verificationCompleted: true,
              },
            },
          ],
          delegatedTasks: [],
          finalVerification: "passed",
          commits: [],
          followUps: [],
        }),
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.actionsTaken).toEqual([
        "delegationBrief: objective=Verify active delegation contract.; currentAssessment=Worktree is clean.",
        "planReview: checklistCompleted=true; verificationCompleted=true",
      ]);
    }
  });

  it("renders a finalization prompt when supervisor output misses the final marker", () => {
    const workOrder = buildLoopWorkOrder({
      config,
      project: firstProject(),
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe",
    });

    const prompt = buildLoopSupervisorFinalizationPrompt(workOrder, "target agent verified slice");

    expect(prompt).toContain("did not include a parseable final summary");
    expect(prompt).toContain("target agent verified slice");
    expect(prompt).toContain("Do not narrate progress in this response.");
    expect(prompt).toContain(
      'status must be exactly one of: "completed", "blocked", "failed", "timeout", "cancelled"',
    );
    expect(prompt).toContain('Use "completed" for successful no-op runs');
    expect(prompt).toContain('finalVerification must be one string only: "passed"');
    expect(prompt).toContain("reviewGate must be an object");
    expect(prompt).toContain(finalMarkerForWorkOrder("1752643800000-datavibe"));
  });

  it("renders a system validation revision prompt for the same work order", () => {
    const workOrder = buildLoopWorkOrder({
      config,
      project: firstProject(),
      scheduledAt: 1752643800000,
      runId: "1752643800000-datavibe",
    });

    const prompt = buildLoopSupervisorRevisionPrompt({
      workOrder,
      failures: ["worktree is dirty after supervisor completion: M src/dirty.ts"],
      attempt: 1,
      maxAttempts: 3,
      previousOutput: "previous supervisor output",
    });

    expect(prompt).toContain("System validation failed for this same WorkOrder");
    expect(prompt).toContain("Revision attempt: 1 of 3");
    expect(prompt).toContain("worktree is dirty after supervisor completion");
    expect(prompt).toContain("Fix only the listed validation failures");
    expect(prompt).toContain("do not start a new task, branch, or PR");
    expect(prompt).toContain("Keep the original WorkOrder id, branch, PR, and final marker");
    expect(prompt).toContain(
      "Do not stash, restore, switch, checkout, reset, clean, commit, or otherwise modify the original source worktree",
    );
    expect(prompt).toContain(
      "Treat source-worktree dirtiness as concurrent external owner activity",
    );
    expect(prompt).toContain(
      "Retain every previously reported verified commit in the revised commits list",
    );
    expect(prompt).toContain(finalMarkerForWorkOrder("1752643800000-datavibe"));
  });

  it("parses the JSON summary after the last matching final marker", () => {
    const marker = "[LOOP_SUPERVISOR_DONE:wo-1]";
    const result = parseSupervisorFinalSummary(
      [
        "earlier transcript echoed the marker",
        marker,
        '{"status":"failed","projectId":"datavibe","actionsTaken":[],"delegatedTasks":[],"finalVerification":"failed","commits":[],"followUps":[]}',
        "real final summary follows",
        marker,
        '{"status":"completed","projectId":"datavibe","actionsTaken":["verified"],"delegatedTasks":[],"finalVerification":"passed","commits":["abc123"],"followUps":[]}',
      ].join("\n"),
      "wo-1",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.status).toBe("completed");
      expect(result.summary.commits).toEqual(["abc123"]);
    }
  });

  it("rejects a summary with an invalid status", () => {
    expect(
      parseSupervisorFinalSummary(
        [
          "[LOOP_SUPERVISOR_DONE:wo-1]",
          '{"status":"done","projectId":"datavibe","actionsTaken":[],"delegatedTasks":[],"finalVerification":"passed","commits":[],"followUps":[]}',
        ].join("\n"),
        "wo-1",
      ),
    ).toEqual({
      ok: false,
      reason: "invalid-summary",
    });
  });

  it("rejects output without the expected final marker", () => {
    expect(parseSupervisorFinalSummary("{}", "wo-1")).toEqual({
      ok: false,
      reason: "missing-final-marker",
    });
  });
});

describe("architecture implementation snapshot", () => {
  it("requires schema-safe planning evidence without inventing a pending target-score value", () => {
    const workOrder = buildLoopWorkOrder({
      config,
      project: firstProject(),
      scheduledAt: 1,
      runId: "review-summary-contract",
    });
    workOrder.task = { kind: "architecture", implementation: { kind: "ralphworks" } };
    expect(workOrder.planning).toBeUndefined();
    const prompts = [
      buildLoopSupervisorPrompt(workOrder),
      buildLoopSupervisorFinalizationPrompt(workOrder, "prior output"),
      buildLoopSupervisorRevisionPrompt({
        workOrder,
        failures: ["invalid-summary"],
        attempt: 1,
        maxAttempts: 2,
        previousOutput: "prior output",
      }),
    ];
    for (const prompt of prompts) {
      expect(prompt).toContain("If WorkOrder.planning is absent, omit planReview entirely");
      expect(prompt).toContain("must be JSON booleans true or false, never null or strings");
      expect(prompt).toContain("Set targetScoreMet=true only when actual measured command logs");
      expect(prompt).toContain("RalphWorks completion alone is not score evidence");
      expect(prompt).toContain("Keep pending production verification separate");
      expect(prompt).toContain("Do not claim the pending production gate passed");
    }
  });

  it("keeps external delivery handoffs concise with exact verification evidence in artifacts", () => {
    const workOrder = buildLoopWorkOrder({
      config,
      project: firstProject(),
      scheduledAt: 1,
      runId: "concise-review-handoff",
    });
    const nativePrompt = buildLoopSupervisorPrompt(workOrder);
    expect(nativePrompt).not.toContain("If WorkOrder.planning is absent, omit planReview entirely");
    expect(nativePrompt).not.toContain("Maintain a concise final summary incrementally");
    workOrder.task = { kind: "architecture", implementation: { kind: "ralphworks" } };
    for (const prompt of [
      buildLoopSupervisorPrompt(workOrder),
      buildLoopSupervisorFinalizationPrompt(workOrder, "prior output"),
      buildLoopSupervisorRevisionPrompt({
        workOrder,
        failures: ["missing-final-marker"],
        attempt: 1,
        maxAttempts: 2,
        previousOutput: "prior output",
      }),
    ]) {
      expect(prompt).toContain("Maintain a concise final summary incrementally");
      expect(prompt).toContain("preserve exact argv and exit results in artifacts");
      expect(prompt).toContain("evidence must be one string, never an array");
      expect(prompt).toContain("command is optional");
      expect(prompt).toContain("Complete all required checks before final success");
      expect(prompt).toContain("write the final JSON and print the marker promptly");
      expect(prompt).toContain("do not start additional exploration");
      expect(prompt).toContain("The JSON file must contain fields: status, projectId");
    }
  });

  for (const scenario of [
    { name: "identical assessment and eval", evalCommand: "pnpm assess", deduplicated: true },
    { name: "distinct assessment and eval", evalCommand: "pnpm eval", deduplicated: false },
    { name: "assessment without eval", evalCommand: undefined, deduplicated: false },
  ]) {
    it(`preserves verification ownership for ${scenario.name}`, () => {
      const workOrder = buildLoopWorkOrder({
        config,
        project: firstProject(),
        scheduledAt: 1,
        runId: "review-ownership",
      });
      workOrder.task = { kind: "architecture", implementation: { kind: "ralphworks" } };
      if (scenario.evalCommand !== undefined) workOrder.eval = { command: scenario.evalCommand };
      const prompts = [
        buildLoopSupervisorPrompt(workOrder),
        buildLoopSupervisorFinalizationPrompt(workOrder, "prior output"),
        buildLoopSupervisorRevisionPrompt({
          workOrder,
          failures: ["missing evidence"],
          attempt: 1,
          maxAttempts: 2,
          previousOutput: "prior output",
        }),
      ];
      for (const prompt of prompts) {
        expect(prompt.includes("Do not manually rerun this identical assessment command")).toBe(
          scenario.deduplicated,
        );
        if (scenario.deduplicated) {
          expect(prompt).toContain("fresh production system gate remains pending");
          expect(prompt).toContain("passing command logs bound to the hashed external evidence");
          expect(prompt).toContain("independently run all other required checks");
          expect(prompt).not.toContain("Independently run the configured checks and assessment");
        } else {
          expect(prompt).toContain("Independently run the configured checks and assessment");
        }
        expect(prompt).toContain("Reserve time within the original WorkOrder deadline");
        expect(prompt).toContain("Do not claim the pending production gate passed");
        expect(prompt).toContain("Do not retry failed assertions");
      }
      expect(prompts[0]).toContain("Inventory the required checks and existing evidence first");
      expect(prompts[0]).toContain("Launch long required checks early");
      expect(prompts[0]).toContain("Serialize CPU-heavy, browser, and build suites");
      expect(prompts[0]).toContain("bound each tool's internal concurrency");
      expect(prompts[0]).toContain("Overlap only cheap independent checks or source review");
      expect(prompts[0]).not.toContain("Agentic coding loop: Explore -> Plan -> Code");
      expect(prompts[0]).not.toContain("Code in minimal bounded changes");
      expect(prompts[0]).not.toContain("including planning, broad exploration, self-review");
    });
  }

  it("keeps native implementation and verification instructions unchanged", () => {
    const workOrder = buildLoopWorkOrder({
      config,
      project: firstProject(),
      scheduledAt: 1,
      runId: "native-ownership",
    });
    workOrder.eval = { command: workOrder.assessment.command };
    const prompt = buildLoopSupervisorPrompt(workOrder);
    expect(prompt).toContain(
      "Agentic coding loop: Explore -> Plan -> Code -> Verify -> Review -> Record.",
    );
    expect(prompt).toContain("Code in minimal bounded changes");
    expect(prompt).toContain("including planning, broad exploration, self-review");
    expect(prompt).not.toContain("Do not manually rerun this identical assessment command");
    expect(prompt).not.toContain("Inventory the required checks and existing evidence first");
    expect(prompt).not.toContain("Serialize CPU-heavy, browser, and build suites");
  });

  it("copies external configuration only into the architecture task", () => {
    const project = {
      ...firstProject(),
      execution: {
        agent: true,
        architecture: {
          kind: "ralphworks" as const,
          profile: "builtin:architecture",
          params: { focus: "coupling" },
        },
      },
    };
    const input = { config, project, scheduledAt: 1, runId: "architecture-external" };
    expect(buildLoopWorkOrder(input).task).toEqual({
      kind: "architecture",
      implementation: project.execution.architecture,
    });
    expect(buildLoopWorkOrder({ ...input, jobKind: "bug-fix" }).task).not.toHaveProperty(
      "implementation",
    );
  });
});

describe("maintenance implementation selectors", () => {
  for (const [kind, key, report] of [
    ["bug-fix", "bugFix", "BUGFIX_REPORT.md"],
    ["test-coverage", "testCoverage", "COVERAGE_REPORT.md"],
    ["security-maintenance", "securityMaintenance", "SECURITY_REPORT.md"],
  ] as const) {
    it(`snapshots only the matching ${kind} selector and routes review without native repair`, () => {
      const project = structuredClone(firstProject());
      project.execution = { agent: true, [key]: { kind: "ralphworks", params: { focus: "risk" } } };
      const workOrder = buildLoopWorkOrder({
        config,
        project,
        scheduledAt: 1,
        runId: "maintenance",
        jobKind: kind,
      });
      expect(workOrder.task).toHaveProperty("implementation", project.execution[key]);
      expect(
        workOrder.task && "implementation" in workOrder.task && workOrder.task.implementation,
      ).not.toBe(project.execution[key]);
      expect(
        buildLoopWorkOrder({
          config,
          project,
          scheduledAt: 1,
          runId: "harness",
          jobKind: "harness-auto",
        }).task,
      ).not.toHaveProperty("implementation");
      for (const prompt of [
        buildLoopSupervisorPrompt(workOrder),
        buildLoopSupervisorFinalizationPrompt(workOrder, "prior output"),
        buildLoopSupervisorRevisionPrompt({
          workOrder,
          failures: ["missing evidence"],
          attempt: 1,
          maxAttempts: 2,
          previousOutput: "prior output",
        }),
      ]) {
        expect(prompt).toContain("review and delivery only");
        expect(prompt).toContain(report);
        expect(prompt).toContain("external-execution");
        expect(prompt).toContain("no automatic native fallback");
        expect(prompt).toContain("Do not retry failed assertions");
        expect(prompt).not.toContain("Agentic coding loop: Explore -> Plan -> Code");
        expect(prompt).not.toContain("Before editing, prove the issue is real");
        expect(prompt).not.toContain("Add tests only when they assert real behavior");
      }
    });
  }
});

describe("security selector native parity", () => {
  it.each([
    "architecture",
    "bug-fix",
    "test-coverage",
    "security-maintenance",
    "harness-auto",
  ] as const)(
    "preserves native %s prompt policy bytes apart from explicit selector metadata",
    (jobKind) => {
      const project = structuredClone(firstProject());
      const input = { config, project, scheduledAt: 1, runId: "native-parity", jobKind };
      const absent = buildLoopWorkOrder(input);
      project.execution.securityMaintenance = { kind: "native" };
      const explicit = buildLoopWorkOrder(input);
      if (explicit.task?.kind === "security-maintenance") delete explicit.task.implementation;
      expect(buildLoopSupervisorPrompt(explicit)).toBe(buildLoopSupervisorPrompt(absent));
    },
  );
  it("keeps other standalone and harness tasks native when security is external", () => {
    const project = structuredClone(firstProject());
    project.execution.securityMaintenance = { kind: "ralphworks" };
    for (const jobKind of ["architecture", "bug-fix", "test-coverage", "harness-auto"] as const) {
      const task = buildLoopWorkOrder({
        config,
        project,
        scheduledAt: 1,
        runId: "no-inheritance",
        jobKind,
      }).task;
      expect(task).not.toHaveProperty("implementation");
    }
  });
});

describe("explicit external PR reviewer policy", () => {
  it.each(["project", "repository"] as const)(
    "snapshots a %s reviewer and composes immutable passes into native delivery",
    (scope) => {
      const project = structuredClone(firstProject());
      project.pullRequestReview.reviewer = { kind: "ralphworks", params: { strict: true } };
      const repository = {
        id: "review",
        name: "Review",
        path: "/repo/review",
        repo: "example/review",
        agent: "codex" as const,
        enabled: true,
        schedule: "0 2 * * *",
        switchBack: "main",
        lookbackHours: 72,
        consecutivePasses: 2,
        autoMerge: false,
        mergeMethod: "squash" as const,
        repair: { enabled: true, maxAttempts: 1 },
        runner: { kind: "agent-supervised" as const, requireConfirmation: false },
        reviewer: { kind: "ralphworks" as const, params: { strict: true } },
      };
      const workOrder =
        scope === "project"
          ? buildLoopWorkOrder({
              config,
              project,
              scheduledAt: 1,
              runId: "external-review",
              jobKind: "pull-request-review",
            })
          : buildRepositoryPullRequestReviewWorkOrder({
              config,
              repository,
              scheduledAt: 1,
              runId: "external-review",
            });
      expect(workOrder.task).toHaveProperty("reviewer", {
        kind: "ralphworks",
        params: { strict: true },
      });
      if (
        workOrder.task?.kind !== "pull-request-review" &&
        workOrder.task?.kind !== "repository-pull-request-review"
      )
        throw new Error("wrong task");
      expect(workOrder.task.reviewer).not.toBe(
        scope === "project" ? project.pullRequestReview.reviewer : repository.reviewer,
      );
      for (const prompt of [
        buildLoopSupervisorPrompt(workOrder),
        buildLoopSupervisorFinalizationPrompt(workOrder, "prior"),
        buildLoopSupervisorRevisionPrompt({
          workOrder,
          failures: ["review missing"],
          attempt: 1,
          maxAttempts: 2,
          previousOutput: "prior",
        }),
      ]) {
        expect(prompt).toContain("loop pr-review pass");
        expect(prompt).toContain("consecutive clean external passes on that exact revision");
        expect(prompt).toContain("discard previous clean-pass counts");
        expect(prompt).toContain("Findings or incomplete reports never count as approval");
        expect(prompt).toContain("no automatic native reviewer fallback");
        expect(prompt).toContain("CODE_REVIEW.json");
        expect(prompt).toContain("reviewedHeadSha");
        expect(prompt).toContain("--match-head-commit");
        expect(prompt).not.toContain("Run two independent review passes");
        expect(prompt).not.toContain("If both review passes pass");
        expect(prompt).toContain("native supervisor still owns candidate discovery");
      }
    },
  );
  it("leaves native reviewer policy bytes unchanged apart from explicit selector metadata", () => {
    const project = structuredClone(firstProject());
    const args = {
      config,
      project,
      scheduledAt: 1,
      runId: "native-review",
      jobKind: "pull-request-review" as const,
    };
    const absent = buildLoopWorkOrder(args);
    project.pullRequestReview.reviewer = { kind: "native" };
    const explicit = buildLoopWorkOrder(args);
    if (explicit.task?.kind !== "pull-request-review") throw new Error("wrong task");
    delete explicit.task.reviewer;
    expect(buildLoopSupervisorPrompt(explicit)).toBe(buildLoopSupervisorPrompt(absent));
    expect(buildLoopSupervisorPrompt(absent)).not.toContain("loop pr-review pass");
  });
});

it("specifies planning field types in every supervisor summary prompt", () => {
  const workOrder = buildLoopWorkOrder({
    config,
    project: firstProject(),
    scheduledAt: 1,
    runId: "planning-types",
  });
  const prompt = buildLoopSupervisorPrompt(workOrder);
  expect(prompt).toContain(
    "checklistCompleted, stopConditionReached, overOptimizationAvoided and verificationCompleted must be JSON booleans",
  );
  expect(prompt).toContain('targetScoreMet must be a JSON boolean or "not-applicable"');
  expect(prompt).toContain("Put score explanations in remainingRisks or actionsTaken");
});
