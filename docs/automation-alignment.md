# Automation Alignment Contract

This document is the alignment contract for tmux-claude-bot's agent-facing
instructions, user-facing surfaces, intelligent automation modules, and
maintenance documentation. It exists because this project now has several
surfaces that can drift independently: Claude Code project memory, Codex
`AGENTS.md`, repo skills, `.claude` commands, CLI commands, the TUI, Telegram,
Feishu/Lark, MCP, Loop Engineering, Autopilot, Opportunity Discovery, PR review,
Daily Task Audit, Runtime Guardian, Resource Guardian, and docs.

For the current intelligent-automation business model, read
`docs/intelligent-automation.md`. For user-facing command usage, read
`docs/manual.md`, `docs/commands.md`, `docs/tui.md`, and
`docs/agents/usage-guide.md`. For surface-by-surface feature parity, read
`docs/automation-capability-matrix.md`. For governed system prompts, prompt
metadata, allowed actions, and eval expectations, read
`docs/prompt-governance.md`. For role-based CLI/MCP/skill exposure, read
`docs/ai-tool-surface-governance.md`.

## External Guidance Baseline

Use official tool behavior as the baseline when deciding where a rule belongs:

- Claude Code loads `CLAUDE.md` / `.claude/CLAUDE.md` as project memory. Keep it
  concise and use it for project standards, architecture decisions, build/test
  commands, and review checklists. Larger procedure-like material should move
  into skills or scoped rules.
- Claude Code skills and old `.claude/commands/*.md` both create slash-command
  workflows. Prefer skills for reusable procedures with references, scripts, or
  optional automatic invocation. Keep `.claude/commands` as thin compatibility
  entry points when needed.
- Claude Code hooks are deterministic lifecycle automation. Use hooks for
  enforceable checks around tool use or session lifecycle, not for long business
  explanations.
- Codex reads `AGENTS.md` files as durable repository guidance. Nested
  `AGENTS.override.md` / `AGENTS.md` files can specialize subdirectories.
- Codex skills package repeatable workflows and load only when selected or
  relevant. Use skills for reusable operator recipes; do not put long task
  procedures in always-loaded guidance.
- Codex hooks can observe or block supported tool calls and session events, but
  hook output must stay concise and should not leak secrets.
- ChatGPT/Codex scheduled tasks can run in local projects or isolated worktrees.
  Prefer worktrees for unattended code-changing work; use source worktrees only
  for explicit live/self-repair flows with clean-worktree preflight.

Memory and instruction files are context, not a policy engine. If a rule must be
enforced, add a schema check, contract test, hook, runtime gate, or CI/local
verification command.

## Rule Placement

Use the smallest durable surface that matches the scope:

| Surface | Use For | Do Not Use For |
| --- | --- | --- |
| `AGENTS.md` | Cross-agent repository rules Codex and other coding agents must see immediately. Keep it short, strict, and pointer-heavy. | Long tutorials, historical design notes, or feature matrices. |
| `CLAUDE.md` | Claude Code project memory: development conventions, service/runtime facts, logging, verification, architecture constraints. | Full product manuals or repeated copies of intelligent automation docs. |
| `docs/intelligent-automation.md` | Business truth for Loop Engineering, Supervisor, WorkOrder, Autopilot, Opportunity Discovery, PR review, Daily Task Audit, Runtime Guardian, and Resource Guardian. | Tool-specific memory mechanics or one-off historical plans. |
| `docs/automation-alignment.md` | Alignment checklist and source-of-truth map across agent instructions, docs, commands, channels, config, and tests. | User-facing command reference. |
| `docs/automation-capability-matrix.md` | Surface-by-surface capability parity for CLI, TUI, Telegram, Feishu/Lark, MCP, and the home/operator skill. | Deep implementation details or task-family business truth. |
| `docs/ai-tool-surface-governance.md` | Role-based exposure rules for AI-facing CLI, MCP tools, and skills. | Human command manuals or provider-specific SDK integration. |
| `docs/manual.md`, `docs/commands.md`, `docs/tui.md` | Human-facing usage and command behavior. | Internal-only design constraints unless needed to explain user behavior. |
| `docs/agents/usage-guide.md` | AI operator recipes for using the installed bot. | Source-code implementation details that can drift from CLI help. |
| `skills/tcb-home-operator/SKILL.md` | Bundled source for the optional global `tcb-home-operator` Home Operator skill. | A second source of truth for product behavior; link back to docs. |
| `.agents/skills/*` | Codex-compatible repo workflows that should load on demand. | Always-on repo rules. |
| `.claude/skills/*` | Claude Code reusable workflows with references/scripts. | Short one-off reminders that belong in `CLAUDE.md`. |
| `.claude/commands/*` | Legacy/thin slash-command compatibility. Prefer a skill for new reusable workflows. | New long-lived workflow truth. |
| `.claude/rules/*` or nested instruction files | Scoped rules for specific directories/file types when always-loaded files get too large. | Global automation taxonomy. |
| `src/**` schema/gates/tests | Enforced behavior and contracts. | Human-only prose. |

## Alignment Matrix

Initial, finalization and revision supervisor prompts declare the same strict
summary shapes: `followUps` contains strings, and an optional `learning` object
contains all four candidate arrays, using empty arrays for unused categories.
Malformed follow-up objects and partial learning objects remain rejected; prompt
guidance must prevent these avoidable invalid handoffs without weakening the
parser, completion ownership, deadlines or system gates.
`tests/loop/work-order.test.ts` checks accepted and rejected summary shapes
against all three prompt paths.

WorkOrder registry recovery excludes failed runs with an existing system gate
before opening delegation journals or legacy final summaries. Repeated observation
must not parse already-gated historical recovery payloads. Ungated failures retain
the same recovery classification and original ownership; a fresh registry observes
gate removal without a cross-observation cache. This reduces shared observation
and reconciliation work without changing control deadlines or acceptance gates.
`tests/loop/supervisor-registry-reads.test.ts` verifies both legacy and journal
history, live ungated recovery and next-observation freshness.

Power history streams the fixed read-only macOS probe and retains only transition
rows. The five-second monotonic deadline, 64 MiB read, 8 MiB retained-output and
64 KiB line limits fail closed without saving raw system logs. Only the exact
probe child may be stopped; late output or close cannot establish success after
failure. Asynchronous history still preserves typed CLI output, partial TCB
evidence, newest-cycle correlation and the 200-event report bound.
`tests/core/power-history-probe.test.ts` covers excess irrelevant output, byte
limits, timeout/late completion, process/stream failure and chunk boundaries;
history and command regressions retain the existing acceptance semantics.

The dependency security gate requires minimatch 11.0.10 or a later 11.x release
through all four overridden Stryker and ESLint consumers. It also checks that a
case-insensitive call does not change a subsequent default match. This covers
the low-severity cache advisory independently of the unchanged registry audit
threshold. `scripts/check-dependency-security.mjs` runs in local verification
and CI; normal matching API, wildcard compilation and literal-name checks remain.

Failed deterministic `tcb dashboard` validation with `spawnSync ... ETIMEDOUT`
remains eligible for bounded recovery when final verification never ran and no
commits were made. The accepted blocked gate must match the WorkOrder, project
and review snapshot. Reconsider an earlier automatic no-repair closure before
terminalizing its unowned pending queue; preserve original attempts, backoff and
normal admission. Manual/external gates, uncertain ownership and live or terminal
queue owners remain authoritative. `tests/tasks/project-recovery-dashboard.test.ts`
covers this boundary; a timeout never establishes successful execution.

Protected local-branch cleanup refusals share one warning signature across stale
worktree paths. Preserve the first warning and hourly suppressed count, with each
refused path and branch retained in DEBUG diagnostics. This bounds historical
artifact noise without authorizing any Git operation or deleting protected refs.
`tests/loop/execution-worktree-logging.test.ts` covers multiple paths, the hourly
summary, and refusal before Git invocation.

A pending or retry-wait project-recovery aggregate cannot reserve the project
when every linked original is either classified exhausted from preserved
cross-queue budgets or has a closed non-blocking ledger outcome, with at least
one exhausted original. The audit supplies its full ledger for those closures;
missing ledger evidence never counts as resolution. Retire that unowned aggregate as dead-letter before selecting fresh
occurrences, keeping its own counter unchanged. Leases, attached WorkOrders,
live original reservations, missing originals and mixed unexhausted tasks retain
the aggregate. Original budgets and normal dispatch admission remain unchanged.
`tests/tasks/project-recovery-original-closure.test.ts` covers starvation,
repeated passes and ownership refusal boundaries.

Generic accepted-blocked aggregates reconsider every linked Autopilot original
with explicit safe pre-submission retry evidence, regardless of its linked-list
position. Accepted blocked recovery artifacts, uncertain ownership, live owners
and original attempt limits retain their existing boundaries. Regression coverage
lives in `tests/tasks/project-recovery-original-closure.test.ts`.

An isolated worker cannot repair the original source checkout. Source branch,
status and cleanliness gate failures retain their rejection and recovery
disposition but never request a worker revision, including alongside correctable
summary failures. Target-worktree corrections remain eligible. The source stays
untouched; `tests/loop/service-supervisor.test.ts` covers the revision boundary.

Launchd discovery never interprets a shared stdout/stderr file's modification
time as stderr-only failure or stdout-only success. It uses launchctl exit
evidence for that case and retains an unknown occurrence when no exit is
available. Separate error logs retain their existing conservative classification.
`tests/tasks/task-discovery.test.ts` covers zero, nonzero and unavailable exits.

Resource Guardian restores a newer collector incident falsely linked by the
exact legacy recovery marker to an older blocked diagnostic only when the
incident was not part of that dispatch. Terminal WorkOrder links cannot become
new ownership. The same fingerprint budget, live repair exclusion, healthy
window and unknown process attribution remain authoritative, including legacy
blocked records already at the attempt limit. Original dispatched incidents,
unproven links and closed successful outcomes stay untouched.
`tests/resource-guardian/repair.test.ts` covers these migration boundaries.
Failed diagnostic execution settles once into the existing backoff/budget,
detaching its terminal owner. A due retry uses a settlement-bound WorkOrder id;
a later incident uses its own stable suffix. Attachment failures still reuse
the same attempt id. Cancelled work and accepted blocked outcomes stay blocked.
No new retry can reuse a terminal WorkOrder or reset the shared attempt budget.
Recovering an active WorkOrder link also requires the exact incident task link;
a shared fingerprint alone only defers newer incidents and grants no ownership.
Resource diagnostic admission carries the original refusal reason and retry time
through the existing shared deferral classifier. Immediate admission waits remain
pending without spending an execution attempt; pending work is not a live owner
and resumes only when due. Reopening a blocked Resource Guardian fingerprint
preserves its prior attempt count. Real start/intent/attachment failures retain
the existing bounded backoff, and production-composition regressions cover resume.

Codex readiness accepts the exact `← for agents · ? for shortcuts` navigation
footer below a current composer. The footer alone, menu selectors, boot text,
active turns and unknown footer text remain insufficient readiness evidence.
This prevents idle managed delivery from timing out on the navigation hint;
input ownership, pending-text and transcript checks remain separate gates.
`tests/codex-runner.test.ts` covers the observed idle pane and refusal boundaries.

An exact original supervisor WorkOrder timeout re-enters bounded recovery
investigation even when incidental report prose mentions conflicts. It never
bypasses the original attempt limit, explicit external/manual boundary, uncertain
execution evidence, or existing live-owner admission. Daily Audit reconsiders
such blocked ledger records from their original error rather than preserving a
prose-derived owner-decision label. `tests/tasks/project-recovery.test.ts` covers
retry, exhaustion, external execution and unsafe ownership boundaries.

Background active-delegation priority counts only ready repository reviews whose
configured targets are enabled, matching the repository-review consumer. Disabled
or removed targets retain their durable queue records without starving independent
recovery. Enabled ready reviews still take priority; missing or unreadable review
configuration supplies no runnable review priority. Regression coverage lives in
`tests/autopilot/delegated-task-supervisor-pool.test.ts`. The independent review
consumer evaluates conflicts across the ready queue before selecting at most one
target per idle supervisor. A conflicting prefix must not hide later independent
work; `tests/loop/service-supervisor.test.ts` covers production tick dispatch.

Governance repair decisions retain typed P0–P3 severity through final-summary
normalization. Parser and system acceptance require P0/P1 evidence, explicit
repair permission, at most one PR and no merged outcome. Repair commits without
a structured decision cannot trigger the system's PR publication fallback.
The observed branch PR must match the declared repository/number; missing or
foreign PRs block instead of invoking fallback publication. Read-only reports and
ordinary repository reviews remain compatible.
`tests/loop/governance-repair-policy.test.ts` covers these boundaries.

Daily Audit retries an explicit transient partial message-delivery failure once
per failed channel within the same tick. Successful channels are never resent;
permanent errors, missing senders and attachment failures are not replayed.
An exhausted retry stays partial and visible to the existing self-audit path.
`tests/tasks/daily-audit-service.test.ts` covers recovery, exhaustion and permanent
rejection without changing admission, repair dispatch or schedule ownership.

Resource Guardian separates load repair authority from collector diagnosis.
An ended incident with repeated exact sanitized pane-snapshot validation failures
may enter the existing stable-recovery WorkOrder path even when process
attribution is unknown. Diagnosis preserves that attribution and forbids signals,
validation relaxation and replay. A shared collector fingerprint preserves
cooldown, global ownership and exhausted budgets across pressure incidents.
Selection, dispatch and prompt regressions enforce these limits; generic legacy
failure prose grants no diagnostic authority.

Autopilot restart reconciliation requires a completed summary for the configured
project, passing final verification and a passing review decision when present.
It must match a completed accepted system gate with no failures and the same
normalized review snapshot; the writer's null snapshot preserves non-review runs.
An accepted blocked gate is a valid blocked outcome, never completion authority.
Contradictory artifacts cannot close linked repairs or release a non-terminal
owner; terminal inconsistencies return the ledger to guarded recovery. Task
reconciliation regressions cover result, failure and review-snapshot mismatches.

Daily Audit artifact discovery honors a completed passing final summary's matching
accepted system gate before applying legacy follow-up keyword checks. Run and
project identities, a valid passing review snapshot, empty gate failures and passed
final verification must agree. Unrelated follow-up CI failures cannot reopen an
accepted task; missing, foreign, contradictory or stale gate evidence retains
conservative anomaly detection. Discovery regressions enforce both boundaries.

The registry read regression retains 240 terminal history records with unread
journal sentinels; its current recoverable journal still uses the full public
lifecycle. This isolates read-count assertions from unrelated historical setup
I/O while preserving the same history volume, assertions and timeout.

Daily Audit terminal queue projection selects the newest evidence for each exact
ledger task. A newer pending ledger correction survives an older fixed queue
record and reaches the existing guarded project recovery path. Equal or older
corrections still take the terminal result; blocked, uncertain and exhausted
boundaries remain unchanged. Restart and duplicate-queue tests prevent a supported
repair-only correction from being silently reclosed by a stale fixed projection.

Terminal recovery artifact settlement persists the consumed ledger execution ID
with the retry counter in one locked queue update. Repeated ticks and store
restarts cannot spend another attempt or move its retry time. A terminal queue
record stays terminal, and an older artifact cannot detach a different current
WorkOrder. Grouped reconciliation selects the newest scheduled recovery identity,
not the ledger update time that reconciliation itself changes. Standalone and
grouped regressions cover replay, fresh ownership and historical exhausted counts.
A crash after queue persistence replays only missing ledger status updates without
spending another retry. Legacy counters are preserved; a large counter alone cannot prove actual dispatches
or authorize a reset without retained execution evidence.

Repository PR review priority refusals use the shared `automation admission
deferred:` contract. Repair Coordinator preserves the execution retry budget and
Runtime Guardian leaves findings unhandled without starting a repair cooldown
when ready reviews defer background delegation before WorkOrder creation. The
delegation regression passes the real refusal through both consumers and checks
that the next Guardian tick remains eligible; review priority is unchanged.

Repository-review blocks derived from the daily task ledger are reconsidered only
when the exact matching ledger occurrence has newer repair evidence. A pending
correction restores bounded retry eligibility; a successful repair closes the
queue occurrence. Attempts, retry epochs and admission deferrals are preserved.
Independent blocked decisions, manual review, dead letters and completed work
remain terminal. `tests/loop/repository-review-ledger-correction.test.ts` covers
restart recovery, stale evidence, repeated ticks and exhausted budgets.

Project recovery completion requires an explicit durable repair link or an exact
successful delegated counterpart. Unrelated investigation task/run/timestamp
mentions are diagnostic evidence, never authority to close a task or repair
group. Recovery regressions preserve linked success and reject prose closure.

Managed reset identity counts unique exact transcript paths, so repeated file
descriptors for one transcript cannot manufacture ambiguity. Distinct transcript
paths still fail closed before any reset, native write, restart or prompt.
Resolver and managed-reset integration regressions enforce both outcomes.

Every supervisor summary prompt specifies planning JSON field types, including
boolean or `"not-applicable"` score applicability. Score prose belongs in evidence,
not typed planning fields; malformed summaries retain the existing rejection.
Structured log queries automatically cover the local dates touched by `--since`
(up to 30 daily files), unless `--days` explicitly limits the read. Prompt and
log rollover regressions protect recovery delivery and operator visibility.
The shared Telegram, Lark and Control/TUI last-hour reader uses the same date
selection, so midnight cannot hide part of the existing time window. Session,
severity, trace and result-count filters remain unchanged.


Original task recovery evidence takes precedence over a generic accepted-blocked
aggregate label. Daily Audit, ledger preservation and artifact reconciliation
reconsider only the qualifying original subset, preserve historical execution
status, and retain true external and uncertain-submission boundaries. Original
WorkOrder artifacts are checked even when a ledger report path is missing; the
first linked recovery can carry the authoritative boundary. Active repair owners
are never released by this migration. Same-original attempts cannot reset during
queue migration, exhausted budgets cannot dispatch, and fresh occurrences keep
separate budgets while another project recovery owns execution. Focused recovery
regressions cover repeated ticks, mixed aggregates/budgets and original artifacts.


