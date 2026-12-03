import { isManagedResetReadinessFailure } from "../agents/transient-failure.js";

export type RecoveryClassification =
  | "retryable"
  | "waiting-external"
  | "needs-owner-decision"
  | "superseded"
  | "dead-letter";

export type HistoricalRecoveryInput = {
  taskId: string;
  source: string;
  name: string;
  status: string;
  error?: string;
  failureKind?: string;
  summary?: string;
  reportPath?: string;
  artifactText?: string;
  targetIds?: string[];
  repositoryReviewRetry?: boolean;
  dashboardValidationRetry?: boolean;
  attempt: number;
  laterSuccess?: boolean;
};

export type HistoricalRecoveryClassification = {
  classification: RecoveryClassification;
  reason: string;
};

export type ConfiguredRecoveryTarget = {
  kind: "project" | "repository" | "workspace";
  id: string;
  name: string;
  path: string;
  repositoryPaths?: string[];
};

export type ConfiguredRecoveryConfig = {
  projects: Array<{ id: string; name: string; path: string }>;
  repositories: Array<{ id: string; name?: string; path: string }>;
  workspaces: Array<{
    id: string;
    name: string;
    root: string;
    repositories?: Array<{ path: string }>;
  }>;
};

const MAX_RECOVERY_ATTEMPTS = 3;
const ASSESSMENT_SCORING_CONTRACT_RE =
  /(assessment (result|score|scoring).*numeric score|numeric score.*assessment|score:null|assessment score contract|assessment scoring contract)/;
const CAPACITY_OR_LEASE_RE =
  /(supervisor lease|interactive-agent-busy|automation admission deferred|already has active automation|active workorder|active recovery|queue full|supervisor.*busy)/;
const SOURCE_GIT_STATE_RE =
  /(source worktree is dirty|source branch.*dirty|source branch.*diverg|branch.*diverg|diverg.*branch|neither ancestor nor descendant|not an ancestor|ahead .* behind|behind .* ahead)/;
const GENERIC_RETRYABLE_RE =
  /(invalid[- ]summary|invalid[- ]final[- ]summary|missing[- ]final[- ]summary|invalid[- ]output|incomplete recovery|can be retried|missing|preflight|dependency|worktree|branch|handoff|dispatch|supervisor-failed|not-found|no pull requests|worker)/;

export function hasGenericProjectRecoveryClosure(summary: string | undefined): boolean {
  const text = summary?.toLowerCase() ?? "";
  return (
    text.includes("closed from the authoritative accepted blocked project recovery") &&
    text.includes("no retryable project repair remains")
  );
}

export function hasUnsafeRecoveryEvidence(text: string): boolean {
  return /live transcript unavailable for managed completion evidence|stop unverified|ownership changed|process changed|unresolved active turn|ralphworks declared (?:needs_input|max_iterations|failed); no native fallback|"retry"\s*:\s*"manual"/i.test(
    text,
  );
}

/** Original execution evidence takes precedence over an aggregate closure label.
 * Missing scheduled occurrences re-enter investigation, not blind input replay. */
export function hasOriginalRecoveryRetryEvidence(
  record: Pick<
    HistoricalRecoveryInput,
    "taskId" | "source" | "status" | "error" | "failureKind" | "summary" | "reportPath"
  >,
  artifactText = "",
): boolean {
  if (hasUnsafeRecoveryEvidence([record.error, record.summary, artifactText].join(" ")))
    return false;
  if (record.source !== "loop-engineering" && record.source !== "autopilot-delegate") return false;
  if (!["missing", "failed", "running-timeout"].includes(record.status)) return false;
  const error = record.error?.toLowerCase() ?? "";
  if (
    error === "loop supervisor work order timed out" ||
    isManagedResetReadinessFailure(error) ||
    error.includes("codex live transcript unavailable and no fresh launch grant") ||
    /assessment (?:result|score|scoring).*numeric score|assessment scor(?:e|ing) contract|score:null/.test(
      error,
    ) ||
    isRetryableSourceGitStateEvidence(error) ||
    record.failureKind === "dirty-worktree" ||
    record.failureKind === "dependency-audit-unavailable"
  )
    return true;
  return (
    record.source === "loop-engineering" &&
    record.status === "missing" &&
    !record.taskId.includes(":active-delegated-task:") &&
    record.error === undefined &&
    record.reportPath === undefined
  );
}