Managed context-reset identity and Codex transcript readiness refusals use the
shared agent-runtime transient classification. Scheduled dispatch remains due,
and terminal dispatch failures remain visible to Runtime Guardian's existing
repair path. Classification never grants identity, bypasses transcript evidence,
replays uncertain input in place, or treats ownership/process replacement as a
provider transient. Classifier, schedule-completion and Guardian tests cover the
two exact pre-submission refusal diagnostics and preserve ownership failures.
The older completion-evidence transcript diagnostic is ambiguous about submission
and does not authorize automatic replay.

The Take over entry, per-candidate confirmation and local `adopt` command share
the same process-bound candidate discovery. Codex runtime helpers are excluded;
the unique open parent rollout determines the resumable session. Child rollouts
and cwd-based history must not override that identity. Bounded typed lifecycle
evidence determines Codex task busy/idle; unavailable evidence stays unknown. Missing
or ambiguous parent identity is not safely adoptable. Confirmation refreshes
discovery; buttons for candidates no longer in that safe set return a refresh
instruction without execution.
The shared candidate list sorts Claude and Codex together by exact session
transcript modification time, newest first. Unknown activity sorts last; ties
retain discovery order. Child activity and unrelated cwd history cannot promote
a parent candidate. Task busy/idle remains independent of sorting timestamps.
Orphan discovery, lifecycle and adapter callback tests enforce this contract.

Scheduled session messages are durable one-time admitted user input, separate
from autonomous WorkOrders and task-audit repair. Telegram and Feishu expose
button-first draft/review/confirm, target/time selection, list/details and cancel;
`/schedule` and `tcb schedule` use the same core service. Draft prompts are isolated
from ordinary input, ownership is channel/chat/user scoped, callbacks are signed
where applicable, and repeated confirmation is idempotent. A pinned target and
durable submission claim guard the ordinary queue/dispatcher path. Unclaimed
records recover after restart; interrupted submissions are uncertain and never
automatically replayed. No MCP/TUI editor, host wake, privilege, provider-client
or autonomous admission bypass is added. `docs/scheduled-messages.md` owns usage
and recovery semantics; schedule, adapter, dispatcher and control tests enforce
the shared contract.

Remote-branch reconciliation records sanitized repository/phase/branch failure
reasons even before a deletion intent exists. Repeated failures use bounded
warning coalescing; observation failure never creates deletion authority or
suppresses the next normal reconciliation attempt. Remote-branch tests cover
pre-intent diagnostics, secret redaction, retry, and absence of deletion.

Terminal worktree cleanup preserves protected-branch and source-root refusals.
Repeated identical refusals use the shared bounded warning coalescer: first and
hourly aggregate warnings remain visible, repeats are DEBUG, and Git validation
still runs on later passes so a restored source can recover without restart.

Historical recovery classifies system-gate and outcome evidence separately from
WorkOrder requirement/goal instructions. WorkOrders supply only structured target
IDs and explicitly labelled legacy routing IDs; their instruction text never
enters diagnostic evidence or consumes its bounded text budget.
A configured `targetScore` alone is not an assessment failure. Declared RalphWorks
terminal execution blockers retain the external boundary even when old ledger
classification text suggests a native retry. Project recovery tests enforce this
precedence; these records still require an available configured target.

Repair visibility and task-ledger alignment: Observer task sources derive from
`SCHEDULED_TASK_SOURCES`; its output accepts completed repairs and unavailable
dependency-audit evidence. Daily Audit's Runtime Overview domain requires
attention while repairs remain pending, even when an owned queue or admission
deferral suppresses a duplicate operator card. Resolved historical failures alone
remain healthy. GitHub credential selection remains command-local; repository
recovery permission checks use the selected token's authenticated login rather
than assuming the local credential selector is a remote user name.

Runtime Guardian readiness validates the configured Git root and retains source
cleanliness and branch gates. Durable readiness evidence records the first
blockage, reason/policy changes, and recovery; repeated refusals are DEBUG and do
not consume finding handling or repair cooldown. Expected self-heal admission
waits before WorkOrder creation, including exact active-project ownership conflicts,
are skipped/not-needed, not new repair failures.
Daily Audit normalizes only exact historical admission-only sweep failures and
preserves active repair ownership and actual preparation failures. Resource repair
queue settlement still runs under pressure, but incident-history scanning waits
until the existing stable healthy recovery gate can permit dispatch.

Main promotion alignment: GitHub requires pull requests into `main`, up-to-date
GitHub Actions checks (`verify`, `scan`, `Analyze (javascript-typescript)`, and
`Analyze (actions)`), and administrator compliance; force pushes and deletion
remain disabled. `verify` aggregates every other CI job, runs with `always()`,
and accepts only nonempty all-success results. Workflow contract tests prevent
new CI jobs from bypassing the aggregate. New PR validation workflows must also
be added to main's required checks. `docs/TESTING.md` owns the check inventory.

Remote unlock requests expire after five minutes. Telegram and Feishu deliver
private instructions first and a standalone copyable approval command second;
group replies contain only the private-chat reminder. Security ingress and
adapter tests enforce message separation and private routing; clock-controlled
service tests cover acceptance just before expiry and rejection at the deadline.

Remote-access security alignment: identity allowlists and Feishu card signatures
precede the shared remote guard. Existing installs remain compatible until
interactive `tcb security setup` enrolls TOTP, immediately requiring channel/user/
chat-scoped grants for remote reads, writes, media and callbacks. Grants default
to 24 hours; `tcb security grant-hours <hours>` configures future grants and
status exposes the persisted lifetime and redacted active-grant count. Requests
and grants persist atomically with policy and OTP replay protection, retaining
original five-minute/request and configured grant deadlines across restarts.
Channel-scoped locking and global revocation durably invalidate records across
instances; missing legacy records never synthesize approval. `/unlock` sends instructions privately,
`/approve` is private-only, `/lock` blocks future input, and `/security` reports
enrollment/suspension. Authorization is checked only at remote ingress. Already
admitted input continues through queues, delegation and readiness waits after
expiry, locking or local suspension; no downstream grant context is propagated.
Independent scheduled/local work stays separate; accepted autonomous WorkOrders
retain their lifecycle policy. Recovery uses dedicated local `tcb security`
commands. `docs/security.md` owns migration and host-compromise limitations.
Passive security alerts aggregate five denials in ten minutes with a ten-minute
installation-wide cooldown. They go privately to configured allowlisted users
across registered channels, never to project groups or rejected senders. Alert
payloads contain fixed categories without user input or credentials. Delivery is
detached and best effort; warnings add no admission checks or lockouts.
Service, ingress, adapter and real delivery tests cover this contract.

Remote keyboard alignment: Telegram and Feishu expose `/key [chord]` plus a Keys
button on expanded control/help surfaces. `key-chord.ts` owns the common parser
and palette presets; `key` is one immediate MessageAction carrying a chord in its
text payload, validated again by the dispatcher. Generic chords require a live
agent. Telegram palette callbacks retain the originating session; Feishu follows
the existing current/bound-chat control routing and signed callback gate. There
are no Codex-specific semantic bindings or per-chord actions. Legacy controls
retain their preconditions. Parser, dispatch, both adapter command/callback tests
and an isolated real-tmux byte test cover this contract. No new personal config
or CLI/TUI/MCP chord entry point is introduced.

Feishu Active sessions (`listalive` / `/list_alive_projects`) sends at most ten
session rows per card to stay below the JSON 2.0 200-element limit, including
nested button text and hover elements. All rows retain their existing private-chat
actions and group read-only policy. Failed card delivery falls back to plain-text
summaries for that batch. `tests/adapters/lark/views.test.ts` verifies large-list
delivery, complete row coverage, and the fallback.

Recovery alignment invariant: Daily Task Audit and Runtime Guardian must treat
worker-consumption timeout as retryable delivery, deduplicate project recovery
by project identity while an active recovery exists, and reconcile ledger plus
repair-queue state only from an authoritative passing supervisor final summary.
Managed-development reload alignment invariant: after a source change, the dev
supervisor must retry one failed typecheck after a bounded delay. A later pass
continues through the active-automation deferral gate, while a repeated failure
keeps the last-good child and waits for a new source change.
Deterministic architecture assessment must normalize a legacy app-home
`TCB_STATE_DIR` to its canonical nested `state/` directory when only that child
contains Loop run evidence. This keeps system verification stable while a
managed-development runtime is draining before source adoption.
Recognized supervisor agent startup failures (authentication refresh, Codex
response-endpoint credential rejection, MCP startup, or hook initialization)
must enter the same bounded readiness recovery:
recreate the supervisor session identified by that current dispatch result and
retry the WorkOrder once.
Process liveness alone must not return that pane to the available pool, and a
repeated failure must remain durable bot-repairable evidence.
Project recovery must resolve a run-directory `reportPath` to its final summary
and system gate before classifying a generic failure; missing a directory read
must not manufacture an owner-decision outcome.
Accepted blocked project-recovery closures that explicitly state no retryable
project repair remains are terminal durable evidence. Later capacity/admission
deferrals must not reopen those records or turn them back into pending repair
work.
Accepted blocked project-recovery closures are not terminal when their current
ledger evidence contains bot-owned recovery defects such as assessment scoring
contract failures, missing numeric scores, explicit worker-control timeouts,
dispatch-failed supervisor setup, or missing service-safe git executables; the
hourly self-heal path must re-enter recovery for those defects instead of
requiring an operator prompt.
The bare presence of an `open-worker` command or action in an accepted blocked
summary is not retry evidence: successful recovery and superseded optional
worker attempts may both mention that command. Retry classification requires a
concrete failure signal such as `control request timed out` or a structured
automatic bot-repairable system-gate finding.
When verified revision evidence proves that the running bot has not adopted the
current checked-out source, the supervisor final summary must emit the
allowlisted structured `stale-runtime-source-adoption` repair finding. The
system gate must preserve that bot-repairable finding, and project recovery must
keep or return the linked repair to bounded automatic retry instead of accepting
the blocked summary as terminal. This signal reports adoption drift only; it
does not pull, switch branches, or restart the service.
The exception is the expected pre-gate source gap after the same WorkOrder's
validated bot-owned PR has merged and every other deterministic gate passed. The
supervisor must report completion instead of blocking solely on that gap, so the
system gate can revalidate the PR and fast-forward the configured clean source
switch-back branch before independent assessment. The worker still must not
pull, switch, or restart the source runtime itself.
When a Loop WorkOrder's system gate accepts a valid blocked supervisor summary,
the task ledger must close that task with `repairStatus=blocked`; Daily Task
Audit and dashboard attention must not keep it as pending repair work.
Dashboard recent outcomes must also project a failed WorkOrder with a closed
non-blocking repair status (`completed`, `fixed`, `not-needed`, `superseded`,
or `not-reproducible`) as resolved, so historical stale WorkOrder state does not
contradict authoritative repair evidence.
When task-family governance declares `requiresPlanning: true`, the WorkOrder
builder must persist a `planning` block and the system gate must reject a
completed final summary that omits `planReview`.
Architecture and harness architecture WorkOrders must preserve resource
reservation boundaries in target repositories: slow work such as network calls,
LLM routing, file scans, database queries, and subprocess startup must not move
inside queue, admission, semaphore, or lock reservations. Fast-fail capacity
checks may be non-mutating, but the real reservation must remain adjacent to the
protected work and be covered by an ordering regression test when changed.
Source worktree or configured source-branch divergence from its remote base is
retryable automation repair evidence, not an accepted blocked closure, even when
the worker blocked after verifying the divergence.
When one project-recovery queue links multiple attempts, a newer authoritative
artifact with that retryable evidence must reopen an older accepted blocked
attempt; historical terminal evidence must not win solely because it appears
first in the linked record set.
When a system gate or execution-isolation producer knows that a finding belongs
to a target or external boundary, it must persist a structured repair
disposition; Runtime Guardian must never infer terminal ownership from log or
failure wording. Legacy artifacts without that disposition remain repairable
until a current flow classifies them.
Legacy executable ENOENT gate artifacts with an authoritative successful final
summary remain non-findings even when stale structured metadata labels the gate
bot-repairable.
Recovery admission is the shared lifecycle module for bot-owned repair queues:
adapters may discover and render findings, but claim, immediate deferral,
retry-backoff, and queue terminalization must not be reimplemented by an
adapter. Shared automation notification intent owns severity and content facts;
Telegram and Lark remain the only channel-rendering adapters.
An empty Repair Coordinator window (`no due findings`) is normal deferral
evidence. Runtime Guardian must not emit a warning, mark findings handled, or
consume its repair cooldown for that response.
Long-task completion notifications must only describe a credible current task
window. Implausibly stale task windows are cleanup signals, not user-facing
completion events, and must not read old transcript history or deliver chat
notifications.
Resource Guardian recovery is a guarded reopening phase: it must keep heavy
autonomous work closed while allowing light repair probes and health checks to
continue, so a recovering host can prove and repair system state without waiting
for the full healthy window.
Resource Guardian host CPU samples without a reliable delta baseline are
unavailable, not zero. Notifications and public status output must render them
as unknown while preserving load-based pressure decisions.
Resource Guardian ownership collection must use two independent bulk pane
snapshots around its process snapshot. Retained WorkOrder history must not
increase tmux subprocess count. Live terminal workers remain attributable, while
failed or changed observations cannot authorize termination. Repair reconciliation
must skip historical WorkOrder scans when no attached active Resource Guardian
repair needs settlement.
Failed or partially delivered Resource Guardian pressure notifications must retry
at a bounded one-minute cadence while their typed transition remains current.
Persist retry evidence in the incident so restart preserves the cadence; reuse
channel deduplication, and never replay untyped legacy or superseded transitions.
Resource Guardian must measure each interval's delivery delay independently.
After a delayed callback, the next expected sample is anchored to that callback's
actual delivery time, including delays below the suspension threshold. A single
stall must not become permanent pressure that prevents automatic recovery.
Resource Guardian event-loop lag above the normal control request window is a
resource pressure signal, not a healthy sample. In protect mode it must close
background admission so Loop, Autopilot, Daily Task Audit, Runtime Guardian, and
Project Recovery do not start work while the bot cannot reliably answer control
requests or deliver worker prompts.
During a low-host-pressure recovery window, an isolated control-loop lag sample
must keep the host guarded but must not erase the recovery anchor. Recovery must
be able to progress to `recovering` so light probes and repair checks can prove
system health while heavy autonomous work remains closed.
User-facing automation status must not render unavailable percentages or probe
timestamps as numeric zero or the Unix epoch. Use null, unknown, or n/a at the
presentation boundary unless zero is measured evidence.
Autonomous background heavy work is serialized per agent even when usage
capacity is available. The shared admission gate must defer a new background or
resource-repair heavy task while another autonomous heavy lease is active, so
Loop Engineering, Autopilot, Daily Task Audit, Runtime Guardian, Project
Recovery, and Resource Guardian repair cannot stack verification-heavy workers
on the same host.
When a Loop Engineering tick sees a global admission closure such as Resource
Guardian `background-closed`, quiet hours, owner/interactive activity, capacity
exhaustion, or an active autonomous heavy lease, it must stop scanning additional
heavy due targets for that tick. The scheduler must preserve the due occurrence
for a later retry instead of marking it fired, but the closed gate must not cause
one log/precheck/write burst per due target on every service tick.
The independent repository PR review queue tick may use a faster normal cadence
for final-summary pickup, but it must perform a top-level heavy-work admission
precheck and back off to the main Loop cadence after global admission closure
instead of continuing a 10-second closed-gate polling loop.
When that top-level precheck or a per-item repository-review dispatch precheck
defers ready work, the queue must move `nextAttemptAt` to the admission retry
time without incrementing the attempt count, so dashboards do not advertise
already-past automatic retry times during quiet hours or closed admission.
The top-level deferral also coalesces retries scheduled to become due before the
admission retry time; retries already scheduled later remain unchanged.
Repository review consumption must honor the configured repository target's
`enabled` flag before per-item admission, queue leasing or dispatch. Filter
paused entries before applying the available-worker limit so they cannot starve
enabled repositories. Pending and retry-wait entries remain queued without
consuming dispatch attempts and resume when re-enabled. The pause takes effect
when a tick reads the updated config; it does not cancel already admitted work
or invalidate an in-progress tick's snapshot. Project Recovery and active
delegation retain their separate admission semantics.
System Self-Heal broad agent sweeps retain a ledger occurrence when admission
blocks before WorkOrder creation. Exact pressure, quiet-hours and active-project
ownership waits are skipped/not-needed; actual preparation failures remain
failed/pending. A later sweep retries through normal admission without claiming
that the deferred investigation executed.
The manual's Daily Task Audit section must preserve this distinction: a skipped
sweep is neither a failed execution nor evidence that the underlying tasks
recovered. Keep it aligned with `recordBlockedAgentSweep` and the admission-wait
regressions in `tests/tasks/system-self-heal-service.test.ts`.
Daily Task Audit service ticks must prune terminal task and repair history by
task occurrence or queue creation time on a bounded retention window before
reconciliation. Completed/fixed/superseded history is evidence, not an
unbounded hot path: once it is older than the retention window, it must not keep
inflating JSON state files that are rewritten on every repair or audit tick.
When a later System Self-Heal broad agent sweep queues successfully, it must
claim due `system-self-heal` repair records, mark their ledger records running,
and link them to the new active-delegation task so completion can close the
original deferral instead of leaving stale Daily Task Audit attention.
A successful operator-equivalent investigation covers only self-heal occurrences
and queue records created no later than its scheduled start. Replaying historical
success must not close newer failures. Reconciliation reopens legacy false closures
only when the sole linked investigation predates every source occurrence and the
ledger retains the exact automatic closure evidence, including the historical generic
project-recovery closure; unrelated closures remain intact. Generic project artifact
reconciliation must not close or release `system-self-heal` queues: their dedicated
Autopilot reconciliation owns investigation-window checks. Repeated passes through
both reconcilers must preserve a reopened newer occurrence as pending.
When an operator-equivalent tmux-claude-bot active delegation completes the same
last-24-hour automation investigation outside the exact hourly sweep dispatch,
Autopilot reconciliation must also terminalize open `system-self-heal` sweep
deferral records so manually prompted recovery does not leave stale audit
attention behind.
When a System Self-Heal broad sweep changes this repository, the WorkOrder must
verify locally and follow its exact `commitPolicy.branch` and `pullRequestPolicy`.
When PRs are enabled, deliver one PR against the configured base and pass CI and
mergeability gates instead of pushing directly to the base branch. After a
successful push, pull/rebase the configured base only on the WorkOrder branch
when safe. An isolated worker stays on that branch and leaves source adoption
and switch-back to the bot system. Finish with a clean worktree. If commit, push, or
rebase is blocked, the WorkOrder must record the exact blocker instead of
leaving uncommitted edits behind.
Loop execution worktree cleanup must remove terminal completed isolated
worktrees as soon as they are safe to verify and must retain only recent
unreferenced supervisor worktree directories by default. The orphan fallback
retention window is one week; active WorkOrders, active leases, and currently
owned worker sessions remain protected from directory-based cleanup.
Repository-wide PR-review WorkOrders must carry the deterministic worker-session
identity whenever a project session prefix is configured, and their delegation
instructions must use that identity. Terminal reconciliation cannot reliably
release an improvised or otherwise untracked worker session.
Workspace cleanup applies the same verified worktree lifecycle to every isolated
member repository, then removes only the empty bot-owned run container. The
non-Git workspace container and coordination root must never be passed to Git as
if either were one repository.
When cleanup refuses a bot-owned path because Git cannot prove that path is the
expected worktree, retain the path and coalesce repeated refusals into bounded
periodic warnings with suppressed-repeat evidence; never trade log quietness for
unsafe recursive deletion.
Legacy exact admission-only sweep failures normalize to skipped/not-needed
only when they retain direct pre-WorkOrder evidence and no active repair owner.
Other legacy deferred sweep failures retain the existing repair path. A skipped
admission wait never certifies that the operator-equivalent investigation ran.
Daily Task Audit and Runtime Guardian both delegate bot-owned repair admission
through this module; neither may directly claim, retry, or mark a repair running
during admission and dispatch. Runtime Guardian may still reconcile an existing
record to a terminal outcome from authoritative later artifacts. Its artifact
lookback limits new discovery, not durable queue consumption: due Runtime
Guardian records must re-enter shared admission until they terminalize. The
Repair Coordinator enforces the shared three-attempt budget and dead-letters
both newly exhausted and legacy over-budget records before another claim.
Before Runtime Guardian discovers terminal WorkOrder artifacts, it must run the
same Loop WorkOrder reconciliation used by startup and Loop ticks so persisted
valid final summaries can synthesize missing system gates before self-repair
admission. Runtime Guardian must not delegate a bot repair for stale
`invalid-output` artifacts that deterministic Loop reconciliation can settle
from already-written summary evidence.
When a linked Runtime Guardian repair WorkOrder becomes terminal, reconciliation
must mark a completed repair fixed or detach a non-completed WorkOrder and return
the queue record to bounded retry; terminal WorkOrders must never leave durable
repair ownership stuck in `running`.
If the matching ledger closure is recorded under the Autopilot task id form
`autopilot:<original-runtime-run-id>`, Runtime Guardian queue reconciliation must
treat it as terminal evidence for the original runtime finding id.
Known target-project and external blockers are admitted there as durable terminal
records without invoking a bot repair.
The coordinator must also collapse duplicate non-terminal repairs linked to the
same task before dispatch; project recovery wins over an accidental bot-owned
import for the same task. When the equivalent non-terminal record already exists,
that handoff transfers its source to `project-recovery` while preserving the
record id, attempt, lease, WorkOrder, and task links, so later audit ticks find
the durable recovery owner instead of reimporting and superseding it. Runtime
Guardian rediscovery must reuse its active
record by durable task identity even when diagnostic evidence formatting changes;
evidence text is not queue identity and must not create one record per tick.
Once a Runtime Guardian record is terminal for a durable task identity, artifact
lookback must not admit the same finding again as new repair work.
Derived `autopilot:<workOrderId>` links identify aggregate execution evidence,
not duplicate source tasks; every attached finding remains independently owned
and settles from the shared WorkOrder outcome, including after a failed outcome
detaches the WorkOrder and returns every finding to bounded retry. Reconciliation
must also restore due aggregate siblings that an older dedupe pass terminalized
as `superseded`; this migration is evidence-bound and must not require operators
to edit the durable repair queue. Derived aggregate links must never replace the
original runtime finding id when a due record re-enters admission.
Project PR review branch alignment: the composed WorkOrder instruction must
permit the native supervisor's bounded commits and pushes only on an eligible
PR's existing same-repository head under the review policy. Top-level
implementation commit defaults must neither authorize a new branch or PR nor
contradict that existing-head repair permission. Native and external reviewer
prompts retain review, CI, mergeability and system gates after every repair;
RalphWorks review passes remain immutable and require fresh revision-bound
evidence. Repository review with repair disabled or zero attempts retains its
code-commit ban. Rendered WorkOrder tests cover these boundaries.

Repository PR review alignment invariant: every repository-wide review WorkOrder
must persist one structured decision per in-scope PR. Only `merged` and
evidence-backed allowlisted `closed` decisions complete the queue item; retryable
decisions return to the shared queue. `manual-review` remains terminal only when
the decision carries a validated structured boundary code for ownership,
protected-branch policy, product, migration, security, legal/compliance, or
organization policy. Free-form evidence text is never a boundary classifier.
Generic architecture/design review, Draft, conflict, age, pending CI,
`action_required`, workflow approval, and temporary worker or GitHub failures
are normalized to retry and must never silently complete or close a PR. An isolated
review without an execution branch must sync to a detached remote base rather
than attempting to check out the source worktree's branch. Queue infrastructure
retries use a five-attempt budget and legacy over-budget records terminalize as
`dead-letter` before another worker can lease them. System-owned Repository PR
recovery may enable private-fork workflow execution only with write tokens and
secrets disabled, revalidates the exact PR head before every action, and
persists a sanitized intent before mutation plus its outcome afterward.
Draft-to-ready recovery requires a structured `approved` PR decision whose
`reviewedHeadSha` exactly matches the current PR head, completed successful head
workflow runs, clean mergeability, and mutation authority; `approved` is
retryable handoff evidence, not a completed repository-review outcome.
Historical prose-only `manual-review` or repairable `dead-letter` records are
reopened once with a fresh retry epoch only while the PR is open and no newer or
active occurrence owns the repository.
Repository review queue reconciliation must treat authoritative ledger repair
closures such as `fixed`, `completed`, `not-needed`, `superseded`, and
`not-reproducible` as terminal completed queue evidence.
Loop remote-branch cleanup may delete closed unmerged Loop PR heads only from
structured WorkOrder PR decisions or repository-authorized post-close comments
that use allowlisted close reasons, including concise forms such as `obsolete`
and operator prose such as `closed as duplicate`; free-form unclassified closure
text remains non-deletable.
No-delta recovery alignment invariant: when authoritative verification proves
the target already healthy, the WorkOrder completes with a clean-worktree gate
and `commits: []` even if its normal commit and PR policies are enabled. The
system must not require or create an empty commit or no-op PR.
System-gate eval synthesis must distinguish terminal deterministic failures
from repaired setup observations: an initial failed preflight recorded before a
successful environment repair and successful post-repair preflight is evidence
for the repair history, not a reason to rewrite a completed, verified
`reviewGate.decision=pass` run to `deterministic-gate-failed`.
Agent Capacity views must reconcile planned/admitted occurrence-window records
from authoritative terminal task-ledger repair statuses before reporting open
planned load, so completed historical occurrences do not keep capacity degraded
or display stale next-occurrence timestamps.
Loop ticks must also settle planned/admitted occurrence-window records whose
task-family key is no longer enabled with a schedule in the current Loop config,
so disabled or removed scheduled work cannot keep Agent Capacity degraded.
When planned work is overdue because admission is closed or serialized behind an
active autonomous lease, keep the planned backlog count visible, but do not
render that overdue timestamp as the next future occurrence on dashboard, TUI,
MCP, or CLI status surfaces.
Architecture alignment invariant: every project and workspace Architecture
schedule must run its deterministic score assessment before creating a
WorkOrder. The configured target is normally 95; a score at or above target is
a terminal no-op, while an invalid assessment or unsafe repository state blocks
dispatch without repository mutation. The score, target, notes, and decision
must remain visible in the WorkOrder or task ledger evidence.
Assessment output that has actionable architecture findings but omits a numeric
score is an assessment scoring contract failure owned by automation recovery,
not a project-owner decision. Recovery must retry or repair the assessment
command/contract so the result becomes deterministic, and must not dead-letter
that failure solely because an earlier recovery exhausted the generic attempt
budget.
Task Family is the single scheduled-job read model for Loop Engineering. The
scheduler and Daily Task Audit discovery must consume it rather than reconstruct
project, workspace, or repository task policy, job keys, or job kinds.
Active-delegated WorkOrders are aggregate execution evidence, not scheduled
Architecture occurrences. Their settlement identity must include
`active-delegated-task` so a completed delegation cannot advance the plain
project Architecture `lastFired` checkpoint or overwrite the Architecture
ledger task id.
Active-delegation iteration checkpoints may normalize known legacy
agent-authored field aliases only into `source: agent-reported` evidence.
Compatibility parsing must never create system evidence, bypass repository
identity/clean-worktree checks, or replace the required independent system
command verification artifact.
Security alignment invariant: every project Security Maintenance schedule must
run its configured deterministic risk assessment before creating a WorkOrder.
The default action threshold is 70 and the default critical threshold is 90;
critical findings always run, actionable findings at or above the action
threshold run, lower-risk findings are recorded as not-needed, and missing or
invalid evidence blocks dispatch without repository mutation. The risk score,
thresholds, notes, and decision must remain visible in the WorkOrder or task
ledger evidence. Project and workspace security assessment commands must receive
the configured target path and bot root environment so shared scripts can resolve
project-local inputs and bot-owned helpers deterministically.
Bundled dependency assessments that cannot execute or return the expected audit
metadata must emit the structured `dependency-audit-unavailable` failure kind.
Valid vulnerability metadata remains a security finding even when the package
audit command exits non-zero. The ledger and project-recovery classifier must
retain availability failures as pending bot-owned retry work; unstructured
non-zero assessment failures remain blocked rather than being guessed retryable.
Dispatching reservations without an active worker lease must be reconciled after
the short dispatch grace period; active leases must prevent that recovery, and
the recovery must not run target-project commands.
Queued or dispatching WorkOrders with an active worker lease are still only
reserved, not proven active: after the same dispatch grace period, Loop
reconciliation must validate that the leased supervisor pane still owns an
active agent turn or confirmation gate. If that signal is gone, the WorkOrder is
terminalized as `dispatch-timeout`, the lease is settled as a failed worker
lease, and recovery can requeue from authoritative artifacts rather than waiting
for an operator to inspect tmux.
Repository-review queue recovery may label an occurrence `running` only when
its WorkOrder id and supervisor session match an active worker lease; a
`dispatching` file alone is never a capacity reservation.
Control-socket write failures are retryable transport failures and must fail
the in-flight request promptly instead of waiting for the full request timeout.
Server-side broken-pipe responses must be contained to the affected connection
and must not leave command delivery ambiguous for automation recovery.
Safe project-recovery dispatch deferrals remain pending in the Repair
Coordinator queue and re-enter shared admission independently of the original
cron schedule.
An admission retry timestamp is a recheck clock, not permission to execute.
Project Recovery bounds fresh admission deferrals to fifteen minutes and
rechecks legacy longer deferrals only for never-dispatched pending records
without lease or WorkOrder ownership. Execution retry backoff remains intact;
every recheck still passes through normal capacity, power, and conflict gates.
When a project already has any live WorkOrder, an open recovery remains pending
and is deferred without claiming or incrementing its retry attempt; admission
resumes after the live WorkOrder reaches a terminal state.
A non-terminal WorkOrder with a valid final summary remains a project
reservation while its system gate is still being written. Delegated-task
reconciliation must leave its ledger entry running, and project recovery must
defer without consuming a retry, until either an accepted gate or terminal
WorkOrder state makes the outcome authoritative.
If a later authoritative recovery or no-op verification has already terminalized
the original scheduled task, older failed delegated-recovery ledger twins are
superseded and the shared repair queue is closed from that original task
outcome instead of being requeued forever.
When a completed supervised WorkOrder reports verified commits and the project
explicitly enables pull requests, the system gate owns publication as well as
verification: if the WorkOrder branch has no PR, it pushes that exact branch,
creates the configured-base PR, then applies the normal commit, CI,
mergeability, auto-merge, and switch-back gates. This deterministic step must
also work during restart recovery so a service reload after final-summary write
cannot strand a verified commit in an isolated worktree.
If that WorkOrder PR is already merged when independent assessment begins, the
system gate must first apply the existing source switch-back fast-forward. It
may do so only after validating the exact PR commits, successful checks, clean
PR body, configured GitHub identity, clean source worktree, and expected source
branch. Unsafe source state stays untouched and is recorded as gate evidence;
an assessment must not repeatedly score an older source checkout merely because
normal post-merge reconciliation has not run yet.
Concurrent owner edits in the source checkout do not invalidate an isolated
worker's clean target worktree. The system gate verifies the isolated target and
the configured source branch, but it must not attribute unrelated source
worktree dirtiness to the WorkOrder.
If GitHub rejects auto-merge because the PR head is behind the base branch, the
system gate must use GitHub's same-PR branch update mechanism and retry
auto-merge before treating the finalization as failed.
Remote-branch maintenance must use asynchronous subprocesses for configured
repository discovery, Git-root checks, and every GitHub operation. Each command
has a 15-second deadline and a 1 MiB combined output limit; expiry terminates
only that command's process group and fails closed. Awaiting a network result
must not block Control responses or keepalive timers. Re-read durable WorkOrder
and active-lease ownership after remote observations and after the final SHA
lookup, immediately before issuing DELETE; the initial tick snapshot cannot
authorize deletion after an await.

Control-socket actions use the shared action registry's immediate/queued policy
and the shared dispatcher, matching chat adapters. Escape, interrupt, navigation,
and other immediate actions do not wait behind an active text turn or acquire
its 30-second queue-consumption deadline. CLI/TUI dangerous-action confirmation
and dispatcher session/precondition checks remain authoritative. Text always
uses prompt intake and the per-session queue, including its origin/conflict
checks; action parity must never become a direct text-send shortcut.