export function classifyHistoricalFailure(
  input: HistoricalRecoveryInput,
): HistoricalRecoveryClassification {
  if (input.laterSuccess === true) {
    return {
      classification: "superseded",
      reason: "a later successful task supersedes this failure",
    };
  }
  const evidence = [input.error, input.failureKind, input.summary, input.artifactText]
    .filter((value): value is string => value !== undefined)
    .join(" ")
    .toLowerCase();
  if (
    /ralphworks declared (needs_input|max_iterations|failed); no native fallback is allowed/.test(
      evidence,
    )
  ) {
    return {
      classification: "waiting-external",
      reason:
        "RalphWorks declared a terminal external execution blocker; native fallback is prohibited",
    };
  }
  if (hasUnsafeRecoveryEvidence(evidence)) {
    return {
      classification: "needs-owner-decision",
      reason:
        "original execution or ownership evidence is uncertain; automatic replay is prohibited",
    };
  }
  if (input.error?.toLowerCase() === "loop supervisor work order timed out") {
    return input.attempt >= MAX_RECOVERY_ATTEMPTS
      ? {
          classification: "dead-letter",
          reason: `recovery attempt limit reached (${MAX_RECOVERY_ATTEMPTS})`,
        }
      : {
          classification: "retryable",
          reason:
            "supervisor deadline permits bounded recovery investigation of existing execution evidence",
        };
  }
  if (CAPACITY_OR_LEASE_RE.test(evidence)) {
    return {
      classification: "retryable",
      reason: "local automation capacity or supervisor lease evidence is retryable",
    };
  }
  if (input.failureKind === "dependency-audit-unavailable") {
    return {
      classification: "retryable",
      reason: "dependency audit availability failure is retryable automation repair work",
    };
  }
  if (
    ASSESSMENT_SCORING_CONTRACT_RE.test(evidence) ||
    isBotOwnedRetryableRecoveryEvidence(evidence)
  ) {
    return {
      classification: "retryable",
      reason: "assessment scoring contract evidence is retryable automation repair work",
    };
  }
  if (isRetryableSourceGitStateEvidence(evidence)) {
    return {
      classification: "retryable",
      reason: "source worktree branch state is retryable automation repair work",
    };
  }
  if (input.repositoryReviewRetry === true || input.dashboardValidationRetry === true) {
    return input.attempt >= MAX_RECOVERY_ATTEMPTS
      ? {
          classification: "dead-letter",
          reason: `recovery attempt limit reached (${MAX_RECOVERY_ATTEMPTS})`,
        }
      : {
          classification: "retryable",
          reason:
            input.dashboardValidationRetry === true
              ? "validated dashboard timeout requires bounded pre-execution recovery"
              : "validated repository review decisions require bounded automatic retry",
        };
  }
  if (/(draft|conflict|conflicting|design decision|fingerprint|token-redaction)/.test(evidence)) {
    return {
      classification: "needs-owner-decision",
      reason: "evidence requires a project-owner or PR decision",
    };
  }
  if (
    /(no .*runner|runner.*(unavailable|assigned|available)|billing|spending limit|payments failed|network timeout|github permission|external service)/.test(
      evidence,
    )
  ) {
    return {
      classification: "waiting-external",
      reason: "evidence points to an external service or execution dependency",
    };
  }
  if (input.attempt >= MAX_RECOVERY_ATTEMPTS) {
    return {
      classification: "dead-letter",
      reason: `recovery attempt limit reached (${MAX_RECOVERY_ATTEMPTS})`,
    };
  }
  if (hasOriginalRecoveryRetryEvidence(input, input.artifactText)) {
    return {
      classification: "retryable",
      reason: "preserved original execution evidence permits bounded recovery investigation",
    };
  }
  if (input.status === "missing" || GENERIC_RETRYABLE_RE.test(evidence)) {
    return {
      classification: "retryable",
      reason: evidence.includes("preflight")
        ? "preflight evidence points to a recoverable environment failure"
        : "evidence points to a recoverable environment or orchestration failure",
    };
  }
  return {
    classification: "needs-owner-decision",
    reason: "failure evidence is not specific enough for a safe automatic retry",
  };
}

export function isRetryableSourceGitStateEvidence(evidence: string): boolean {
  return SOURCE_GIT_STATE_RE.test(evidence.toLowerCase());
}

export function isBotOwnedRetryableRecoveryEvidence(evidence: string): boolean {
  const normalized = evidence.toLowerCase();
  return (
    normalized.includes("score:null") ||
    normalized.includes("assessment score contract") ||
    normalized.includes("assessment scoring contract") ||
    normalized.includes("assessment result did not include a numeric score") ||
    normalized.includes("open-worker") ||
    normalized.includes("control request timed out") ||
    normalized.includes("dispatch-failed") ||
    normalized.includes("failed to ensure loop supervisor session") ||
    normalized.includes("spawnsync /usr/bin/git enoent")
  );
}

export function resolveConfiguredRecoveryTarget(
  config: ConfiguredRecoveryConfig,
  input: Pick<HistoricalRecoveryInput, "taskId" | "name" | "artifactText" | "targetIds">,
  canonicalize: (path: string) => string,
): ConfiguredRecoveryTarget | null {
  const candidates: ConfiguredRecoveryTarget[] = [
    ...config.projects.map((project) => ({
      kind: "project" as const,
      id: project.id,
      name: project.name,
      path: project.path,
    })),
    ...config.repositories.map((repository) => ({
      kind: "repository" as const,
      id: repository.id,
      name: repository.name ?? repository.id,
      path: repository.path,
    })),
    ...config.workspaces.map((workspace) => ({
      kind: "workspace" as const,
      id: workspace.id,
      name: workspace.name,
      path: workspace.root,
      repositoryPaths: (workspace.repositories ?? []).map((repository) =>
        canonicalize(repository.path),
      ),
    })),
  ];
  const explicitTargetIds = [
    ...(input.targetIds ?? []),
    ...extractExplicitTargetIds(input.artifactText),
  ];
  const identity = `${input.taskId} ${input.name} ${explicitTargetIds.join(" ")}`.toLowerCase();
  const matches = candidates
    .filter((candidate) => identity.includes(candidate.id.toLowerCase()))
    .map((candidate) => ({ ...candidate, path: canonicalize(candidate.path) }))
    .sort((a, b) => b.id.length - a.id.length);
  if (matches.length === 0) return null;
  const best = matches[0];
  if (best === undefined) return null;
  if (
    matches.some((candidate) => candidate.id.length === best.id.length && candidate.id !== best.id)
  ) {
    return null;
  }
  return best;
}

export function extractExplicitTargetIds(artifactText: string | undefined): string[] {
  if (artifactText === undefined) return [];
  return [...artifactText.matchAll(/(?:Project|Workspace|Repository target):\s*([^\s,;"\\]+)/gim)]
    .map((match) => match[1]?.trim())
    .filter((value): value is string => value !== undefined && value.length > 0);
}