Bot-owned remote branches have a separate terminal lifecycle from local
forensic worktrees. GitHub delete-on-merge is the normal path; Loop startup and
a bounded 30-minute maintenance cadence reconcile configured
`loop/<project-id>/...` refs left behind after terminal PRs or terminal
WorkOrders that never obtained a PR. Deletion requires an exact observed ref SHA,
no open PR, no live WorkOrder or active lease, exclusion of
protected/default/base/switch-back branches, last-moment revalidation, and a
durable sanitized intent/outcome. A no-PR ref additionally requires exact durable
terminal WorkOrder branch ownership. A merged PR is authoritative; a merely closed
PR additionally requires a structured allowlisted close reason from a terminal
supervisor summary, or an allowlisted reason recorded at or after closure by a
repository owner, member, or collaborator. Free-form or unauthorized comments
never authorize deletion. The remote ref may be deleted while a failed local
worktree remains inside its independent retention window.
If restart recovery finds a genuinely recoverable summary or system-gate
failure, it must reserve the original supervisor session and run the same
bounded revision contract as the uninterrupted path before terminal settlement;
it must not convert a correctable finalization gap into a terminal repair loop.
Once `system-gate.json` is durable, the same terminal failed WorkOrder is not
periodically reprocessed. Closed or merged PR state is terminal external evidence,
not authorization to revise and recreate the old branch.
Daily Audit ticks, forced audits, and startup-triggered audits share a process
mutex; an overlapping tick exits as `in-progress` before it can mutate ledger or
repair-queue state.
When an abandoned WorkOrder is closed, its scheduler `lastFired` checkpoint is
advanced for that occurrence so a concurrent scheduler pass cannot immediately
dispatch the same run again. Abandoned dispatches terminalize as
`dispatch-timeout`, not `invalid-output`, because no supervisor output contract
was parsed and rejected. Delegated-task reconciliation also accepts a valid final
summary while the WorkOrder state file is still `in-flight`.
Service startup must await Loop WorkOrder reconciliation before restoring the
persisted control queue or resuming active delegations. Queue restoration must
also discard any supervisor prompt whose WorkOrder already has a valid final
summary, so a crash between summary persistence and queue cleanup cannot replay
completed work or move it back to `in-flight`.
Queued or dispatching active-delegate WorkOrders must be resumed during service
startup when their worker lease is no longer active. An active lease must also
be validated against the leased supervisor session that actually consumes its
queue turn and against the configured agent; a derived WorkOrder worker-session
name is not liveness evidence for this queue-driven path. A surviving agent
process is also insufficient because pooled supervisors remain alive while
idle; after the bounded startup grace its pane must still carry the shared
active-turn or confirmation-gate signal. If the leased consumer disappeared or
became idle during restart, the WorkOrder is recorded as a
bounded invalid-output failure, the lease is released, and project recovery
requeues it. Reboot recovery must not leave a durable delegation orphaned in an
intermediate state or falsely fail a live supervisor-owned turn.
When a queued, dispatching, or in-flight active-delegate WorkOrder is relaunched
or reused, stale terminal run artifacts from an earlier failed dispatch attempt
must be removed before the fresh WorkOrder state is written. Daily Task Audit
and Runtime Guardian must not rediscover old `supervisor-summary.json`,
`supervisor.md`, `supervisor-final-summary.json`, or `system-gate.json` files as
current failure evidence while the WorkOrder has a live lease.
Failed Autopilot delegations for configured projects must enter the same
project-scoped recovery path as Loop Engineering failures. Invalid or missing
supervisor summaries are retryable orchestration evidence; capacity and active
automation deferrals must remain pending rather than terminal blocked records.
A supervisor lease is reservation evidence, not proof that a `dispatching`
WorkOrder started. After the five-minute dispatch grace, reconciliation must
fail and settle that reservation even when its active lease leaked; fresh
dispatch reservations remain untouched.
Project recovery must link each delegated Autopilot WorkOrder back to the
original task and close both records only from passing authoritative evidence.
Passing authoritative final summaries must close pending `autopilot-delegate`
records directly, just as they close `loop-engineering` records, before another
project-recovery WorkOrder can be admitted.
That closure also requires an accepted `system-gate.json` whose WorkOrder id,
project id, result status, and canonical supervisor review-gate snapshot match
the same run and summary. Compare normalized snapshots so accepted flexible JSON
forms do not create false mismatches. Missing, rejected, malformed, or mismatched
gate evidence keeps the ledger and Repair Coordinator item pending and retryable.
Daily Task Audit repair dispatch must use the same link and return failed
delegations to the queue immediately.
The generic Daily Task Audit repair dispatcher must exclude
`project-recovery` records because that queue family is owned by the dedicated
project-recovery admission path; one historical failure must not be dispatched
through both paths.
Pending-ledger imports must skip any durable task ID linked to a nonterminal
`project-recovery` record, preserving its retry timing, attempts, lease, and
WorkOrder ownership across repeated audit ticks. Terminal recovery records do
not hold this import guard; unrelated task IDs remain eligible for normal import.
If an open project-recovery record links only to terminal WorkOrders and no live
WorkOrder remains for that project, its stale lease must be released before the
next recovery admission pass; unknown active recoveries remain deferred.
Audit reconciliation must normalize successful ledger records and ordinary
skipped records to the `not-needed` repair terminal before evaluating active
failures. A skipped occurrence explicitly marked `superseded` must retain that
terminal reason so the ledger and Repair Coordinator preserve why it closed.
Discovery must persist expected scheduled occurrences before repair admission;
an expected ledger record is projected as `missing` for the repair prompt, then
keeps its durable task id through running and terminal repair states. Do not
enqueue an in-memory-only missing item that cannot be resolved after restart.
Daily Task Audit pending-ledger imports must use stable category fingerprints
for missing or timed-out records; accumulated summary prose remains evidence,
not Repair Coordinator identity.
Stale `repairStatus=running` records must be reopened per linked WorkOrder;
one unrelated active delegation must not suppress recovery of every other stale
record. Ledger/queue reconciliation must run before project-recovery admission
so an already terminal WorkOrder cannot keep a project recovery lease occupied;
an autopilot record linked to a terminal WorkOrder is eligible immediately,
without waiting for the general stale-status timeout.
On service restart, dedicated supervisor panes with no queued, dispatching,
in-flight, running, or needs-revision WorkOrder must receive an interrupt before
new work is accepted. A released lease alone is not proof that the interactive
supervisor turn is idle; startup must clear this stale pane state while
preserving sessions that still own a live WorkOrder.
Agent input-readiness must interpret visible pane evidence in lifecycle order.
Codex may retain an earlier `esc to interrupt` line after its footer reports
`Context … Goal achieved` or its current UI renders `Worked for <duration>`;
either later completion marker makes the composer ready again. A newer working
marker still wins, so genuine active turns remain protected from queued input.
Managed Codex pre-submit completion probes expand their initial history window
from 1 MiB to at most 8 MiB when the latest root start lies outside the first tail.
Idle still requires the existing paired root start/terminal lifecycle evidence;
a child terminal, malformed/torn history, or a root beyond the bound never
proves completion. Exact live PID/session/path, file identity, prompt binding,
ownership and fresh terminal revalidation remain unchanged. Incremental managed
turn reads keep their 1 MiB bound. Codex history tests cover long completed and
aborted roots, active/child turns, follow-up prompt binding and the hard bound.
Periodic WorkOrder reconciliation must defer a final summary while the owning
supervisor queue is still processing or has queued work. The summary can appear
before the live dispatch promise resolves; consuming it early can terminalize
the WorkOrder, release its lease/worktree, and then let the live owner overwrite
it back to `in-flight`. Startup reconciliation may consume the same durable
summary because the previous process and its queue owner are gone.
A journaled started delegation remains the unique owner before its durable
delegation deadline and must not be replayed or duplicated after restart. Once
that deadline expires, reconciliation checks expiry before the live-session busy
guard, interrupts only the WorkOrder's recorded supervisor through the agent
control surface, freezes an immutable `dispatch-timeout` settlement, and settles
the matching lease so normal Repair Coordinator retry can proceed. A final
summary written after that timeout cannot replace the frozen settlement or
reopen system-gate acceptance.
Queued, dispatching, and in-flight WorkOrders with an existing worker pane
receive a bounded two-minute grace period for agent startup before orphan
reconciliation; a transient startup probe must not fail a valid WorkOrder, and
the grace period waits for the worker session to appear rather than treating a
currently absent session as immediate proof of orphaning. Once the grace expires,
an idle agent process cannot retain the lease without active-turn evidence.
Ledger reconciliation must include pending queue records: when every linked
task has reached a terminal repair outcome, a pending duplicate is closed before
it can be claimed again. If a linked historical ledger task is missing while all
remaining linked outcomes are terminal, the queue is closed as blocked rather
than retried forever, preserving the missing-evidence review state.
A queue record with no resolvable ledger evidence is also closed as blocked
because dispatching it cannot construct an auditable repair request.
When Daily Task Audit discovers a Loop final-summary artifact from a nearby
report path, reconciliation must preserve that exact artifact path as the
authoritative evidence source instead of re-deriving only the standard filename
from the directory.
When a linked delegated recovery reaches a terminal failure, reconciliation must
release its project-recovery lease and return the original and delegated records
to pending in the same audit pass; lease expiry is not a recovery mechanism.
Daily Task Audit's historical import must use an exact bot-owned task-family
boundary; a configured project whose name merely shares the bot identifier
prefix must remain under project recovery ownership.
Runtime Guardian must also classify target-project and external blockers as
terminal blocked findings, and reconcile stale invalid-output queue records from
later gate artifacts. Terminal WorkOrders must release their worker session
regardless of success, failure, timeout, or cancellation. Successful runs remove
bot-owned isolated execution worktrees after verified recovery archival;
failed/timeout/cancelled runs do the same after release. Newly built WorkOrders
default to zero failure retention. Explicit positive retention and retained-lease
pins remain authoritative; live/excluded owners, active turns and quarantine block
session and worktree cleanup. Existing terminal/startup/tick hooks own the process.
Supervised system gates must resolve required git executables from the current
service-safe environment at gate execution time so launch-time PATH drift does
not create false terminal orchestration failures.
System-owned git command failures during finalization, including fetch network
failures and missing git executables, must not request a supervisor revision;
they are automation/external recovery evidence, not agent-correctable code
defects.
If an isolated worktree directory disappears before normal cleanup, terminal
reconciliation must use the WorkOrder's verified source repository to remove its
exact stale Git worktree registration; a missing directory is not cleanup proof.
Worker leases whose bot-owned worktree disappeared are stale and must be
released during reconciliation. Source worktrees are never removed. The
invariant is enforced by coordinator/runtime/worktree tests rather than
notification wording alone.
Expired retained source-mode leases must also be released during startup/tick
reconciliation, independently of Git cleanup. Require a matching terminal
WorkOrder, project, path and worker/supervisor identity. Excluded work, live worker
turns, active path ownership and quarantine retain the lease. Release only the
matching record, preserving caller-owned source and the shared supervisor session;
do not start another task or recycle a supervisor merely to clear expired state.
When an isolated WorkOrder uses a bot-owned `loop/*` branch, successful or
retention-expired cleanup must treat the worktree registration and its local
branch ref as one lifecycle. Verify the source repository, expected branch, and
HEAD; preserve a verified private recovery record and independently stored Git
objects; detach the terminal worktree; compare-and-delete the exact ref; then remove
the worktree. When the directory disappeared first, the eligible terminal
WorkOrder remains the authority: prove the source registry no longer owns that
path, re-read the exact ref SHA, and compare-and-delete it rather than deleting
by name, archiving that commit first. Recovery records contain binary staged and
unstaged patches, the index, source/report bytes and modes, and symlink metadata.
Ignored reproducible dependencies/build caches are omitted, but nonignored source,
browser diagnostics and coverage evidence are retained. Never follow symlinks
outside owned paths. Archive failure or changed identity retains the workspace;
crash replay reuses verified recovery. Independent checkout removal must preserve
its unique commits outside its own Git directory before deleting that directory.
An isolated worktree created before its WorkOrder became durable has no terminal
record to drive cleanup. Reconciliation must treat it as an orphan only when no
WorkOrder resource path or worker lease references the exact state-owned path;
it must then preserve the path for the existing seven-day orphan window
and repeat the exact Git-toplevel check and recovery archive before removal. Young, referenced,
leased, and unverifiable paths remain fail-closed.

Tests route ordinary temporary fixtures into per-file sandboxes within one
Vitest-owned run root. File teardown removes each sandbox; global teardown also
removes the run root after failed imports or failed/timed-out file hooks. A hard
kill of the test runner can prevent teardown.
Fake CLI/process suites stop only known fixture children with current identity
proof before removing their roots. Test cleanup never sweeps shared temporary
directories or signals processes by a name/group guess.

Host power alignment invariant: macOS owns the decision to sleep; the bot never
forces it. `off` leaves power behavior unmanaged, `always` explicitly holds the
existing AC-only assertion, and `scheduled` releases that assertion during quiet
hours only after verifying one operator-installed fixed daily `wake` event. The
runtime reads but never mutates `pmset`; only a dedicated interactive command may
install or remove the exact managed event. Quiet hours govern admission of new
autonomous work before reservation. Do not add dynamic/frequent wakes,
`wakeorpoweron`, forced sleep, a root helper, passwordless sudo, screen/HID
presence policy, agent termination for sleep, or a parallel durable host-power
state machine. Telegram may retrieve retained updates after wake; Feishu/Lark
events missed during sleep are an accepted best-effort limitation.
Mode changes use the allowlisted, domain-validated `tcb config set
TCB_KEEP_AWAKE_MODE <off|always|scheduled>` surface and require a service restart.
Power status distinguishes schedule-not-required from missing, reports the live
power source, and treats battery operation as degraded whenever the AC-only
assertion is expected. Doctor validates the mode without prescribing a permanent
clamshell-sleep override.
The configured policy timezone remains authoritative when it differs from the
macOS host timezone. Wake inspection and installation translate the policy time
to the host wall clock and expose both values; timezone-name inequality alone is
never an admission failure, and process `TZ` overrides must not redefine the
macOS system timezone. A fixed event may be refused only when the relative
offset changes over the schedule horizon and cannot be represented faithfully.
Power history accepts a keep-awake reacquisition within the scheduled wake
correlation tolerance even when TCB starts during DarkWake before macOS records
the transition to full Wake; earlier same-cycle assertions do not satisfy it.

Resource Guardian alignment invariant: the module is an observer/protector for
host pressure, with admission before reservation as the target consumer boundary.
Task 7 ownership proof is implemented as a read-only resolver: exact process
start identity, process ancestry, and either a durable WorkOrder-linked launch
or a consistent pane/WorkOrder/lease reservation must agree before a process is
strongly attributed to the bot. Process names,
commands, pane paths, and cwd are diagnostic hints only; they never establish
bot ownership. Task 8 may reduce only revalidated bot-owned emergency load after
durable background closure and supervisor reconciliation; observe, elevated, and
critical pressure never signal processes. External, unknown, changed-instance,
and still-active processes remain protected from signals.
Task 9 dispatches at most one Resource Guardian repair only after a durable
ten-minute healthy window, from an ended bot-owned incident with durable failed
deterministic-cleanup evidence. Completed or skipped cleanup closes the incident
without agent repair. It uses the global Repair Coordinator and the configured
Runtime Guardian bot repository; queue intent is durable before delegation and
pressure relapse, unknown attribution, cooldown, retry exhaustion, or an active
repair blocks dispatch.
Emergency observe mode persists a latest-evidence proposal only; it never starts
reconciliation, cancellation, waits, or signals. Protect-mode action intent is
durable before any destructive effect and its outcome restores the 30-second
limit across restart. A failed resource action is recorded and notified as a
resource-action failure without changing the pressure circuit.
Task 10's operator surface is `tcb resource status|incidents|mode|profile`.
Generic `tcb config set` permits only the Resource Guardian enabled and tick
keys; dedicated mode/profile commands atomically persist the environment and
write the matching live override through a durable recovery journal. Every
Guardian tick resolves an interrupted two-file update before reading the live
override. Protect mode blocks until the Guardian is enabled and running. The existing sysload
diagnostic renders the Guardian view in CLI, Control, Telegram, and Lark without
adding a protocol operation or chat button. Status and bounded incident output
remain secret-free and tildeify paths.
Observe-mode proposals never consume the protect-mode action rate limit. Every
protect intent records only the revalidated process identity and durable
WorkOrder/session/lease correlation, never its command, cwd, or path; all action
failure evidence is redacted before it reaches durable incident records or
notifications.
Task 6 active consumer admission keeps active delegated task admission
authoritative before project-path lookup, worktree preparation, supervisor
reservation, WorkOrder, ledger, or worker-lease writes. Daily Task Audit,
Runtime Guardian, and Project Recovery mark their delegations as background
work. Loop Engineering gates each due target before any ledger, WorkOrder,
worker lease, or scheduler fire anchor; a resource deferral remains transient
and does not consume a retry or advance the schedule.
Runtime Guardian readiness failures are also transient admission deferrals:
they do not mark findings handled or start the repository repair cooldown. A
durable repair whose Repair Coordinator backoff is due may retry even while the
outer discovery cooldown is active.
Runtime Guardian repair admission deferrals caused by quiet hours, resource
pressure, queue capacity, or active automation are diagnostic DEBUG evidence,
not repeated WARN-level operator attention.
System Self-Heal agent-sweep admission deferrals before WorkOrder creation use
diagnostic logging and retain a durable ledger occurrence. Exact pressure,
quiet-hours and active-project ownership waits are `skipped/not-needed`; actual
preparation failures remain `failed/pending` for shared repair reconciliation.
Neither outcome certifies that the investigation executed. Do not reserve a
worker merely to record an admission wait.
Daily Task Audit keeps current-window pending repairs visible in failed and
repair-pending counts. An owned queue or transient admission wait may suppress
a duplicate operator attention card, but the domain still requires attention
while unresolved repairs remain. Closed historical failures alone are healthy.
Current-window pending repairs already owned by a non-terminal Repair Coordinator
record follow the same boundary: dashboards must keep the repair-pending count
visible for auditability, but must not label it as manual operator attention
until the queue reaches a terminal blocker or loses its automation owner.
Admission must select the current non-terminal queue record when an equivalent
historical record is already terminal. A queued Runtime Guardian delegation
persists both its WorkOrder id and delegated ledger task id on every claimed
record so terminal WorkOrder and ledger reconciliation can close the queue.
The coordinator and durable circuit are default disabled in observe mode, use the
`resource-guardian` notification source, and start after notification senders
are ready but before Runtime Guardian and Daily Task Audit. Observe mode must
keep the circuit open; only protect mode may close Guardian-owned admission.

Each role-scoped MCP server must advertise its canonical server identity during
initialization. The Home profile is `tcb-home-operator`, never `tcb-observer`,
while inherited Observer tools keep their read-only response roles.

The Runtime Overview is the canonical health-first operational snapshot. CLI,
Control, TUI, Telegram, Feishu/Lark, Observer MCP, and the Home operator skill
must project that same neutral snapshot instead of deriving independent health
rules. The full local CLI remains the administrative view; Observer MCP is the
typed read-only AI interface; Home inherits Observer status and adds controlled
send/delegation without defining another status tool. A failed collector degrades
only its runtime domain, and every presentation keeps attention, active work, and
recent outcomes bounded. Managed MCP profiles may be checked for readiness, but
the overview must not inspect private global MCP client configuration.
Terminal failed WorkOrders are current attention only while their linked daily
task ledger repair state remains open. Once reconciliation marks the matching
`autopilot:<workOrderId>` or `loop:<projectId>:<taskKind>:<scheduledAt>` ledger
record `fixed`, `not-needed`, `blocked`, `superseded`, `not-reproducible`, or
`dead-letter`, the Runtime Overview may retain the run as a recent outcome but
must not keep projecting it as unresolved WorkOrder attention.
Daily Task Audit summaries still expose non-zero terminal repair outcome counts
so "failed, 0 repair pending" never hides that failures were blocked, fixed,
superseded, completed, not needed, not reproducible, or dead-lettered.
Direct non-loop ledger outcomes follow the same projection rule: after a failed,
missing, or running-timeout task is reconciled to a closed non-blocking
`repairStatus` such as `fixed`, `not-needed`, `superseded`, or
`not-reproducible`, recent outcomes may keep the row for auditability but must
render it as passed instead of a live failure.

The Agent Capacity runtime domain is part of that same snapshot. Its durable
record contains only agent kind, authentication category, normalized capacity
state, percentages/reset timestamps already present in local usage telemetry,
probe times, and autonomous lease/start counters. It never stores credentials,
raw provider output, prompts, or personal paths. Exhausted and constrained states
produce bounded operator attention; unknown capacity degrades only this domain.

Loop schedule variation uses persisted occurrence identities and `notBefore`
windows. An offset is drawn once, survives restart, and is not prompt randomization.
Omitted scheduler settings enable a 60-minute default execution window; an
explicit `scheduler.jitter.enabled: false` preserves fixed-time operation.
Per-task `scheduleJitterMinutes` overrides the task-family maximum. A due item
deferred by occurrence time, owner activity, capacity, quiet hours, or resource
pressure does not create a WorkOrder/ledger/worker lease or consume its schedule
anchor. Agent-backed execution revalidates admission after planning and before
dispatch. User chat and user-confirmed Autopilot retain ordinary FIFO queueing;
official exhausted-capacity evidence waits rather than bypassing the provider,
but it still uses bounded lightweight probes before the known reset time so
early capacity recovery is not missed.
Managed dev supervisor shutdown cancels pending crash respawns and invalidates
in-flight reload continuations after typecheck and child-exit waits. A stopped
supervisor must never start a replacement child or schedule a reload retry;
`tests/dev-supervisor.test.ts` covers backoff, typecheck success/failure, and
child-exit success/timeout races.
Bug-fix and PR-review workers treat async/task lifecycle edits as a mandatory
risk lens: success, error, timeout, cancellation, replacement, and shutdown
paths must be traced when touched code can continue work, spawn background
tasks, hold locks, emit terminal state, or affect quota/billing from `finally`.
The local administrative projection is `tcb automation capacity status/history`;
the durable 30-day journal is bounded, secret-free, and records planning,
supersession, deferral, admission, settlement, and capacity transitions.
Capacity transition notifications translate internal telemetry reasons into
operator-facing meaning: stale or unavailable local usage telemetry is reported
as local uncertainty, not quota exhaustion, and recovery probes may refresh
stale unknown telemetry before the normal next-probe timestamp.

Promise-returning Runtime Domain collectors have a bounded wait and report a
stable `errorKind` (`read-failed` or `timeout`) without exposing the original
exception. Synchronous local stores are not falsely described as cancellable:
the expensive WorkOrder, Task Ledger, and Runtime Guardian projections use a
30-second in-memory cache so the two-second TUI refresh does not rescan disk each
time; their underlying readers remain authoritative and side-effect free.
Automation rows preserve dependency readiness and the latest durable outcome;
Daily Task Ledger terminal evidence contributes to Recent Outcomes without
duplicating Loop WorkOrder outcomes. Managed MCP profile evidence includes its
role, exposure class, descriptor freshness, and tool count. Project-declared
optional MCP counts stay in explicit project-scoped AI-tool diagnostics because
the global Dashboard has no trusted project root and must never infer one from
the process working directory.

Dashboard adapter flags describe configured channel exposure, not live transport
connectivity. The overview must not claim an adapter is healthy without durable,
cross-process connection evidence. Prompt Library similarly reports configured or
disabled today; degraded is reserved for a future authoritative failure signal and
must never be inferred by spawning or probing the MCP server during refresh.

Feishu/Lark initial connection failures that occur before the SDK exposes
connection status must enter the existing network-probed, debounced keepalive
recovery path. A still-pending initial connection remains untouched, and the
failure must not crash the Telegram path or silently disable Lark until restart.

Telegram and Lark Dashboard copy is localized through the message catalogs,
including health, domain, attention, and fleet-count labels. The terminal-only CLI
and TUI remain intentionally English operator surfaces; their copy is not a chat
locale contract. Stable product names such as WorkOrder, Runtime Guardian, and MCP
may remain untranslated in English locales, but chat must bind runtime domain codes
to the selected channel catalog rather than rendering reader labels directly.

Dashboard narrowing is one read-model operation: `--project`, `--problems`, and
bounded limits apply equally to text and JSON. TUI refreshes order busy sessions,
then stopped attention-relevant sessions, then healthy idle sessions, while
preserving selection by session identity. Chat surfaces summarize healthy
Automation Families and idle Project Sessions instead of enumerating them.

Observer and Home MCP drill-downs for Loop reports, Daily Task Audit, and Runtime
Guardian findings use read-only Control operations. MCP processes do not open the
underlying ledgers, WorkOrder artifacts, or Guardian stores themselves. Bounded
responses expose `total`, `limit`, and `truncated` whenever a collection may be
cut off.

Runtime Overview is diagnostic only. Follow-up mutation stays behind an existing
dedicated command or control tool with its own authorization and safety policy.
AI operators prefer `tcb.observer.status`, fall back to `tcb dashboard --json`,
and never reconstruct status from state files or human-formatted output.

When adding, renaming, removing, or changing a user-visible or automation-visible
feature, review this matrix in the same slice:

| Feature Area | Must Align |
| --- | --- |
| Chat command | `BOT_COMMANDS`, Telegram handler, Lark command/card action, help text, `docs/commands.md`, i18n catalogs, command tests. |
| Control button/card action | Shared action registry when available, Telegram keyboard/callback parser, Lark card/action parser, TUI when applicable, dangerous-action confirmation, parity tests. |
| CLI command | `src/cli.ts` composition plus `src/cli/*-commands.ts` family registrars, control protocol/client/server if socket-backed, `docs/cli-reference.md`, `docs/manual.md`, `docs/agents/usage-guide.md`, CLI tests. |
| User personal configuration | Safe operator command surface such as `tcb config ...`, `tcb automation ...`, setup/dedicated commands for credentials, redacted reads, allowlisted non-secret writes, `.env.example`, `docs/manual.md`, `docs/agents/usage-guide.md`, and config/CLI tests. |
| MCP tool or AI tool surface | Canonical server identity, role namespace, capability class, typed response contract, control/CLI backing path, actual enforcement layer for role/scope/permission, `docs/ai-tool-surface-governance.md`, docs/tests. |
| External skill/tool dependency | Curated capability catalog, task-family dependency metadata, approved skill registry, install/update/status CLI, doctor check, prompt fallback wording, `docs/agents/skills.md`, docs/tests. |
| Home/operator workspace | `<state-dir>/home` provisioning, `CLAUDE.md`, `AGENTS.md`, README/manifest, skill/MCP role names, control-service provenance checks, docs/tests. |
| TUI action | TUI keymap/help text, control client protocol, user docs, tests. If intentionally unsupported, document the reason. |
| Localized user-facing copy | `Messages` catalog, `SetupMessages` catalog, `UI_LANGS`, Telegram/Lark cards/keyboards/messages, CLI/TUI/help copy when user-facing, setup/onboarding copy, iconography terms, and i18n tests. |
| Notification workflow | Notification event catalog when available, `NotificationGateway`, Telegram sender, Lark sender, project-bound Lark group routing, attachment behavior, delivery evidence, Daily Task Audit visibility, tests. |
| Runtime logging and diagnosis | Shared structured logger, ingress trace context, process/session/run identifiers, secret redaction, bounded retention, retry-loop coalescing, `tcb logs` filters/summary, chat log projection, maintenance docs, logger/query tests. |
| Loop task family | Config schema, task-family governance registry, scheduler, WorkOrder builder, supervisor prompt, execution worktree policy, conflict model, system gate, report/ledger, docs, tests. |
| Workspace task | Project-level behavior plus workspace repository path policy, per-repo PR/branch policy, cross-repo verification, docs/tests proving the task is not architecture-only. |
| Repository-wide PR review | `prReview.repositories` config, GitHub account binding, durable PR review queue, per-PR lease/retry/recovery, Draft/conflict takeover and ready/merge/close decision policy, repair policy, mergeability/CI checks, switch-back, docs/tests. |
| Autopilot delegation | Chat command, control socket, Autopilot action registry, Telegram/Lark/TUI button, supervisor queue visibility, active-delegate cancellation boundaries, WorkOrder creation, conflict blocking, notification, opportunity completion when related, docs/tests. |
| Opportunity Discovery | Read-only WorkOrder, dedupe/store, readable Telegram/Lark suggestions, per-item show/discuss/dismiss actions, batch actions, Autopilot handoff, project conflict blocking, docs/tests. |
| Daily Task Audit | Active discovery, shared ledger merge including Autopilot delegation lifecycles, self-audit recursion, Repair Coordinator enqueue/consumption, final Telegram/Feishu notification, repair-status closure, docs/tests. |
| Runtime Guardian | Runtime artifact detection, including terminal `system-gate.json` rejection, evidence threshold, source/isolated worktree policy, Repair Coordinator enqueue/consumption, clean-worktree gate, cooldown, docs/tests. |
| Resource Guardian | Host pressure sampling, sustained policy, observer/protector mode, durable resource circuit, active Loop and delegated-work admission, background repair producer tagging, incident evidence, `resource-guardian` notifications, default disabled observe configuration, and startup after notification readiness. |
| Repair Coordinator | Durable pending-repair migration, deterministic classification from ledger plus run-directory supervisor/gate evidence, configured-project recovery dispatch, project conflict gating, leases, bounded retry backoff, per-item terminal reconciliation, queue visibility, docs/tests. |
| GitHub operations | Configured `githubAccount`, command-local `GH_TOKEN` from `gh auth token --user`, all `gh api/pr/run/repo` commands, security alert reads, native delete-on-merge, terminal Loop remote-branch reconciliation with exact-SHA/live-owner/durable-evidence gates, tests. |
| Worktree/session isolation | Source path validation, isolated/source/auto policy, supervisor session, worker session, lease cleanup, ordinary chat blocking, logs/artifacts, tests. |
| AI/eval behavior | Agent-backed/control-surface path only, no direct model-provider SDK/API calls, deterministic fallback, transient agent failure classification/retry boundaries, review/eval evidence, prompt governance metadata, docs/tests. |
| Governed system prompt | Prompt registry metadata, task-family coverage, allowed-action scope, stop condition, active-agent-only boundary, deterministic contract tests, `docs/prompt-governance.md`. |

GitHub account binding is mandatory for enabled project, workspace-repository,
and repository-wide PR automation. Managed command construction refuses to
create a bare `gh` command when `githubAccount` is absent, so a read-only
operation cannot mask an account mismatch until a later push, merge, or close
operation fails. Prompt and artifact text must keep token lookup as a literal
shell command; the resolved token value must never be pasted into a worker pane,
summary, log, or chat message.

Task reporting supports repair-only `--status unchanged` for existing records.
The CLI and task-report boundary require matching source/name/schedule identity
and a repair status, reject execution metadata overrides, and preserve historical
execution outcomes (including missing/timeouts). The task-report regression suite
checks preservation and rejects unknown/mismatched records. This does not replace
the supervisor's final system acceptance gate.

## Module Alignment Matrix

Use this matrix when a change touches a whole module rather than one command or
task family. It keeps the architecture map in
`docs/intelligent-automation-architecture.md` and
`docs/intelligent-automation-ascii-architecture.md` from drifting away from the
surfaces, state, logs, and tests that actually enforce the system.

| Module | Interface To Preserve | Must Align | Do Not Bypass |
| --- | --- | --- | --- |
| Operator surfaces | Telegram, Feishu/Lark, CLI, TUI, home/operator skill, `.claude` commands, and scheduler triggers are entry points into the same bot behavior. | Command/action handlers, shared action registries, control client/server paths, `BOT_COMMANDS`, i18n/help text, Home Operator workspace provisioning, `docs/manual.md`, `docs/commands.md`, `docs/tui.md`, `docs/agents/usage-guide.md`, `docs/automation-capability-matrix.md`, `docs/ai-tool-surface-governance.md`, and surface tests. | Do not create a feature that works only by injecting a private prompt or one-off script when an existing control path should own it. |
| Control and routing | Requests enter command dispatch, the per-session queue, current-project resolution, confirmation gates, or the local control socket before reaching an agent. | `src/core/command/**`, adapter handlers, control protocol/client/server, TUI callers, dangerous-action confirmation, reply-target handling, and queue/control tests. | Do not let chat, CLI, TUI, or skills invent independent routing semantics for the same action. Do not replay Telegram/Feishu chat prompts after restart; only control/WorkOrder recovery may use persisted queue restore. |
| Session runtime | Ordinary project sessions, Loop Supervisor sessions, Loop worker sessions, and Home Operator sessions have distinct responsibilities, visibility, and workspace rules. | Session naming, project/session catalog, role workspaces in `docs/agent-role-workspaces.md`, open/open-worker behavior, worker leases, idle cleanup, dashboard visibility, conflict blocking, docs, and lifecycle tests. | Do not run WorkOrders in ordinary user chat, expose reserved automation sessions as normal project choices, or start target-project workers from a generic bot-owned home that hides project-local instructions. |
| Project, session, and group model | Projects, workspaces, regular sessions, independent sessions, current-project pointers, recent projects, and Feishu/Lark project groups are one domain model. | `docs/domain/project-session-model.md`, project/session catalog, summary view, recent-project logic, group bindings, current-project state, Telegram/Lark project lists, CLI/TUI project views, i18n copy, and project/session tests. | Do not invent adapter-local vocabulary or action availability rules for project/session/group behavior. |
| Project intake and adoption | New project creation, directory browsing, recent project reopening, independent session creation, unmanaged-agent adoption, and worker opening all create or target sessions. | Path validation, directory browser, recent-project store, open/openPath/openWorker control operations, adopt service, session-path map, allowed-directory policy, docs, and adapter/CLI tests. | Do not trust callback payload paths, create sessions outside the project/session catalog, or bypass configured path and git-toplevel validation for worker/intake flows. |
| Agent runtime and transcripts | Claude and Codex profiles, start/resume commands, flavor aliases, live process detection, activity status, usage snapshots, transcripts, history, inputs, and peek are one runtime model. | Agent profiles/registry, runner base, config resolver, Claude/Codex history readers, runtime records, status install, activity snapshot, dashboard/read views, adapter commands, CLI/TUI views, and runtime tests. | Do not add Claude-only or Codex-only behavior without declaring the intentional difference and updating status/history/resume surfaces. |
| Intent modules | Loop Engineering, Autopilot, Opportunity Discovery, PR review, Daily Task Audit, Runtime Guardian, and Automation Governance Review materialize or inspect WorkOrders through the supervised platform. | Config schema, scheduler/tick logic, task-family governance registry, WorkOrder builder, task-specific supervisor policy, conflict model, notification route, report/ledger artifacts, business docs, and task-family tests. | Do not add side-channel prompts, alternate task ledgers, or feature-specific completion rules outside the WorkOrder/system-gate path. |
| Resource Guardian | Host resource pressure observer/protector and durable admission circuit; active admission gates Loop due targets before durable reservation while allowing existing work reconciliation. Task 7 ownership proof is read-only; Task 8 performs one bounded revalidated emergency load-reduction pass; Task 9 dispatches one stable bot-owned repair through the global queue; Task 10 exposes safe local status, bounded incidents, and mode/profile controls. | Sustained pressure policy, lightweight sampler, operator override, current-state and incident stores, active delegated task admission, background admission inputs, exact process-instance/ancestry/WorkOrder/lease ownership evidence, supervisor reconciliation, cooperative resource-pressure cancellation, revalidated TERM/KILL escalation, stable-recovery eligibility, global Repair Coordinator queue intent, `resource-guardian` notification events, default-disabled observe configuration, `tcb resource status|incidents|mode|profile`, allowlisted enabled/tick config, existing CLI/Control/Telegram/Lark sysload rendering, startup after notification readiness and before repair producers, and coordinator/config/alignment tests. | Do not shortcut sustain windows, close admission in observe mode, bypass active delegated or Loop admission, treat resource deferral as failure or schedule/retry consumption, infer ownership from process names, commands, pane paths, or cwd, call model-provider APIs, signal external/unknown/active or changed-instance processes, dispatch repair during pressure, without durable intent, or outside the global queue, expose a resource force option, or add a new chat button/protocol operation for Guardian control. |
| Host power and quiet hours | macOS owns the sleep decision; the bot owns an explicit keep-awake policy, one operator-installed fixed daily wake in scheduled mode, autonomous-work admission, and bounded historical evidence. | Host-power config and validated mode command, pure time policy, policy-timezone-to-host-clock conversion, explicit `tcb power` schedule management/status/history, typed low-frequency power-event journal, read-only macOS Sleep/DarkWake/Wake correlation, evidence-completeness semantics, runtime wake and power-source verification, Doctor mode diagnosis, protected-work drain, every autonomous producer's pre-reservation admission, deferred schedule semantics, service/laptop-sleep reconnect behavior, maintenance docs, and policy/producer/history contract tests. | Do not force sleep, infer historical success from current configuration, scan high-volume application logs or persist copied raw system logs for history, require policy and host timezone names to match, mutate `pmset` at runtime, overwrite a conflicting schedule, approximate a seasonally changing offset with one fixed event, add dynamic/frequent wakes, `wakeorpoweron`, root helpers, passwordless sudo, screen/HID presence emulation, prescribe permanent clamshell overrides, exit agents for sleep, consume retries/fire anchors on quiet deferral, or promise Feishu/Lark delivery while asleep. |
| WorkOrder and system gate | WorkOrder is the narrow execution contract; `system-gate.json` is the final acceptance artifact; `handoff.json` / `handoff.md` are the resumable next-round state. | WorkOrder contract types, WorkOrder planning contract, final summary parser/schema, `planReview`, revision prompt contract, transient agent failure classification, verification profile, exact target-path and worktree/branch/PR/CI/merge checks, bounded dependency assessment, notification evidence, run artifact registry, report and handoff writing, eval contract/artifact helpers when needed, and gate tests. A normal checkout with a nested `.git/` may self-repair an accidental `core.bare=true`; genuine bare repositories and all other path failures stay blocked. | Do not accept completion based only on an agent message, PR existence, or a green local command without durable gate evidence. Do not make long-running work depend on chat context alone for recovery. Do not guess a repository, mutate a genuine bare repository, or run an unbounded dependency assessment. Do not duplicate native worker-agent subagent/planner/evaluator capabilities as bot-managed service roles when prompt guidance and final-summary evidence are enough. Eval contracts may be shared modules; evaluator execution must not become a separate service role without an enforced service-owned requirement. |
| Prompt governance | Governed system prompts are repo-owned automation instructions with metadata, action scope, stop conditions, and eval expectations. | Prompt registry, Loop Supervisor prompt, task-family governance registry, task-family policy fragments, self-repair prompts, prompt contract tests, role-specific skill/tool boundaries, `docs/prompt-governance.md`, and `docs/ai-tool-surface-governance.md`. | Do not add prompt text that can edit code, create PRs, merge, or self-repair without registry metadata and deterministic coverage. |
| Capability dependency registry | Curated external skills/tools are optional or required task-family dependencies, not hidden assumptions about the operator's local environment. | `src/core/capabilities/**`, `LOOP_TASK_FAMILY_GOVERNANCE.capabilities`, `src/core/skills/**`, `tcb capabilities ...`, `tcb loop skills ...`, doctor, governed prompt fallback wording, `docs/agents/skills.md`, and capability contract tests. | Do not let a task prompt depend on an undeclared local skill, silently install third-party code, or reference a missing capability as if it is guaranteed. |
| Prompt library | User-managed prompt browsing, search, tags, retrieval, and send/discuss entry points are separate from governed automation prompts. | Prompt MCP config, promptlib client/parser/view, Telegram/Lark prompt browsers, short-id/tag resolution, disabled-state copy, `docs/manual.md`, `docs/commands.md`, and promptlib/adapter tests. | Do not treat external prompt-library content as governed repo prompt truth or mix prompt-library behavior with system-prompt eval policy. |
| Input enhancement | Voice transcription, prompt translation, recent inputs, and editable rerun drafts improve owner input before it enters the queue without changing task semantics. | Voice support/install/lang, `voice_install`, `voice_lang`, prompt-translation config/install/status, `prompt_translate`, `translate_install`, localized picker/card copy, recent-input cache, Telegram/Lark/control preparation paths, docs, and adapter/i18n tests. | Do not add an input feature on one chat surface without a fallback or documented intentional difference on the other supported surfaces. Do not translate or rewrite a prompt without preserving original-input provenance. |
| Attachments and media | User attachments, notification attachments, downloaded voice/media, cache paths, and validation rules share safety and routing expectations. | Attachment classifier/limits, Telegram/Lark media handlers, `tcb attach`, notification attachments, media cache, reply-target routing, docs, and attachment/media tests. | Do not send unvalidated local paths, bypass size/type checks, or make adapter-specific attachment semantics invisible to diagnostics. |
| Evidence and observability | Runtime Overview, logs, reports, ledgers, runtime artifacts, notification evidence, and debug commands explain what happened without reopening a worker. | Canonical health-first Runtime Overview across CLI/Control/TUI/chat/Observer MCP/Home, per-domain degradation, bounded attention/active/outcome sections, structured log fields, `tcb logs` filters, bounded `tcb loop reports list`, loop run artifact registry, notification event catalog, task audit discovery, runtime guardian evidence, dashboard/task-report views, docs, and regression tests. | Do not derive adapter-local health rules, scan private MCP client configuration, expose personal absolute paths, write new automation state that current diagnostics cannot discover, or mix unrelated historical noise into current attention. |
| Authorization and security policy | Owner allowlists, Feishu/Lark chat policy, group action policy, card signing, control socket permissions, GitHub identity, secret handling, managed-service environment isolation, agent tool hooks, and local command boundaries determine who may do what. | Telegram auth, Lark auth/chat-policy/card-signing, control socket hardening, GitHub account/token handling, the shared inherited-environment sanitizer and all launchd/systemd wrappers, Claude/Codex `PreToolUse` command guards, setup/doctor checks, security docs, and auth/security tests. | Do not add an action path that bypasses owner authorization, group policy, callback/card verification, configured GitHub identity, managed-service credential sanitization, or agent-level command interception. Do not use an empty environment allowlist that drops ordinary runtime context; trusted service paths are set after sanitization and managed configuration comes from dotenv. |
| State and configuration | Source/docs define product behavior; state/config directories hold live user configuration and runtime truth. | `TCB_STATE_DIR`, `.env` loading, state migrations, app-home/state layout, config examples, project/session bindings, install/dev scripts, `tcb config ...`, `tcb automation ...`, docs, and state/config tests. Generic config writes are allowlisted, non-secret, domain-validated before persistence, and preserve opaque string values exactly. Routine CLI, automation, setup/onboarding, and chat-preference mutations share one cross-process writer. The `LOOP_SUPERVISOR_ENABLED` dependency is command-settable and surfaced by `tcb automation status`. | Do not hardcode live project lists, user paths, schedules, GitHub accounts, or local cleanup policy in source, tests, or maintained docs. Do not make operators hand-edit state/config files for routine inspection or day-to-day enable/disable flows when a safe command can own the behavior. |
| Deployment and lifecycle | Managed prod, managed dev, foreground dev, setup/install, service controls, single-instance protection, doctor, and smoke checks keep one coherent runtime. | `install.sh`, service scripts, dev helpers, setup flows, managed `dist/` entrypoint, launchd/systemd docs, doctor/smoke checks, and lifecycle tests. | Do not add a process manager, state layout, or dev/prod mode that can run against the same state without instance and migration rules. |
| Setup, install, and onboarding | First-run setup, reconfigure, Lark onboarding, managed install, service materialization, optional dependency install, and doctor are one onboarding lifecycle. | `.env.example`, setup scripts, Lark setup/onboarding wizard, install/service scripts, optional install commands, doctor checks, install docs, and setup/install tests. | Do not introduce a required runtime option without updating setup, `.env.example`, doctor, docs, and managed-install behavior. |
| Localization and copy governance | Chat UI copy, card/button labels, setup/onboarding copy, language pickers, per-channel language settings, supported language list, fallback behavior, and catalog completeness are one product surface. | `src/core/i18n/index.ts`, `src/core/i18n/catalog/*`, `src/core/i18n/setup.ts`, `UI_LANGS`, Telegram/Lark adapters, setup scripts, CLI/TUI/help output when user-facing, `docs/domain/iconography.md`, `tests/core/i18n.test.ts`, and `tests/i18n-hardcoded-copy-contract.test.ts`. | Do not add user-visible copy in adapters, CLI/TUI, setup, cards, notifications, or docs examples without either routing through `Messages`/`SetupMessages` or documenting why it is intentionally nonlocalized. |
| UI vocabulary and iconography | Product terms, semantic icons, tone labels, and shared visual meanings are user-facing domain contracts. | `docs/domain/iconography.md`, `src/shared/ui/icons.ts`, project summary view, action registries, i18n catalogs for localized labels, Telegram/Lark cards/keyboards, docs, and copy/icon tests. | Do not hardcode reusable icons or introduce competing terms such as free project vs independent session in adapters. |
| Quality and release gates | Local and remote gates define when code-changing work is ready to trust. | `pnpm verify:local`, pre-push hook, CI workflows, typecheck, tests, coverage, dependency graph, lint, smoke, audit, docs-contract tests, and maintenance docs. | Do not weaken gates for unattended automation; if a gate is too noisy, fix the gate or document a bounded skip with evidence. |

## Drift Audit Checklist

Run this checklist before claiming an automation or cross-surface feature is
complete:

1. Name the canonical module and source of truth.
2. List every user/control surface that should expose it: CLI, TUI, Telegram,
   Feishu/Lark, control socket, home/operator skill, scheduled config.
   Update `docs/automation-capability-matrix.md` when the support shape changes.
3. State any intentional surface difference and the user-facing fallback.
4. Confirm docs mention the feature in the right layer and do not duplicate a
   stale older design.
5. If the feature changes user personal configuration, confirm routine
   inspection and mutation have a command-backed path, secrets are redacted on
   read, generic writes are allowlisted and non-secret, and any unsupported
   config change has a clear setup/dedicated-command fallback.
6. Confirm new or changed user-facing copy is routed through the right
   localization surface: `Messages` for chat/cards/buttons, `SetupMessages` for
   setup/onboarding, docs for prose, or an explicit nonlocalized exception.
7. Confirm generated or installed skills point to the current docs instead of
   copying outdated behavior.
8. Add or update a contract test for every mechanical alignment rule that can
   drift.
9. For governed system prompts, update `docs/prompt-governance.md`, prompt
   metadata, and deterministic prompt contract tests in the same slice.
10. For task-family prompts that mention native subagents, parallel exploration,
   planner, or evaluator behavior, confirm that behavior stays worker-internal
   and that the final artifact records synthesized evidence, uncertainty, and
   verification in `reviewGate.evidence` rather than raw child-session state.
11. For code-changing automation prompts, confirm they guide the worker through
    Explore, Plan, Code, Verify, Review, and Record, including how failures
    become regression tests, evals, monitors, traces, checklists, or docs when
    applicable. Preserve WorkOrder acceptance targets as passed, blocked, or
    deferred evidence, and keep capability evals non-blocking until they
    graduate into stable regression gates.
12. For code-changing automation, prove conflict handling, worktree/session
    isolation, GitHub account binding, verification gates, final notification,
    and audit visibility.
13. For notification features, prove Telegram and Feishu/Lark capability parity,
    prove Lark project-bound group routing when a session is known, and prove
    durable per-channel suppression does not hide failed delivery or an
    actionable state change. Bot-owned copy must remain concise; diagnostic
    identifiers belong in structured evidence rather than routine chat text.
14. For runtime logging, prove sensitive structured values are redacted, record
    size and archive retention are bounded, polling noise stays at `DEBUG`, and
    repeated transient failures preserve first-failure plus terminal/recovery
    evidence without one WARN/ERROR per retry.
15. Mark historical documents as historical when they no longer describe current
    behavior.

If an item cannot be aligned in the same slice, document the gap with an owner,
reason, and follow-up test or issue. Do not leave silent drift.

## Enforced Alignment Contracts

The following lists are intentionally explicit because
`tests/alignment-governance-contract.test.ts` treats them as documentation
anchors. When source registries gain or remove an item, update the registry,
docs, and focused contract tests in the same slice.

WorkOrder task kinds:

- `architecture`
- `workspace-architecture`
- `bug-fix`
- `test-coverage`
- `security-maintenance`
- `harness-auto`
- `opportunity-discovery`
- `automation-governance-review`
- `pull-request-review`
- `repository-pull-request-review`
- `active-delegated-task`

Bot-owned notification sources:

- `autopilot-delegate`
- `daily-audit`
- `daily-task-audit`
- `long-task-monitor`
- `loop-engineering`
- `opportunity-discovery`
- `resource-guardian`
- `runtime-guardian`
- `tmux-claude-bot`

Autopilot completion notifications must distinguish a supervisor execution
failure from a completed supervisor run rejected by a system acceptance gate.
The latter must identify the acceptance failure and must not claim that the
delegated work itself did not complete.

Notification alignment invariant: interactive results and explicit operator
notifications remain always-send; successful autonomous work and expected
environment state remain in observability surfaces. Daily Task Audit all-clear,
ordinary battery operation, Resource Guardian elevated/intermediate sampling,
and domain-owned supervisor sessions are silent. Actionable power failures are
bounded by quiet-cycle identity; critical/emergency resource pressure, terminal
sampling safety loss, action failure, capacity exhaustion, and paired recovery
use durable state-change delivery. One crash identity routes through one owner
channel with fallback rather than independent adapter alerts.

Live operator configuration examples must stay synthetic. Maintained docs and
source must not contain real operator home paths, GitHub accounts, active
project lists, cleanup policy, or schedule settings copied from a running local
installation.

## Known Alignment Gaps To Investigate

### Active delegation checkpoint boundary

Single-repository active delegation checkpoint instructions must remain identical
across initial, revision and finalization prompts. The producer is the existing
agent; consumers are the strict handoff reader and system acceptance gate. The
artifact catalog owns `iteration-checkpoint.json`, `checkpoint-required.json`
and `delegation-budget.json`; all are internal run state, not configuration.

The full WorkOrder hash and complete acceptance-item list bind recovery context
to its authorized task. Before existing Git/PR mutations, the system checks
required item completion and independently reads repository toplevel, HEAD and
cleanliness. Once observed, deleting a checkpoint cannot bypass acceptance.
Reported test commands are never executed; behavioral evidence remains
agent-reported and cannot claim system provenance. A fully reported checkpoint
must also match a passed `system-command` verification artifact for the same
WorkOrder, contract hash and repository revision before final checkpoint
acceptance can pass. Active delegation must preserve the matched project's eval
and assessment policies when it materializes the WorkOrder. A deterministic
`eval.command` is the preferred verifier; when eval is agent-only, the system
reruns `assessment.command` against the clean final revision and requires its
finite score to meet `eval.minScore` or, when absent, the WorkOrder target.
Durable verification readers require the complete command hash, output hash,
exit status, failure list, score and timestamps, and the command hash must match
the WorkOrder policy; a partial or foreign-command record fails closed. Agent
output remains advisory and does not itself satisfy provenance. Workspace and
other task-family rollouts need their own contract tests.

The shared supervised runner owns durable deadline and revision reservations for
both scheduled and recovered execution, including Autopilot callers. It writes
before dispatch and never expands an established limit. Budget rejection disables
final-summary transport recovery. Cancellation fences late responses before any
finalization/retry. Existing WorkOrder serialization and session isolation remain
the execution owners; state files do not introduce a separate scheduler or lease.

`tests/loop/iteration-checkpoint.test.ts` covers prompt parity, partial progress,
timeout handoff, invalid/foreign input, provenance, real-repository acceptance,
system-command verification binding and deletion downgrade prevention.
`tests/loop/work-order.test.ts` covers active-delegation inheritance of the
configured project eval policy.
`tests/loop/delegation-budget.test.ts` covers
resumed deadlines, reset caller counters, corrupt state, final-summary bypass
and late cancellation. Existing handoff and runner tests preserve compatibility
for absent legacy checkpoints and other task families.

Partial continuation runs inside the shared prompt sequence before finalization.
It repeats the same prompt/session without another context reset only for a
fresh, contract-valid checkpoint with pending work and no blocked items. All
scheduled, readiness-retry, recovered-revision and Autopilot call sites must
provide their existing Git adapter: the decision checks configured toplevel,
HEAD and reported dirty state. No checkpoint command text is executable input.
The budget persists `continuationsUsed` and `lastContinuationSequence` before
dispatch, with zero defaults for old version-1 records. The cap is `maxRounds - 1`
additional partial turns across initial/revision sequences, separate from gate
revision attempts and sharing the same nonrenewable deadline. Consuming a
checkpoint establishes sticky acceptance without overwriting invalid state.

`tests/loop/delegation-continuation.test.ts` covers repeated prompt/session,
no repeated reset, blocked/invalid/stale/unchanged progress, wrong repositories,
missing adapters, cross-sequence budget exhaustion, replay after restoration,
corrupt requirement records, cancellation, deadlines, legacy fallback and
explicit terminal outcomes. Sequence advances remain agent-reported; independent
behavioral verification for final checkpoint acceptance is bound to
system-command artifacts; broader external-wait scheduling remains separate work.

Freshness-aware summary parsing is shared by active delegation dispatch,
revision, continuation/finalization and synchronous/asynchronous transport
recovery. The runner captures the pre-dispatch file version and excludes it from
that invocation's completion evidence. A current response or rewritten regular
file still passes through the existing summary contract and system gates.
`tests/loop/delegation-continuation.test.ts` covers old summaries during partial
revision, failure/timeout recovery, identical atomic rewrite and invalid fresh
artifacts.

Managed active-delegation queue entries persist an attempt ID and append-only
prepared/started/settled records. Both live and restored queue probes use the
persisted freshness exclusion. Restoration validates the contract, prompt and
session, claims prepared attempts once, retains started/invalid attempts for
reconciliation and drops settled attempts from replay. Regression coverage lives
in `tests/loop/delegation-attempt.test.ts`. Append-only `first.json`/`next.json`
reservations serialize different attempt IDs before context reset or lease
changes. Start and pre-start cancellation share an exclusive decision record;
unclaimed restored callbacks cannot settle a started turn. Ownership failures
must disable summary recovery through the shared runner. Cross-process tests
cover initial/successor reservations and start/cancellation races. Records remain
transport evidence; surviving-worker reconciliation, interrupted reservations,
legacy-history migration, restored budgets, report-publication crash windows and
other task families remain open in
`docs/future/ralph-roadmap-progress.md`. This is not a completed crash-recovery
protocol.

For journaled delegations, restored queue callbacks must not directly publish
reports or backlog entries. The shared reconciliation controller consumes the
current settled attempt's frozen summary and invokes the normal system gate
before publication. Registry classification retains unsettled/invalid ownership
and recognizes settled stdout-only evidence, including recoverable failed state.
Mutable final files cannot replace failed, cancelled or corrupt frozen evidence.
`tests/loop/supervisor-reconcile.test.ts` covers this acceptance path, pending
checkpoint rejection, lost callbacks and repeated reconciliation. Legacy queues
without attempt IDs still require a separate rollout; publication transaction
and concurrent acceptance ownership remain open.

### Workspace recovery

Configured workspace recovery uses the existing multi-repository WorkOrder
path described in Workspace Recovery Acceptance below. Project Recovery verifies
every member Git root and carries the configured workspace identity through
Autopilot; it never requires the non-Git coordination root to be a repository or
silently chooses one member. Member verification and dispatch regressions live in
`tests/tasks/project-recovery-service.test.ts` and
`tests/tasks/project-recovery-dispatch.test.ts`. Existing workspace schedules
remain due through admission deferrals; historical retry exhaustion does not
prove that the workspace adapter is missing.

When a new gap is found, add it here with the affected surfaces, why it cannot
be completed in the current slice, and the test or runtime evidence needed to
close it. Do not leave silent drift in source, docs, skills, commands, or chat
surfaces.

## Workspace Recovery Acceptance

Project Recovery must validate every configured workspace member repository, not
the workspace coordination root. Missing members fail closed. Recovery dispatch
passes the configured workspace identity to Autopilot, which reloads and binds that
identity to the recorded target root before creating a WorkOrder. The existing
workspace builder owns per-repository agent, worktree isolation, branch and PR
policies; the active-delegation requirement must preserve those policies and keep
the coordination root read-only. Both admission checks and durable recovery links
remain in the existing Autopilot path. Concurrent starts reserve the root and all
member paths; conflicts include isolated members' source paths, while ordinary
source-session chat retains its existing isolation exception.

Verification must exercise two real Git repositories under a non-Git parent,
invalid identity/root rejection, member verification failures, and preservation
of repository policies in the generated supervisor prompt. A recovery is complete
only after the ordinary supervisor and system gates accept its terminal evidence.

Self-heal reconciliation evaluates source occurrences individually after queue
deduplication. A completed investigation may close existing unresolved deferral
backlog, including occurrences older than its log lookback, but never occurrences
created after its scheduled start. Mixed queues retain newer occurrences as pending
without reopening independently verified older repairs. Generic delegated-success
closure must defer to this policy. If a historical delegation ledger entry expired,
its retained, identity-matched WorkOrder and accepted completed system gate still
allow reconciliation of linked automatic false closures. Another active delegation
retains ownership of its queue.

Missing schedule occurrences retain their retryable execution evidence even when a
prior configuration check replaced their summary. The audit reconsiders the exact
unavailable-target classification after configuration repair and validates the
current target again. Explicit owner decisions, external waits, terminal recovery
closures and retry exhaustion remain authoritative; missing status does not waive
them. Tests cover the audit entry point and non-Git workspace parent recovery.
System acceptance executes configured deterministic evaluation commands independently and records revision-bound evidence; supervisor summaries remain advisory for that gate. Each artifact includes command and output hashes for replay auditing.
Post-command repository root, HEAD, and status observations must succeed before
acceptance. Artifacts record the system verdict and failure reasons, including
command exit errors and score rejection, rather than copying command-reported success.
Partial continuation shares durable content-replay rejection across initial and
revision execution. Sequence-only changes, reworded next actions and reordered
evidence must not bypass it. Preserve consumed `continuation-evidence/` claims
during restoration; an interrupted claim blocks replay without accepting a final
summary. This report-level guard does not replace independent acceptance gates.
Live and restored journaled supervisor completion probes both require a valid
current summary. A bare completion marker or pre-attempt summary cannot finish
the queue item; restoration retains the same attempt identity and freshness fence.


## Optional External Task Delegation

The canonical implementation selectors are `project.execution.architecture`,
`project.execution.bugFix`, `project.execution.testCoverage` and `project.execution.securityMaintenance`, copied only into
the matching standalone single-project WorkOrder. Missing configuration and
`kind: native` retain native behavior independently per family;
`kind: ralphworks` is explicit external execution opt-in and requires
`runner.kind: agent-supervised` plus `execution.agent: true`.
`src/core/loop/task-implementation.ts` owns family metadata;
`src/core/loop/ralph-task.ts` exposes `hasRalphTask`, `executeRalphTask` and
`readRalphTaskEvidence` for public CLI composition and receipt
validation; `ralph-process.ts` owns bounded process stop with identity-checked
descendants. The existing supervisor runner, admission, worktree, lease, review,
GitHub and system acceptance paths remain owners. No provider client or copied
method/skill is permitted in the bot.

Configuration inspection/mutation uses `tcb loop architecture get|set`,
`tcb loop bugfix get|set`, `tcb loop test-coverage get|set` or `tcb loop security-maintenance get|set`; params are redacted,
credential-like names rejected, and runtime contents never read. Invalid family
or selection writes are rejected without changing the file. Shared quarantine
list/release commands are available under all four CLI prefixes.
Chat, TUI, Observer MCP and installed operator skills intentionally use existing
report/task views and the documented CLI fallback. All workspace tasks,
harness-auto (including its selected subtasks), active delegation and other
families remain native. Maintain this difference in the capability matrix.

Default profiles are `builtin:architecture`, `builtin:bugfix`,
`builtin:test-coverage` and `builtin:security-maintenance`. Builtin bug-fix policy supplies `mode: discover` and
`maxFixes` from `maxBugsPerRound`; builtin coverage policy supplies
`targetCoverage`, `includeIntegration` and `includeE2E`. Custom profiles remain
opaque, while task prompts and required reports retain caller policy. Builtin
security policy supplies `allowDependencyUpdates`, `allowConfigHardening` and
`allowStaticAnalysisFixes`; tasks retain both risk thresholds, rounds, prompt and
cleanup policy. Risk dispatch stays bot-owned; `maxFixes` stays profile-owned. Required
family reports are `ARCHITECTURE_REPORT.md`, `BUGFIX_REPORT.md`,
`COVERAGE_REPORT.md` and `SECURITY_REPORT.md`; none substitutes for native review or system acceptance.

The generated task preserves the original goal, task-specific prompt and caller
acceptance criteria while defining the external implementation phase explicitly.
It requires bounded implementation, required local verification and the family
report. Native review, final system acceptance, commits and PR delivery are
bot-owned downstream work; their pending status alone does not prevent an
external completion request. Local requirements, thresholds and limits remain
binding, including when planning criteria mention downstream delivery. Missing
or failed local verification and plan/report evidence still block completion;
skipped assessments and null scores cannot become measured success. Scheduled
checks and output validation retain their independent post-return gates.
Captured task/CLI and receipt tests enforce this boundary for all four families;
prompt tests do not establish live-model compliance.

External receipt success is transport evidence. Native finalization may review,
verify and perform existing policy-bound Git delivery but must not implement,
resync/reset, rerun RalphWorks or fall back. Missing plan/score evidence blocks
rather than becoming a synthetic `planReview` pass. The system gate checks
durable receipt/task/archive/output identity before existing deterministic
acceptance. External review has a review-only workflow and launches long checks
early while inspecting the fixed source. Only an assessment command identical
to an explicitly configured eval command is delegated to the production gate;
distinct or assessment-only commands still run during review. Existing passing
logs retain their implementation provenance, and a pending production gate is
never reported as passed. This avoids redundant execution without changing
acceptance, the native path, or the original deadline.
For a supervisor readiness failure after accepted external execution, recovery
retries only native review in the same runner invocation, at most once. Receipt
integrity and process quarantine are checked before and after recovery. The
service carries one absolute deadline through that recovery and system-gate
review revisions; an expired deadline cannot start another review or recover a
late success summary. Native readiness recovery retains its existing behavior.
The deadline bounds admission, retries and acceptance, rather than forcibly
interrupting every operation. A synchronous command adapter may finish after
expiry, but its late result is rejected. Existing supervisor ensure/restart
callbacks do not expose cancellation; if one is already running, it may finish,
but no review retry is dispatched after cancellation or deadline expiry.
Ralph review uses concise schema-valid summaries: omit optional planning review
without a planning contract; required flags stay boolean and measured claims
retain evidence. Exact commands and outputs remain in referenced artifacts rather
than repeated large file lists. Strict parsing and production acceptance remain
authoritative, including pending gate and failed-check behavior.
Replays of a reserved external execution fail closed. Existing
`.ralph` state is never deleted; newly owned state is archived only after child
shutdown. Process-ownership uncertainty requires retaining execution ownership
for reconciliation; it does not authorize cleanup or reuse.

Contract coverage: `tests/loop/config.test.ts`, `architecture-command.test.ts`,
`architecture-cli.test.ts`, external task adapter tests, `ralph-process.test.ts`,
`supervised-runner.test.ts` and `work-order.test.ts` cover native defaults,
configuration, work-order snapshots, process lifecycle, wrong/stale/tampered
receipts, evidence provenance and review-only routing. Capability comparisons
must retain existing system gates and report actual native versus composed
quality, duration, cost and failures; fake transports are protocol tests only.


External lifecycle quarantine is durable before launch, independent of retained
worker lease TTL, and reserves both source and execution paths after restart.
Missing/invalid receipts and typed process-proof failures keep the hold. Only a
validated compatible terminal receipt with stopped observed children clears it
automatically; explicit operator release additionally rechecks stored process
identities. Preparation/admission and worktree cleanup consult the same registry.
This cooperative host transport does not claim to contain arbitrary daemonization.
Ownership snapshot errors distinguish process-probe failures from failures in the
ownership-persistence callback. Preserve the first typed ownership failure through
stop/finalization, including sanitized error name/code, killed flag, signal and
stage elapsed milliseconds. Do not retain raw error messages, causes, commands,
stdout/stderr or paths in these diagnostics. Execution monitoring may retry a
confirmed identity-process timeout once consecutively, including recovery crossing
successful CLI close. Confirmation requires the monitoring probe's own five-second
timer's exact abort cause and helper close, represented
by `ResourceProcessProbeTimeoutError` with `ETIMEDOUT`; an observed exit signal
or elapsed/killed error shape alone never proves timeout ownership. The eight-MiB
output cap and close-before-settlement boundary remain. A helper still live 250 ms
after its timeout receives KILL through its original handle; an earlier maxBuffer
failure retains its original cause. A fresh successful probe and required ownership persistence reset
that budget; no stale snapshot proves recovery. The bounded process result keeps
a retry count and last sanitized timeout diagnostic; an existing structured
logger warning exposes each allowed retry with only those safe fields. Parser, non-timeout probe,
persistence and stop-cleanup failures remain fail-closed. Final recovery retains
the same single-flight probe and consecutive-timeout allowance.
Retry respects cancellation, child exit and the original execution deadline; it
does not extend probe timeouts, release quarantine or relax stop verification.
`tests/loop/execution-quarantine.test.ts` covers permanent path reservation and
cleanup refusal; the external fixture covers fast-detach with no receipt.


Verified stop outcomes return lifecycle proof separately from process exit status.
Cancellation receipt reconciliation is read-only: it preserves raw receipt
status, archives the run and clears a hold only after matching terminal evidence
and known child shutdown. Bot cancellation wins over a late completed receipt;
no native finalization/delivery is permitted. Missing/foreign/invalid receipts or
uncertain process proof remain quarantined. The artifact catalog owns the
`architecture-execution` folder for architecture and `external-execution` for
bug-fix and test-coverage, including accepted versus reconciled-stop records.


## Optional External PR Review Passes

Project `pullRequestReview.reviewer` and repository-review `reviewer` selectors
independently opt immutable PR passes into the public RalphWorks CLI. Native is
the default; workspace opt-in is rejected. `tcb loop pr-review get|set` provides
redacted, validated project/repository configuration, and `tcb loop pr-review pass`
executes one repository/number/base/head-bound pass within the stored deadline.
The bot binds `CODE_REVIEW.json` and receipts to the diff and retains native
candidate discovery, repair, consecutive-pass counting, CI, mergeability and
GitHub delivery. Findings/incomplete results never approve. Revision changes
invalidate old passes; external failures block without fallback. Every decision
records `reviewedHeadSha`, and the independent bot gate validates clean passes
before accepting approval or merge. External review does not authorize source
mutation, provider integration, edited evidence or a new deadline. Existing
native prompts remain unchanged when the reviewer selector is absent.

Each external pass checks out a fresh detached candidate snapshot. A candidate
that already contains `CODE_REVIEW.json`, including a symbolic link, is rejected
before the reviewer starts. Remove the reserved report from the candidate or
explicitly select native review; the adapter never overwrites it.

Persist each immutable snapshot WorkOrder before cloning so preparation failures
remain attributable. Review snapshots stay live until their parent has a durable
terminal state and system gate; new passes on a terminal parent are rejected.
Existing startup/tick resource reconciliation applies the parent's failure
retention, archives verified Git history/index/file evidence, and removes only
the exact owned `pr-reviews/<number>/<UUID>/worktree` leaf. The main execution
checkout may already be absent. Keep pass/receipt/state artifacts and a verified
report copy, with a cleanup receipt referencing shared recovery storage.
The execution-worktree ownership allowlist remains unchanged. Active locks,
worker turns, retained leases, quarantine, mismatched identities, live same-user
open-file/cwd references and unavailable process proof all retain the snapshot.
Archive or final identity verification failures retain it for a later normal
reconciliation attempt. No independent age-based sweep owns review artifacts.
Only the 256-tip archive limit suppresses repeated archival and warnings for
that review snapshot for 15 minutes. The process tracks at most 256 paths.
Restart or eviction allows a fresh attempt with all ownership checks intact.

Native system verification and external task preflight/host checks share the same explicit WorkOrder environment. The bot overlays task identity, the isolated project path, bot root, target score and round limit on the inherited subprocess environment without modifying global environment variables or rewriting configured checks.

External task acceptance commands carry the remaining WorkOrder deadline. The synchronous shell boundary uses a separate watchdog to stop its shell process group on timeout or output overflow before returning; native invocations without an explicit budget retain their existing behavior.

## Managed reset recovery evidence

A managed reset input-surface refusal or reset-readiness deadline happens before
submission of the WorkOrder prompt. The shared transient classifier exposes these
as agent-runtime readiness failures, and project recovery preserves the original
error when reconsidering a generic accepted-blocked aggregate closure. Recovery
re-enters the existing bounded investigation and dispatch path; it must recheck
the current composer, live identity and lease before input. It never discards
pending input or relaxes reset, completion, ownership or retry-budget gates.
Unsafe ownership or uncertain-completion evidence still blocks recovery.
`tests/tasks/project-recovery-original-closure.test.ts` covers repeated
reconciliation, admission deferral, mixed unsafe evidence and exhausted attempts;
`tests/agents/transient-failure.test.ts` covers readiness classification.

## Managed Codex Turn Evidence

Startup update-menu handling uses only the current complete known menu: Escape
when the footer offers skip, or a proven legacy selection of temporary Skip.
Unknown selection/footer evidence cannot authorize Enter.
The known `Release notes: https://github.com/openai/codex/releases/latest`
row is allowed only directly after the update heading; it does not alter the
skip-only control policy. Unknown expanded-menu metadata blocks readiness and
cannot authorize keys. Historical menus below which current input appears remain
inactive. After observing an update gate, readiness requires a fresh current
composer; stable boot text and historical
chevrons cannot satisfy the fallback. Normal input waits do not auto-confirm
update or trust gates. The existing pending-input and live-identity checks still
authorize managed submission separately.

Managed system prompts with a completion contract and active owned reserved
loop-worker sends (regardless of origin or doneProbe) bind to the exact live rollout
path, session identity, pre-submit byte cursor, fresh root task start, and exact
USER text. Once the exact prompt binds an active root, subsequent USER context
updates or steering within that same root preserve the binding and accumulated
output. A new root task start resets it; a USER arriving after a terminal event
still invalidates that earlier terminal. A root without the initial exact prompt
match remains unbound. Only that root turn's typed completion can return its reply; a typed
abort is failure. Child events, fuzzy reply matches, inherited history, pane
stability, and final-looking prose cannot complete a managed turn. Incremental
reads and startup readiness waits are bounded. Explicit fresh resolver calls bypass
process/pane/transcript caches at submission, terminal acceptance and stop
boundaries; normal polls reuse the bound file without repeated process probes.
Incomplete or malformed records cannot establish idle readiness, and unread
records cannot authorize an interrupt. Missing or changed live identity
fails closed; ordinary sessions and other agent profiles retain their existing
completion path.

The real elapsed deadline cannot be extended by instant pane polls. Expiry never
accepts a late reply; a scoped interrupt requires fresh proof of the owned turn,
then a bounded terminal stop proof using the existing readiness budget. Foreign
or unavailable identity is not signalled. An unresolved live root blocks another
managed submission. Active worker and supervisor input ownership joins matching live
WorkOrder state (run, project, schedule and session) and explicit worker/path
to its active supervisor lease, and is revalidated before writes, terminal
acceptance and interruption. A reserved prefix alone grants no ownership;
retained, missing or foreign leases cannot authorize input or a scoped stop.
Terminal state, stale reservations and expired deadlines cannot authorize input.
An earlier valid summary does not revoke an admitted revision's live authority;
recovery registry partitions remain unchanged and do not grant input ownership.
Every supervised dispatch, including native revisions, provider retries,
continuations and finalization, excludes the final-summary file version present
before that dispatch. Queue adapters report pending consumption before readiness
or reset waits; pending failures and timeouts cannot recover summary evidence.
That file-evidence restriction does not veto the existing single review-only
readiness retry after accepted external execution. Explicit authority/receipt
vetoes, cancellation, quarantine and the original deadline still block retry.
Successful consumption captures one snapshot after ownership and claim checks,
shared by the queue completion probe and runner settlement. Late readiness after
cancellation cannot consume work, rewrite state or change returned evidence.
An unchanged earlier file cannot turn a dispatch failure into completion; a
newly written current summary can still recover truncated or failed transport.
Delegated attempts persist the consumption snapshot on their existing started
event; settlement and restart reads use that snapshot even when the caller holds
an older preparation object. Older started events without the optional field
retain their preparation snapshot. Ownership and historical recovery partitions
retain their existing contracts.
Existing queued cancellation semantics remain unchanged.
Automation reset checks the composer before any confirmation Enter and rejects
transcript browsing, queued inputs, unreadable capture, or unrelated pending text.

An active-owned Codex automation clear uses a fresh native lifecycle instead of
`/clear`: verify the existing process and composer, stop it, observe exact absence,
revalidate ownership, then start through the central dispatcher. Initial identity,
exit confirmation and startup share the existing readiness deadline. Foreign or
unavailable identity, a still-live old process and lost ownership fail closed.
Owned stop pins the pane/server and revalidates exact native identity and
ownership at each input boundary, including after the interrupt settle wait.
Each tmux subprocess uses its remaining deadline as a cancelling timeout;
read-only identity timeouts cannot continue into late writes. Verified absence
after Ctrl-C skips `/exit`. Ordinary exit and terminal-mode cleanup are unchanged
and are not used by the owned stop.
The reset itself issues no bootstrap grant; the dispatcher retains its existing
absent-to-fresh grant rule. Ordinary user clears, Claude resets and compaction
keep their slash-command behavior. Dispatch seam tests cover reused supervisors
and workers through fresh rollout binding, as well as input, ownership and exit
failures.

Fresh Codex startup can defer creating a rollout until the first prompt. Only a
central dispatcher-confirmed absent-to-fresh direct interactive Codex start may
issue an in-memory, single-use native-PID launch grant. Active managed ownership,
clean input and unchanged fresh process identity are required before consuming
it immediately before the first write. No-op starts issue no new grant; resume,
adoption and unknown custom commands never grant bootstrap. Cancelled delivery claims do not consume
it; an uncertain write does, without restoration. Any ordinary first submission
or observed existing rollout discards an unused grant. Post-submit binding uses
only the same native process's open file, fresh session metadata, root task start
and exact USER record; no cwd fallback. Never-managed manual loop workers retain
the ordinary completion path and gain no automatic interrupt authority.

External task execution transitions the matching WorkOrder from dispatching to
existing in-flight state at its durable reservation/quarantine boundary, before
preflight. The start claim requires the current run/session/path, active
supervisor lease, existing in-process supervisor reservation and original
unexpired deadline. Reconciliation recognizes that live external ownership even
when the native queue and UI are idle, using existing resource exclusions.
Unconsumed dispatch retains its five-minute grace; restart loses the transient
reservation and does not waive quarantine/no-replay checks. Native review is a
continuation under the remaining original deadline. A late external result
cannot enqueue native work or overwrite an already terminal WorkOrder.

A configured preflight failure before external CLI invocation records a private
`preflight-failure.json`: command index/count/hash, exit status or stop reason,
verified-stop facts, and at most 4096 redacted characters per output stream.
The thrown error includes only index, status/reason and artifact filename.
Only a resolved process result, after the existing closure/descendant proof,
authorizes the separate prelaunch quarantine release. Cancellation/timeout
keeps its typed outcome and never claims receipt validation. Rejected lifecycle
claims, ownership uncertainty and all post-launch receipt requirements remain
unchanged. Reservation/diagnostic evidence and other WorkOrder quarantines are
preserved; ordinary failure retention remains responsible for cleanup.

The original external execution deadline is persisted once as optional `deadlineAt` on the existing WorkOrder state and retained across native queue and revision transitions. Live external ownership requires matching durable run, project, scheduled time, supervisor session, active worker lease, and the current process reservation. Reconciliation retains that owner across legacy age partitions only until its original deadline; unconsumed dispatches still expire after five minutes. Native enqueue checks that authority after asynchronous readiness and context reset, at queue consumption, and before state writes. A terminal external failure is not revived by a late summary or restored queue entry. After a bot restart, an external continuation with lost process-local ownership is discarded while execution quarantine remains available for reconciliation; ordinary native queue restoration is unchanged.

Fresh managed Codex startup registers its first-submission grant only after a proven absent process becomes an exact native PID under a trusted direct start command. Process discovery uses the existing startup readiness deadline, including identity probes; UI readiness alone is not process identity. An unused grant survives an idempotent start only while the same exact PID still has no rollout open. Prompt attempts and lifecycle replacement invalidate pending registration as well as issued grants, so delayed discovery cannot recreate first-submission authority. Registration diagnostics report only a stable reason, native PID, and elapsed time; unavailable or ambiguous identity never permits adoption or a cwd-based transcript fallback.

Concurrent starts for the same trusted session and command share the original pending startup completion. A different command waits, then revalidates its own intent without extending its original deadline. The absolute readiness horizon also bounds routing and the owned launch readiness wait; deadline checks precede launch keys and reject late readiness observations or confirmation actions. Existing start callers without an explicit deadline retain their ordinary behavior.

External process ownership uses one shared logical snapshot and one consecutive recovery attempt for a confirmed probe-owned timeout, including a timeout that crosses successful CLI close. Normal completion still requires a fresh successful probe and required ownership persistence within the original execution deadline; a completed external receipt alone cannot authorize native handoff. Stop/cancellation/deadline verification never retries and must finish before settlement, including when it begins during final recovery. Parser, persistence, untyped failures and a second consecutive timeout remain fail-closed; the five-second monitoring timeout, eight-MiB output limit, 100 ms polling delay and quarantine policy remain. Lifecycle snapshots contain only PID, PPID, PGID and start time; they reject any malformed or duplicate nonempty row. Resource Guardian keeps its existing full telemetry layout. Smaller identity output is not proof that intermittent host latency is cured.

The first stop request starts a 3.25-second total proof budget. With healthy ownership it drains any existing scan, then captures and persists a fresh census before signalling observed children and the original live root handle. A 250 ms capture bound prevents a blocked scan from delaying TERM; failure or expiry permanently latches ownership uncertainty before requesting root shutdown. A late census cannot clear that failure or outrun an overdue timer callback. Initiating ownership failures request TERM immediately. One idempotent root-stop operation starts an independent 1.25-second force timer from actual TERM, allowing the compatible CLI's one-second detached-worker escalation without resetting or extending the total budget.

Root exit and stream closure are distinct; an exited root cannot be adopted or signalled again by PID/group. Each successful table must remain in the same exit/close lifecycle phase from probe start to interpretation. A crossed table supplies neither positive ownership nor negative group evidence; the shared logical scan refreshes serially before final proof. There are at most two lifecycle transitions, and settlement/stop-deadline fences precede refresh. Errors are never refreshed by this rule, so typed failures and the existing consecutive-timeout retry allowance remain unchanged. Only a fresh exact identity match authorizes descendant signals, and persisted identities are never a signal cache. Fresh unknown rows in the launched root's group prevent successful stop proof, including children born after the census; this conservative group check never proves ownership or authorizes a signal, and group reuse may conservatively retain quarantine. New stop probes use the remaining stop budget; an already running helper retains its own timeout and close-before-retry boundary. Late completion after settlement cannot persist identities, restart tracking or establish successful stop proof. Cleanup failure keeps the first ownership error and quarantine even after cooperative root/worker closure; bounded structured warnings report root TERM/exit/close facts separately. Root closure or a completed receipt cannot authorize handoff or release without fresh descendant proof.

Ralph task and external PR-review invocations use the public host `--state-dir` option with a fresh canonical `ralph-active-state` root under the caller-owned attempt directory, outside the worktree. The reservation binds that exact root; terminal state archives to the existing `ralph-state` destination without replacing it. Receipts retain their original paths and workspace/HEAD/output bindings. Historical reservations without the state-root field validate only the legacy worktree `.ralph` prefix, with no migration or change to generated task bytes/hashes. The worktree may contain only an absent or verified empty non-symlink `.ralph` before invocation; existing data, any lock entry, errors or other file types block without deletion. RalphWorks retains its same-worktree PID/UUID lock independently of the selected state root, including host staging. Target scanners and ignore rules remain unchanged; tiny coordination locks are distinct from path-bearing runtime metadata.

Managed dev service startup on macOS and Linux restores missing tsx/tsc dependencies
with `pnpm install --frozen-lockfile` before starting the supervisor. Healthy
installations skip this step. Installation failures prevent startup and remain
visible in service logs; the service manager retries. This recovery runs outside
the bot, so it also works when the bot cannot boot.


## Resource and capacity notification preference

Run `tcb config set RESOURCE_CAPACITY_NOTIFICATIONS_ENABLED false` to mute all
Resource Guardian alerts (including pressure, recovery, sampling and action failures)
and Claude/Codex capacity transition alerts on Telegram and Feishu/Lark.
Monitoring, resource protection, admission gates, status/history commands and other
notifications remain active. The preference is checked at delivery time; no restart
is needed once this version is running. Omitted or `true` preserves alert delivery.
Run `tcb config set RESOURCE_CAPACITY_NOTIFICATIONS_ENABLED true` to restore alerts.
The generic config command validates this setting as a non-secret boolean; the
notification gateway enforces the same preference for both channels and all callers.

## Telegram command-menu recovery

Menu registration uses the adapter's existing bounded transport independently
of polling. A transient network/server failure retries one request at a time
with exponential backoff capped at 30 seconds; Telegram retry_after may require
a longer delay. Permanent API rejection stops registration retries. Polling,
notification registration and other channels remain available. Adapter shutdown,
fatal authentication and normal polling return cancel scheduled retries; a late
request cannot reschedule after cancellation. Success stops retries, and repeated
identical failures use DEBUG after the first WARN. Regression coverage lives in
`tests/adapters/telegram/command-registration.test.ts` and the adapter startup
notification tests. No command catalog or owner routing changes.

Resource Guardian bulk pane validation fails closed on every malformed row. Its
diagnostic includes a one-based row number and a fixed validation category
(`field-count`, `empty-session`, `invalid-pid`, or `unsafe-pid`). Only `field-count`
adds a bounded tab-separated field count (`fields=1`, `fields=3`, or `fields=4+`).
Collector diagnostics group exact validated failures by row and reason, including
the optional field count. The prompt and new queue entries receive counts for up to 20 distinct
groups in first-seen order. Unrelated failures stay out of collector evidence.
Legacy and counted failures share the same diagnostic fingerprint. Never include
session names, PIDs or raw pane output. A valid prefix does not authorize partial attribution.
Historical generic snapshot failures need a fresh observation; they do not justify
relaxing attribution or terminating an unverified process.

### Discovery during system acceptance

Daily Audit discovery keeps an identity-matching nonterminal scheduled WorkOrder
`running` when its final summary is present but a matching completed accepted
system gate is absent. The summary remains intermediate evidence during worker
and supervisor finalization. A matching accepted gate can establish completion
before terminal state publication; explicit system rejection retains precedence.
Later-success supersession uses the same artifact classification, so live,
rejected or failed-verification summaries cannot close older failures. Legacy
summary-only artifacts without matching active state retain compatibility.
`tests/tasks/task-discovery-acceptance.test.ts` covers these boundaries.

### Recovery acceptance with contradictory failures

Project-recovery artifact reconciliation requires a matching accepted completed
system gate with no reported failures. Nonempty or malformed `failures` keeps the
repair pending instead of marking it fixed; legacy gates that omit the field
remain compatible. Regression cases in
`tests/tasks/project-recovery-service.test.ts` cover contradictory accepted gates
and preserve existing identity, review-snapshot and retry ownership checks.

### Managed context-reset refusal diagnostics

Failed automation context resets emit one structured `command.context-reset`
warning per invocation. The record contains the operation, fixed reset stage,
fixed identity-failure reason, elapsed milliseconds and configured readiness
budget. Fresh identity probes distinguish an unavailable pane, ambiguous
transcript paths and a failed probe without retaining paths, process arguments,
composer text or raw exceptions. Ordinary user resets and successful resets do
not emit this warning. The original refusal/error, ownership checks, deadline,
submission rules and bounded retry budget remain authoritative. Diagnostic
observers cannot change identity results, and late probes cannot update a settled
reset's diagnostic. Existing logs supply process and trace correlation; these
records do not establish which historical source revision was loaded or prove
that an earlier runtime failure was repaired.

Regression coverage is in `tests/agent-config-resolver.test.ts`,
`tests/command/context-reset.test.ts` and
`tests/command/managed-context-reset.test.ts`.

### Resolved investigation and original recovery evidence

Project recovery detects linked accepted-blocked investigation artifacts even
when their ledger repair outcome is already resolved (for example,
`not-reproducible`). That outcome prevents rewriting the investigation itself;
it does not suppress reconsideration of the original missing execution. Otherwise
an older aggregate can re-block originals before another queue reopens them on
the next tick. The same original retry budget, active ownership and authoritative
external/uncertain-execution boundaries remain binding. Repeated reconciliation
must retain one pending owner through admission deferrals, without replacement
queue churn. `tests/tasks/project-recovery-original-closure.test.ts` covers this
resolved-diagnostic boundary and stable repeated passes.

### Dependency audit delivery

The minimatch overrides use the patched 11.0.10 release for Stryker,
ESLint, config-array and typescript-estree. The dependency gate checks each
consumer's installed release and ordinary matching-option isolation. It also counts
joined path parts during single-row and brace-expanded wildcard compilation
through those actual consumers, rather than relying on host-sensitive timing.
Escaped leading `!` and `#` file names must retain literal matching. Lark and Ink
resolve patched ws 8.23.1; a bounded in-memory transport regression verifies that
pending automatic pongs terminate the connection at the configured limit.
Existing matching API checks and the unchanged registry severity gate still apply.

The dependency security gate checks cross-spawn through its actual MCP SDK,
ESLint and Stryker/execa consumers. All consumers must resolve the patched 7.x
release and preserve literal arguments through both synchronous and asynchronous
spawning. The lockfile upgrade is subject to the normal complete local and CI
gates; a prior unpublished repair is not delivery evidence. Portable argument
checks do not claim to reproduce the Windows batch-file vulnerability on macOS.

External execution fixtures isolate durable state as well as repository paths.
A retained quarantine in one fixture cannot contaminate another fixture that
uses the same synthetic WorkOrder ID. The regression preserves the earlier
quarantine and verifies that parameter rejection launches nothing; production
ownership checks, quarantine retention and execution deadlines remain unchanged.

The bounded-command process-group regression uses a shell child with a delayed
write, retaining an explicit child-started assertion and a late-write check.
Its fixture budget covers process startup on a pressured host without requiring
two additional Node runtimes to boot inside 500 ms. Production command deadlines,
timeout status and descendant termination remain unchanged.

Dependabot auto-merge preserves patch/minor eligibility, branch refresh and GitHub
merge gates. Enabling auto-merge retries only recognized transient GraphQL/network
failures, at most three attempts with five- and ten-second delays; authorization,
policy and other deterministic errors fail immediately. The workflow shell itself
is exercised by `tests/dependabot-auto-merge-workflow.test.ts`. Setup normalizes
an absent Telegram username to `null` at the token-validation boundary, including
when upstream types widen the field to optional.

Managed Codex identity may accept multiple open rollouts only when bounded header
reads prove one CLI root and every other rollout is a parent-linked descendant.
Unreadable, malformed, unrelated, cyclic, mixed-agent, or multiple-root candidates
remain ambiguous; mtime never selects a managed root. Resolver regressions cover
these cases.

Managed Codex completion retains the exact submitted root through serial,
goal-triggered continuations only when start attribution agrees on the child,
root and completed parent's identities. An active continuation blocks both
completion and initial readiness; only its matching terminal event settles it.
The root identity and accumulated final marker remain available for supervisor
acceptance. Foreign children, inconsistent attribution, unrelated USER records,
aborts and new roots retain fail-closed behavior. This prevents a completed
supervisor report from waiting until the WorkOrder deadline merely because the
agent automatically continued its goal. Regression coverage is in
`tests/codex-history.test.ts`; no deadline, retry or final-summary gate is relaxed.

The external review-recovery fixture budgets twenty seconds for real Git and
child-process startup under coverage. Deadline-expiry cases advance the clock
beyond that same fixture budget and still assert one execution, bounded recovery
and no late gate or revision. Production deadlines are unchanged.

### Managed input refusal evidence

Managed context-reset warnings distinguish unavailable/failed pane captures,
ambiguous transcript or queued-input views, missing composers, pending input,
failed color captures and changed captures using fixed reason codes. No pane,
composer, color payload or raw exception enters the diagnostic. Existing refusal
messages, input protection, identity/lease checks and retry deadlines remain
binding. Ordinary user resets do not emit automation warnings. This evidence
supports the next investigation; a reason code alone never authorizes replay,
input clearing, process termination or successful recovery. Regression coverage
is in `tests/command/context-reset.test.ts`.

### Recovery across repeated observations

Task completion and Daily Task Audit may supersede earlier unresolved runs of
the same scheduled job. Autopilot delegations and their Loop active-delegated-task
aliases share display names across unrelated goals. Closing them requires linked
recovery evidence or verified investigation coverage. See
`tests/tasks/task-ledger.test.ts` and `tests/tasks/task-reconciliation.test.ts`.

A failed child or a passing summary without an accepted system gate cannot
reopen a terminal or exhausted repair, shorten backoff or release a newer lease.
Check eligibility before writing either ledger or queue. Preserve explicit linked
success, evidence-based closure corrections and retry of the current failed
worker. Project recovery binds the dispatched WorkOrder ID when the lease becomes
running. Admission, artifact reconciliation and direct delegated failure handling
require the linked failed owner before releasing a running group. Link order and
repair timestamps cannot identify an owner. Unbound running groups retain their
lease until authoritative settlement or expiry. Filter qualified retry reports
by owner before choosing a grouped failure and recheck ownership when settling
either a group or a standalone task. A generic return retains the released
WorkOrder identity for late evidence across passes and restarts. A matching
Loop report needs the WorkOrder ID from its gate. Once charged, the same
attempt permits ledger projection only. Expiry also consumes the attempt.
Due unleased originals without an earlier release retain ordinary retry. See
`tests/tasks/task-reconciliation.test.ts` for direct failure settlement.
`tests/tasks/project-recovery-service.test.ts` checks repeated observation
with a fresh coordinator and records intermediate writes.

Repository review retries persist a result fingerprint per occurrence, attempt
and retry epoch. Admission deferrals can change the displayed reason without
allowing replay to shorten the deadline or displace a lease. After restart,
only a matching WorkOrder and supervisor owner can settle an adopted review
once the active worker lease is gone. Ignore results predating adoption.
Failures use the existing backoff and attempt limit.

An exhausted original project recovery also stops its failed Loop or Autopilot
alias when both ledger IDs, schedule, report, project, active delegation WorkOrder,
blocked summary and accepted blocked system gate agree. Preserve live leases and
independent original budgets. A timestamp alone cannot establish identity.
See `tests/loop/repository-review-queue.test.ts`,
`tests/loop/pr-review-workspace-cleanup.test.ts` and
`tests/tasks/project-recovery-service.test.ts`.

### Structured repository review retry recovery

Historical project recovery reads validated repository-review decisions before
applying incidental draft/conflict keyword heuristics. A matching repository
WorkOrder and final summary with at least one `retry` and only retry/merged/closed
decisions permits bounded investigation through normal admission. Malformed,
foreign-project, manual-review and mixed decisions do not supply this evidence.
Uncertain execution, authoritative external/manual gates and original retry
budgets still block replay. No PR approval or merge is inferred from retry.
Regression coverage: `tests/tasks/project-recovery-service.test.ts` and
`tests/tasks/project-recovery.test.ts`.

### Historical task repair retention

Task-ledger terminal pruning measures the seven-day retention window from the
latest scheduled, execution-end or update timestamp. A supported repair-only
report for an old failure must survive the next audit tick without rewriting its
original execution status or timestamps. Unresolved tasks remain outside terminal
pruning, and terminal records still expire after the retention window with no
further updates. `tests/tasks/task-report.test.ts` covers fresh repair reports,
persisted readback and exact retention expiry with a frozen clock.
Repair Coordinator terminal history likewise retains newly settled records from
their latest update rather than their original enqueue time; restart/expiry
coverage lives in `tests/tasks/repair-coordinator.test.ts`. Pruning never changes
execution, admission, ownership or retry budgets.

### Immediate managed reset recovery

Supervisor dispatch uses the shared managed-reset readiness classifier for its
existing single readiness retry. A refusal re-ensures the session and revalidates
input and ownership; it never clears input or requests a forced restart.
Ownership/process changes, unverified stops, unresolved active turns and missing
managed completion evidence remain excluded. Persistent refusals stop after two
dispatches. `tests/loop/service-supervisor.test.ts` covers successful recovery,
the retry bound and unsafe-evidence exclusions. External continuations retain
their original deadline and authority fences.

Active delegation uses its single cancellation-aware ensure retry for a managed
reset readiness failure only when the first dispatch requested a reset and the
WorkOrder prompt is still unconsumed. The runner checks queue state and adapter
vetoes before disabling final-summary recovery for unconsumed work. Matching
text after consumption cannot authorize replay. The active delegation pool
tests cover recovered, persistent and unsafe compact rejections and the same
deadline error after prompt consumption.

Active delegation and Loop service share the same single ensure retry for a
Codex pre-submission refusal. Both `reason` and `output` must exactly equal
`Codex live transcript unavailable and no fresh launch grant` on a
`dispatch-failed` result with `finalSummaryRecovery` other than `disabled`.
Only the native WorkOrder runner can mark this refusal eligible, after exactly
one dispatch attempt. An unmarked error, provider retry, continuation,
finalization, revision, external task or external PR reviewer cannot authorize
replay through this rule. This refusal never forces a restart or supplies a grant.
Each attempt retains the existing ownership, cancellation, transcript and grant
checks. External reviewer selection and authority fences remain unchanged.
`tests/loop/supervised-runner.test.ts` covers missing, mixed and disabled
evidence, continuation and external execution. The service tests also rule out
replay after provider retries and finalization.
`tests/autopilot/delegated-task-supervisor-pool.test.ts` and
`tests/loop/service-supervisor.test.ts` cover recovery and exhaustion.
