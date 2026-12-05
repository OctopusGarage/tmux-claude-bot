# tmux-claude-bot — User Manual

The single, comprehensive guide to using tmux-claude-bot. It links out to the
detailed references where they exist: the full command table in
[docs/commands.md](commands.md) and the terminal UI in [docs/tui.md](tui.md).

To send an instruction later, use **Schedule message** in Telegram or Feishu's
control/help panel. Select the target, enter text, choose a time, then confirm.
The **Scheduled messages** list supports details and cancellation. `/schedule`
opens the same composer; `tcb schedule` provides local management. See
[Scheduled Session Messages](scheduled-messages.md) for time, restart and delivery
semantics. A busy or unavailable target may prevent delivery at the requested time.

> Kept in sync with the code: a contract test (`tests/docs-contract.test.ts`) fails
> CI if a CLI command or chat command is added without being documented here / in the
> linked references. See "Keeping this in sync" at the bottom.

---

## 1. What it is

tmux-claude-bot runs a coding agent — **Claude Code** or **OpenAI Codex** — inside
managed project sessions on your computer, and lets you **drive it remotely**:

- from **Telegram** and/or **Feishu/Lark** on your phone (text and voice, plus
  Feishu/Lark images), and
- from a **terminal UI** (`tcb tui`) at the PC.

Each project gets its own session; you can run several in parallel, switch
between them, and the bot survives restarts/reboots without losing your routing.

---

## 2. Install & setup

One-line install (macOS / Linux) — see the README for the canonical command:

```bash
curl -fsSL https://raw.githubusercontent.com/OctopusGarage/tmux-claude-bot/main/install.sh | bash
```

It builds the bundle, registers an auto-restarting service (launchd on macOS,
systemd `--user` on Linux), and runs the **guided setup wizard**:

- pick a chat app (Telegram, Feishu/Lark, or both);
- Telegram: paste a bot token from **@BotFather**, then message the bot once so it
  captures your user id;
- Feishu/Lark: scan a QR code to create the app (or `tcb setup:lark` later);
- choose allowed project directories, the agent start command, voice language, and
  (macOS) whether to keep the Mac awake.

Re-run setup any time with `tcb setup --reconfigure`. Verify the install with
`tcb doctor`. The installer provisions the isolated Home Operator workspace and
installs the default AI tool surfaces there by default: the Home Operator skill
for Claude/Codex plus MCP profile descriptors. It also removes stale global
skill copies; use `TCB_SKIP_MCP=1` only when you intentionally manage these
surfaces yourself. `TCB_SKIP_AI_TOOLS=1` is the clearer install-time opt-out.
Global Claude/Codex skill installation is explicit: run
`tcb skill install --scope global` only when you want that convenience outside
the operator workspace.

---

## 3. Daily use from your phone (chat)

The Telegram and Feishu interfaces mirror each other. The **full command list with
descriptions is in [docs/commands.md](commands.md)**; this is the orientation.

### Talking to the agent
- **Send any text** → it's typed into the current session's agent; the reply comes
  back when the agent finishes. **Voice messages** are transcribed and sent as text.
  On Feishu/Lark, image messages are downloaded to the bot's local attachment
  store and forwarded to the active agent session as a prompt containing the local
  image path.
  Optional local prompt translation can be enabled with
  `pnpm translate:install` or `/translate_install`, plus `PROMPT_TRANSLATE_MODE=argos`,
  `PROMPT_TRANSLATE_FROM=zh`, and `PROMPT_TRANSLATE_TO=en`; it applies to text,
  voice transcriptions, TUI input, and `tcb send`. Change it at runtime with
  `/prompt_translate status|off|on [from] [to]` in Telegram/Feishu, or
  `tcb prompt-translate status|off|on [from] [to]` for local control input.
- Replies show the agent's output; long output is paged.
- Chat prompts are not replayed after a bot restart. If the service restarts
  while a prompt is in flight, inspect the session with `/peek` and resend only
  if needed.

### The control panel (buttons)
Every reply carries a control panel (Telegram inline keyboard / Feishu card):
interrupt (esc) · enter · the lifecycle keys (restart / clear / compact / exit) ·
peek · history · projects · queue. It adapts to whether an agent is running.
When the agent is stopped, the idle panel offers **Start** and **Resume**: Start opens
a new agent session, while Resume relaunches the current project's last recorded
agent flavor and conversation id.
Lifecycle buttons that can interrupt work or reset context (`restart`, `clear`,
`compact`, `exit`) ask for confirmation before running.

### Commands, by area (see commands.md for the table)
- **Session**: `/start` `/resume` `/status` `/peek [N]` `/history [N]` `/inputs [N]`
  (recent inputs — tap one to re-run) `/restart` `/clear` `/compact` `/exit`.
- **Projects**: create / switch / remove projects; `/recover` to relaunch agents that
  were running before a reboot. Automatic boot recovery is narrower: it resumes only
  projects with an unfinished bot-dispatched prompt, so idle project sessions stay idle.
- **Feishu project groups**: bind a Feishu group to one project so you switch projects
  by switching groups (no `/cd`); works without `@bot`.
- **Settings**: `/lang` (UI language), `/voice_lang`, `/prompt_translate`, status-line install, `/prompts` (browse saved prompts). Telegram and Feishu both surface the voice and translation pickers from the settings controls.
- **Diagnostics**: `/dashboard` (every session at a glance) · `/sysload` (machine
  load / heat / runaway processes / Resource Guardian state) · `/logs` · `/doctor`. Owner-only; on Feishu these
  are 1:1-chat only.

### Remote keyboard shortcuts (`/key`)

Telegram and Feishu support `/key Shift+Left`, `/key Ctrl+Left`, and
`/key Alt+B`. Use `/key` without an argument, or the **Keys** button in the
expanded control/help panel, to open common shortcuts. Each request sends exactly
one key immediately, even while the agent is busy; it does not submit a prompt.
Generic chords require a running agent. Existing navigation commands still work.

Combine `Ctrl` (or `Control`), `Alt` (or `Meta`), and `Shift` with `+`. Supported
base keys are arrows, Home, End, PageUp, PageDown, Tab, Enter, Esc, Backspace,
Delete, Insert, Space, F1–F12, ASCII letters, and digits. Names are case-insensitive;
unmodified letters preserve their case. Shift+Tab sends reverse Tab, shifted
letters send uppercase, and shifted digits are rejected because their meaning
depends on the keyboard layout. Sequences and raw terminal escapes are rejected.

These are physical key intents, not Codex-specific actions. The running
application and its terminal protocol determine the effect; some combinations
(such as Shift+Enter) may alias another key unless the application negotiates
extended keyboard support. A delivery acknowledgment confirms the key was handed
to tmux, not that an application action completed. The bot does not change global
terminal settings.

### Prompt Library (`/prompts`)

Browse and copy prompts saved in a configured MCP prompt server.

- `/prompts` — list all prompts with tag filters and paging
- `/prompts <keyword>` — search by keyword

Requires `PROMPT_MCP_COMMAND` (and optionally `PROMPT_MCP_ARGS`, `PROMPT_MCP_CWD`) in `.env`. Works with any MCP server that implements `search_prompts`, `get_prompt`, and `list_prompt_tags`. Owner-only (private chat only).

### Governed System Prompts (`tcb prompts governed`)

Inspect and evaluate repo-owned automation prompts separately from the external
prompt library:

- `tcb prompts governed list [--json]` — list governed prompt metadata.
- `tcb prompts governed show <promptId> [--json]` — show owner, action scope,
  risk, eval expectation, and task-kind mapping for one governed prompt.
- `tcb prompts governed render <promptId> [--fixture default] [--json]` —
  render a supported governed prompt with a built-in fixture so prompt prose can
  be reviewed without hand-writing a full WorkOrder JSON.
- `tcb prompts governed check [--json]` — run deterministic prompt-governance
  metadata checks.
- `tcb prompts governed eval (--all|<promptId>) [--output <file>]` — generate an
  active-agent AI eval task prompt. This command does not call model-provider
  APIs; send the generated task to the current Claude Code / Codex agent surface.

---

## 4. Terminal UI — `tcb tui`

A keyboard-driven control panel at the PC, the local sibling of the chat clients (it
drives the **same** bot, so it can't race your phone). See **[docs/tui.md](tui.md)**
for the full guide. In brief:

```bash
tcb tui        # managed install
pnpm tui    # dev
```

Sessions list + live peek; `i` compose a prompt (multi-line paste works), `c`
controls, `s` projects (switch/start), `R` recover, `l` logs, `m` load, `u` re-run a
recent input, `a` attach into the real session pane, `q` quit. Press `?` for all keys.

---

## 5. Host power and scheduled natural sleep

Host power has three explicit modes. `off` leaves idle sleep entirely to macOS.
`always` retains the legacy AC-only `caffeinate -s` assertion. `scheduled` keeps the
service reachable outside quiet hours, then releases that assertion after active work
drains so macOS may sleep naturally. It never forces sleep and never disables normal
battery, lid, display, or idle-sleep policy.

The default scheduled window uses `Asia/Singapore`: quiet begins at 02:00, macOS gets
one fixed daily `wake` event at 09:15, and autonomous background admission resumes at
09:30 after a reconnect warmup. Install it explicitly:

```bash
tcb config set TCB_KEEP_AWAKE_MODE scheduled
tcb power schedule install
tcb service restart
tcb power status
tcb power history --since 24h
```

The install command is the only privileged boundary. It inspects the existing repeating
schedule, converts the policy wake into the macOS host clock, refuses conflicts, invokes
`sudo pmset` only for that exact daily wake, and re-reads the schedule before reporting
success. The configured IANA timezone remains authoritative: for example, 09:15
Asia/Singapore is installed as 10:15 on an Asia/Tokyo host. The runtime itself only reads
the macOS system timezone; a shell or service `TZ` environment variable does not redefine
the host clock. It otherwise only reads `pmset`. If verification later becomes missing or conflicting, the bot fails awake and
notifies the operator instead of silently entering an unreachable sleep. A fixed daily
event is refused only when the policy-to-host offset changes seasonally and therefore
cannot be represented faithfully by one repeating wall-clock time. Remove only the
matching managed event with `tcb power schedule remove`.

`caffeinate -s` works only on AC power; `tcb power status` reports battery operation as
degraded when keep-awake is expected, but ordinary battery operation is informational and
does not generate a proactive warning. Missing, conflicting, or unverifiable wake policy
still alerts once per quiet-window cycle until fixed. A closed lid still follows normal
macOS behavior.
The fixed event is `wake`, not `wakeorpoweron`, so it does not power on a shut-down Mac.
Telegram may deliver provider-retained updates after wake. Feishu/Lark events during
sleep are best-effort and may be missed; that trade-off is intentional in scheduled
mode.

Use `tcb power history --since 24h` after a quiet window to audit what actually
happened. It correlates TCB phase and keep-awake transitions with read-only macOS
Sleep, DarkWake, and full Wake evidence. `--json` returns the same bounded typed
report for automation. The default lookback is 24 hours, the maximum is 30 days,
and output keeps the newest 200 events. A released assertion followed by no sleep
is reported as `not-observed`, because macOS owns the sleep decision; missing TCB
or host evidence is `incomplete`, never inferred as success from configuration.
Checks correlate only evidence from the newest quiet-window cycle in the lookback.
The macOS probe streams the fixed read-only command and retains only transition
rows, so unrelated system-log volume does not consume the retained-output budget.
Timeouts, process failures and read limits still leave host evidence incomplete;
raw system logs are not saved.
Keep-awake reacquisition may precede the full-wake record by up to the existing
two-minute wake-correlation tolerance when TCB starts during macOS DarkWake.

---

## 6. CLI reference (`tcb …`)

The installer drops global launchers in `~/.local/bin`, so `tcb …` (and the full
`tmux-claude-bot …`) work from anywhere — e.g. `tcb tui`, `tcb dashboard`. (If
`~/.local/bin` isn't on your `PATH`, add it; or run `node dist/cli.js …` from the
install dir.)
Managed `service:dev` and `service:prod` switches refresh these launchers too,
keeping CLI commands on the same source or bundled code as the running service.

For the complete maintained CLI command and option surface, see
[docs/cli-reference.md](cli-reference.md). For MCP profile setup, see
[docs/mcp.md](mcp.md).

| Command | What it does |
|---------|--------------|
| `tcb run` | run the bot in the foreground (what the service runs) |
| `tcb setup` / `tcb setup:lark` | guided setup wizard / add Feishu via QR |
| `tcb doctor` | health checks against the install |
| `tcb config list\|get\|set` | inspect personal `.env` configuration with secrets redacted, and edit allowlisted, domain-validated non-secret keys |
| `tcb automation status\|pause\|resume` | inspect or toggle high-cost background automation: Loop Engineering, Daily Task Audit, and Runtime Guardian |
| `tcb dashboard` | unified Runtime Overview plus Project Sessions (`--json`, `--problems`, `--project <id>`, `--limit <1-100>`) |
| `tcb runtime-guardian findings` | read-only Runtime Guardian finding drilldown (`--project <id>`, `--limit <n>`, `--lookback-hours <n>`, `--json`) |
| `tcb autopilot <project> [delegate [requirement]\|cancel]` | delegate clarified current work to the Loop Supervisor, or cancel active delegated work (`--json` for raw usage/result) |
| `tcb loop validate\|tick\|run <file>` / `tcb loop targets\|reports\|backlog\|skills …` | validate a Loop Engineering config, check due projects, pause/resume configured targets, run command-backed projects, list reports/backlog, refresh catalog skills to pinned refs, or reconcile approved skills (`--json` for raw; `tick` also supports `--now`) |
| `tcb sysload` | machine load, thermal state, top CPU, runaway shells, and current Resource Guardian state |
| `tcb resource status\|incidents\|mode\|profile` | inspect Resource Guardian state or bounded incident history, and set its local operator mode/profile |
| `tcb tui` | the terminal control panel (needs the bot running) |
| `tcb recover` | relaunch agents that were running before a reboot |
| `tcb logs` | query structured logs; defaults to the newest 200 matches. Start with `--summary --since 1h`, then narrow with `--component <prefix>`, `--run-id <id>`, `--grep <text>`, and `-n <count>`; `--days` is bounded to 1–30 |
| `tcb install` | provision the managed service into the stable dir |
| `tcb service <install\|uninstall\|status\|pause\|resume\|restart\|logs>` | manage the auto-restarting service |

Log queries with `--since` automatically include all local dates in the window
(up to 30 daily files); an explicit `--days` keeps its selected file limit.

Dashboard filters apply to both text and JSON. `--project` narrows Project
Sessions and project-owned attention/work/outcomes while retaining global health
evidence; `--problems` suppresses nonproblem collections (the stable JSON schema
still retains its required scalar/interface fields); `--limit` is enforced before
bounded sections are serialized.

### Resource Guardian rollout

Resource Guardian is disabled by default. Enable it through the allowlisted
configuration, begin in observe mode, and inspect its read-only state before
considering protect mode:

```sh
tcb config set RESOURCE_GUARDIAN_ENABLED true
tcb resource mode observe
tcb resource profile balanced
tcb service restart
tcb resource status --json
tcb resource incidents --limit 20 --json
```

Use `tcb config set RESOURCE_GUARDIAN_TICK_MS <milliseconds>` only when an
operator has chosen a supported polling interval. `tcb resource mode protect`
refuses until the Guardian is enabled and running. Restart the managed service
after changing enabled/tick configuration so the process loads it. Do not edit
Resource Guardian state files by hand; its CLI output redacts secrets and
tildeifies home-relative paths.

**Drive the bot from the shell** (one-shot control-socket clients — for scripts or an
AI agent; need the bot running, all accept a project by name and `--json`):

| Command | What it does |
|---------|--------------|
| `tcb sessions` | list the running sessions |
| `tcb projects` | list projects (live + recent); `tcb open <name>` to start one |
| `tcb notify [text...]` | send a local send-only notification through the configured Telegram/Feishu bot; use `--title`, `--body` or `--stdin`, `--channel telegram\|lark\|both`, `--level info\|success\|warning\|error`, `--source <name>`, optional `--session <session>` for project-bound Feishu routing, and repeatable `--attach <file>` |
| `tcb task report --id <id> --source <source> --name <name> --scheduled-at <time> --status <status>` | record an external scheduled task in the shared daily task ledger; add `--repair-status fixed\|superseded\|not-reproducible\|blocked` after repair review |
| `tcb send <project> "<prompt>"` | send a prompt to a project's agent; **waits for the reply** (`--no-wait` / `--timeout <s>`) |
| `tcb peek <project>` | print a snapshot of its session pane |
| `tcb open <project> [--agent claude\|codex]` | switch to / start a project; `--agent` selects the start command when the project is stopped |
| `tcb open-worker <session> <path> [--agent claude\|codex]` | start an isolated automation worker at a project path without switching the human current project; session must be named `<projectSessionPrefix>loop-worker-*`; intended for Loop Supervisor / recovery scripts |
| `tcb adopt [pid]` | list unmanaged claude/codex processes, or adopt one by PID (stops it, resumes under management) |
| `tcb control <project> <esc\|enter\|resume\|restart\|…>` | send a control action; `restart` / `clear` / `compact` / `exit` prompt for confirmation (`--yes` for scripts) |
| `tcb attach <file...>` | send an image/file to the session's chat; defaults to the current session (`--to <project>`, `--caption <text>`) |
| `tcb ai-tools install\|status` | install or inspect default role-scoped AI tool surfaces in the Home Operator workspace; install also removes stale global skill copies |
| `tcb capabilities list\|status\|install\|update` | inspect curated external skill/tool dependencies used by task families; `install --default` prints the approved skill plan and `update --default` prints the refresh/sync path |
| `tcb skill install\|status\|uninstall` | manage Home Operator skill scopes: default `operator-home`, optional `--scope global`, `--scope all`, and `--tool` for one agent |
| `tcb mcp <observer\|home>` | run a role-scoped MCP server over stdio |
| `tcb mcp install [--profile observer\|home]` | generate MCP profile descriptors in the Home Operator workspace |

`tcb control` dispatches immediate actions such as `esc`, `interrupt`, and
navigation keys even while that session is processing a queued prompt. Dangerous
actions keep their confirmation requirement. `tcb send` still uses the session
queue; it does not interrupt the current turn.

`tcb notify` is for other local projects that need outbound alerts but do not need
to receive chat messages. It talks to the already-running bot over the local control
socket, so those projects do not need Telegram tokens, Feishu credentials, chat ids,
or SDK dependencies. It sends to the configured owner targets only. Attachments are
uploaded by the active Telegram/Feishu adapter, for example:

```bash
tcb notify --channel lark --title "Radar ready" --body "Daily report attached" \
  --attach report.md --attach report.html
```

Use `tcb config list --json` before editing `.env` by hand. It redacts tokens
and app secrets, and `tcb config set <key> <value>` only accepts allowlisted
non-secret keys. Generic writes validate booleans, non-negative timing values,
UI languages, agent choices, and translation modes before changing the durable
configuration; string values such as paths and commands are preserved exactly.
Use `tcb setup --reconfigure` or `tcb setup:lark` for Telegram tokens,
Feishu/Lark app credentials, and owner identifiers.

When Loop targets use `runner.kind: agent-supervised`, enable their shared
supervisor through the command surface:

```bash
tcb config set LOOP_SUPERVISOR_ENABLED true
```

Use `tcb automation status` to see the expensive background loops at a glance.
The Loop row also reports the `LOOP_SUPERVISOR_ENABLED` dependency; a disabled
dependency means agent-supervised Loop work and Runtime Guardian repair cannot
run reliably even when the Loop tick itself is enabled.
`tcb automation pause loop` sets `LOOP_ENGINEERING_TICK_MS=0` and records the
previous cadence in state; `tcb automation resume loop` restores it. The same
pattern works for `task-audit` and `runtime-guardian`.

Use `tcb notify --attach` for owner/background notifications. Use `tcb attach`
when a chat-originated project session should receive a file reply in that same
chat context.

External scheduled monitors can report their status into the bot's daily task
ledger without linking to bot internals:

```bash
tcb task report --id "radar:daily:2026-07-27" --source radar-monitor \
  --name "daily radar monitor" --scheduled-at "2026-07-27T03:00:00Z" \
  --status failed --error "report file was not generated"
```

After the daily audit repair pass verifies a failed task, report the repair
outcome against the same task id instead of creating a new ad hoc record:

```bash
tcb task report --id "radar:daily:2026-07-27" --source radar-monitor \
  --name "daily radar monitor" --scheduled-at "2026-07-27T03:00:00Z" \
  --status failed --repair-status fixed \
  --summary "fixed and verified on dev"
```

Repair-only ledger updates use `tcb task report --status unchanged --repair-status blocked` (or another verified repair status), with the existing `--id`, `--source`,
`--name`, and `--scheduled-at`. This requires a matching existing record and
preserves its execution status, timestamps, error, failure kind, and report path.
Only the repair status, optional summary, and update time change; execution-field
overrides are rejected. This supports missing and timed-out historical tasks
without inventing a new execution outcome.

This is what the **Home Operator skill** drives, so an agent in Claude Code /
Codex can operate the system in natural language. The bundled source lives at
`skills/tcb-home-operator/SKILL.md`. Managed install does not publish it into
global Claude/Codex discovery by default; the default operator context is the
isolated Home Operator workspace. Run `tcb ai-tools install` to refresh the
default operator-home skill and MCP descriptors together, or
`tcb skill install --scope global` only when you
explicitly want the global convenience copy at
`~/.claude/skills/tcb-home-operator/SKILL.md` and
`~/.codex/prompts/tcb-home-operator.md`. Use `tcb skill status` to inspect the
operator-home and global copies, and `tcb skill uninstall --scope global` to
remove both current and legacy global skill names.

`pnpm <dev\|tui\|doctor\|service:*>` are the dev-profile equivalents.

**Observer MCP server.** `tcb mcp observer` exposes read-only tools for AI clients
that support local stdio MCP servers:

- `tcb.observer.status`
- `tcb.observer.projects`
- `tcb.observer.sessions`
- `tcb.observer.queue`
- `tcb.observer.logs_query`
- `tcb.observer.loop_reports_list`
- `tcb.observer.daily_task_audit`
- `tcb.observer.runtime_guardian_findings`

These tools do not send prompts, delegate work, repair code, merge PRs, or
modify state. They read through the local control socket or persisted Loop report
state and return structured `ok`, `role`, `capability`, `data`, `evidence`, and
`blockedReason` fields.

**Home MCP server.** `tcb mcp home` exposes the Observer tools plus controlled
Home Operator tools:

- `tcb.home.send_prompt`
- `tcb.home.delegate_autopilot`

These Home tools require an explicit target session and call the existing
control socket operations. They do not expose arbitrary shell execution, direct
file edits, PR merge operations, or WorkOrder internals.

Run `tcb ai-tools install` to refresh both default skill and MCP files, or
`tcb mcp install` to generate only profile descriptor files under the Home
Operator workspace. The installer does not edit private global client
configuration files; point Claude Code, Codex, or another MCP client at the
generated descriptor explicitly.

---

## 7. Autopilot

Autopilot means **supervisor-backed delegation**. After a task has been clarified
in a project session, use `/autopilot [requirement]`,
`/autopilot delegate [requirement]`, `tcb autopilot <project> [requirement]`, or
the Autopilot buttons to hand the work to the reserved Loop Supervisor.

If the requirement is omitted, the supervisor treats the current session context
and repository state as the source of truth: live pane, git status, recent
commits, existing PRs, and prior verification output. Before substantive
execution, the supervisor records a delegation brief with the objective,
checklist, acceptance criteria, stop conditions, non-goals, risks, and
verification plan. Clear bounded work proceeds from that brief; broad,
ambiguous, or high-risk work blocks or asks for clarification instead of
guessing.

It then drives the target project agent until the implementation is complete or
a real blocker is proven. Before finalizing, it must review the diff, run
relevant verification, assess coverage for touched risk paths, use existing
deterministic or agent-backed evals when justified, record a final plan review,
and follow the configured PR/merge/switch-back policy.

The old Autopilot keep-alive and goal-cycle implementation has been removed.
The bot does not expose enable/disable, goal picker, global keep-alive, or
human-gate controls.

### Telegram button controls

Open the inline control panel and use one of the Autopilot buttons:
**Delegate now** starts the supervisor WorkOrder immediately, while
**Review plan first** shows the objective, checklist, acceptance criteria, stop
conditions, non-goals, risks, and verification plan with a **Confirm
delegation** button. Once confirmed, the command returns a run id immediately;
final status is written under `loop-runs/...` and sent through the configured
Telegram/Feishu notification route. If no supervisor session is available because
all Supervisor sessions are occupied, the blocked reply includes a supervisor
queue view so the owner can see active WorkOrders. Other blocks, including
worktree preparation failures, do not report a queue result. Lark queue cards can
cancel active-delegated tasks, but do not expose cancellation for scheduled
system WorkOrders.

### Terminal TUI controls

Use `tcb autopilot <project> [requirement]` from the shell. This uses the same
control socket as the chat adapters and queues the same supervisor WorkOrder.

### Lark/Feishu button controls

In a project-bound group or private chat, tap **Delegate now**, tap **Review
plan first** and then **Confirm delegation**, or send `/autopilot [requirement]`.
Feishu notifications are routed to the bound project group when one exists,
otherwise to the owner fallback configured for the bot.

---

## 8. Loop Engineering

Loop Engineering runs recurring maintenance work from a YAML config. It is off by
default; enable it by setting:

```bash
LOOP_ENGINEERING_CONFIG_FILE=/path/to/loop.yml
LOOP_ENGINEERING_TICK_MS=300000   # 0 disables the managed loop
```

Set `enabled: false` on a project, workspace, or `prReview.repositories` entry
to pause all schedules for that configured target while preserving its schedule,
GitHub account, branch, prompt, and repair policy for later re-enable.

Codex startup skips a recognized active update menu without updating the CLI or
changing its update preferences. A footer advertising `esc skip` uses Escape;
the legacy menu selects temporary Skip only when its current selection is known.
Unknown selectors or footers receive no confirmation.
The optional official release-notes row below its heading is recognized without
opening the link or changing the skip policy; unknown extra menu metadata blocks
readiness. After an update menu,
startup waits for a newly captured composer within the existing readiness
deadline; a menu selector, historical prompt or stable boot screen is insufficient.
Normal input waits do not confirm update or trust menus, and the pending-input
guard still runs before managed submission.

Managed Codex supervisor completion and active owned loop-worker control sends require a fresh exact prompt in the live
session rollout and a matching root turn terminal event. Fresh native process
and open-file identity are verified before submission, terminal acceptance and
any timeout interrupt; routine polls read bounded new rollout records. A stable pane, old final
marker, or transcript browsing view cannot complete the current WorkOrder. A fresh bot-started direct Codex process may create its rollout only after the
first prompt. That one submission requires a single-use launch grant, a clean
verified input surface and active managed ownership; the bot then binds only the
same native process's newly opened rollout. Unknown, resumed, adopted or custom
launches receive no bootstrap grant. Missing live evidence otherwise blocks
submission or fails the attempt; the bot does not substitute
a different session's history. A typed aborted turn fails immediately. The actual
elapsed WorkOrder deadline remains binding; on expiry, the bot interrupts only a
revalidated owned turn and waits a bounded interval for terminal stop evidence.
An unverified stop is reported as failure, and an unresolved active turn blocks
the next managed prompt. A genuine terminal reply without its final marker still
uses the existing bounded output-contract repair.

Automation context reset verifies the input composer before sending its slash
command and presses Enter again only while that exact command remains pending.
Transcript browsing, queued input, missing capture, or unrelated pending text
blocks the next automation prompt. Active owned loop-worker control resets use the same input checks, including
commands submitted by a supervisor through the public control surface. Retained,
missing or mismatched worker ownership blocks new worker input and cannot grant
interrupt authority. Ordinary chat completion behavior is unchanged.

An actively owned Codex automation clear starts a fresh native process instead
of sending `/clear`, because Codex may defer its new rollout until the first
prompt. The bot verifies the clean composer, current ownership and old process
identity, waits for that process to exit, and uses the normal dispatcher start
within one readiness deadline. The owned stop pins its tmux pane and server,
rechecks native identity and ownership before Ctrl-C and `/exit`, and bounds each
tmux command by the remaining time. Verified absence after Ctrl-C skips `/exit`.
It does not use the ordinary exit's terminal cleanup. Only that proven fresh
start can grant the first managed submission. Changed or unavailable process identity, an unconfirmed exit
or lost ownership blocks the handoff. Ordinary user `/clear`, Claude resets and
`/compact` retain their slash-command behavior.

A system-gate revision retains its active lease and live WorkOrder ownership even
when the preceding review already wrote a final summary. Terminal or expired
work cannot authorize a new managed handoff. Each dispatch requires a newly
written final-summary file or a valid summary from its current response; an
unchanged earlier file cannot mark a failed revision complete. For queued work,
this boundary begins when the prompt is consumed, after readiness and reset
waits. Work that fails or times out before consumption cannot recover from a
summary written by an earlier turn. After accepted external execution, the
existing single readiness retry may still restart review within the original
deadline; it never reruns implementation or bypasses an authority failure. Fresh summary
files can still recover a truncated response or transport failure.

Each scheduled project chooses a runner:

- `runner.kind: system` (default) runs deterministic local commands, optional queued
  agent tasks, verification, eval, commit, and writes `report.md` / `summary.json`.
  Before each selected optimization round, the managed loop queues `/compact` for
  the project agent session, then sends the round task.
- `runner.kind: agent-supervised` sends a bounded WorkOrder to a reserved Loop
  Supervisor agent. The supervisor can inspect failures, adapt the next action, and
  finish with a required marker + JSON summary. Reports are written as
  `supervisor.md` / `supervisor-summary.json`, worker-internal `eval-report.json`,
  with `handoff.md` / `handoff.json` for resumable next-round state. When commit or PR publishing is
  enabled, the managed loop still performs final system gates after the supervisor
  reports completion: clean worktree, expected switch-back branch, PR lookup,
  mergeability, and completed successful/neutral/skipped CI checks. If
  `pullRequest.autoMerge: true` is configured, the system gate merges the PR after
  those checks pass, using `pullRequest.mergeMethod` (`squash`, `merge`, or
  `rebase`; default `squash`), switches to `pullRequest.switchBack`, and
  rebases it onto `origin`. Set `pullRequest.githubAccount` when the repository needs a
  specific GitHub CLI identity; every GitHub CLI command for that WorkOrder,
  including `gh api` security-alert checks and PR create/view/merge commands,
  uses a command-local `GH_TOKEN` from `gh auth token --user <account>` instead
  of the global active `gh` account. If the supervisor response misses the
  required final marker, the loop treats the scheduled fire as unfinished and
  retries it on a later tick instead of marking it complete. The WorkOrder
  instructs the supervisor to use `tcb open-worker <session> <path>` and then
  run `tcb control <worker-session> compact --yes` before each delegated
  optimization round. These loop worker sessions are reserved automation
  infrastructure and do not replace or receive prompts from the ordinary human
  project chat session. When the WorkOrder reaches accepted `completed` state,
  the worker tmux session is killed immediately because it is no longer reusable.
  Workers without accepted completion evidence are reclaimed by the session idle
  reaper after `SESSION_IDLE_REAPER_LOOP_WORKER_MAX_IDLE_MS` (default 6 hours)
  instead of the ordinary project-agent threshold.
  When the supervisor reports completion but the bot's system gate finds a
  recoverable validation failure, such as a dirty worktree, wrong switch-back
  branch, missing PR cleanup, pending/failing PR checks, or PR hygiene issue, the
  same WorkOrder stays owned by the supervisor. The bot sends a bounded revision
  prompt with the exact validation failures and re-runs the system gate after the
  supervisor responds. Non-recoverable platform failures, such as missing GitHub
  write permission or missing system adapters, fail directly with the concrete
  blocker instead of looping.
  `tcb loop reports list --json` includes the parsed eval outcome when the report
  artifact exists, and the text report list shows `eval=<status>`. Rejected eval
  outcomes are also visible to Daily Task Audit and Runtime Guardian through the
  persisted `system-gate.json` evidence.
  A project can also define `bugFix` with its own cron schedule. That job is
  separate from architecture improvement: it asks the supervisor to find and fix
  only proven functional or reliability bugs, to skip style nits and speculative
  concerns, and to stop when a round finds no confirmed real bugs. `bugFix`
  reuses the same commit, PR, verification, and system-gate policy as the
  project.
  `testCoverage` is a third separate cron job for raising meaningful test
  coverage. Its default target is 80%, but the supervisor must first inspect the
  project test stack, coverage command/report, uncovered behavior, and risk
  paths. It should prefer focused unit tests, add integration, smoke, E2E, or AI
  eval tests only when the project context justifies them, and may make small
  refactors for testability. It must not add import-only tests, empty assertions,
  mock-implementation tests, snapshot padding, fixture churn, or any other tests
  whose only purpose is increasing a metric. If coverage work exposes a real bug,
  vulnerability, flaky behavior, broken harness, or incorrect existing test, the
  supervisor should confirm it, fix it narrowly, and add regression coverage when
  practical. AI eval coverage must use an existing agent-backed or deterministic
  eval surface; do not add direct model-provider SDKs, model API keys, or HTTP
  model calls for this task.
  `securityMaintenance` is a separate cron job for automatic security review and
  repair. It checks dependency advisories, GitHub security findings, static
  analysis, secret exposure, auth/permission boundaries, webhook verification,
  CORS, file/path handling, uploads, command execution, sensitive logging, CI
  secret handling, and supply-chain risks. Before editing, the supervisor must
  decide whether the finding is real or plausibly reachable in the project,
  record severity/reachability evidence, and avoid dependency churn or cosmetic
  hardening just to quiet a scanner. Confirmed fixes use the security branch,
  run the relevant security check plus normal local verification, and describe
  source, impact, fix, verification, and residual risk in the PR.
  `pullRequestReview` is a project-scoped cron job. It reuses that project's
  session and supervisor, reviews loop-created PRs for that project from the
  configured lookback window, requires the configured number of clean review
  passes, and only auto-merges when CI/status checks and mergeability are
  acceptable. Drafts and same-repository conflicts are not excluded: inspect
  each one, repair and mark it ready when safe, close obsolete or non-actionable
  work with evidence, or record a specific human blocker. Bounded repair may
  commit and push only to an eligible PR's existing same-repository head branch;
  project review never creates a new implementation branch or PR, regardless of
  the project's implementation commit defaults. The native supervisor owns repair
  even when RalphWorks performs the immutable review passes. After repair, repeat
  the required review, CI, mergeability and system gates on the updated revision.
  Set `mergeMethod` to
  `squash`, `merge`, or `rebase` to choose the GitHub CLI merge mode; the default
  is `squash`. It is intended to catch introduced bugs and operational risks,
  not to block on style nits.
  Repository-wide review discovery is cron-backed but execution is durable: a
  pending PR review is stored and consumed independently from unrelated long
  Loop WorkOrders. Supervisor capacity, project conflicts, retries, and reboot
  recovery are represented by the queue rather than by a missed cron minute.
  `prReview.repositories` is the repository-scoped all-open-PR processor. It is
  configured outside `projects` and can review every open PR in a GitHub
  repository, inspect every open PR, optionally repair small same-repository PR
  branch issues, decide whether each PR should be made ready, merged, or closed,
  then merge eligible PRs using its configured `mergeMethod` (`squash`, `merge`, or
  `rebase`; default `squash`). Use `pullRequestReview` for loop-created PRs
  belonging to a configured project or workspace; use `prReview.repositories`
  when the desired target is a repository's complete open PR queue.
  `harnessAuto` is a higher-level project-health orchestration job. It has one
  schedule and one run id, then chooses from enabled subtasks such as
  architecture, bug-fix, test-coverage, and security-maintenance after assessing
  the current project state. Use it when you want one periodic health loop and
  one PR instead of several independent PRs. The supervisor must record the
  health signals it checked, selected and skipped subtasks, verification, and
  stop condition. It must not run every configured subtask mechanically or keep
  optimizing after the configured health score / no-confirmed-issues condition
  is met.
  Code-changing WorkOrders also support `cleanupPolicy`:
  `conservative` (default) fixes only confirmed issues and directly related dead
  code; `balanced` may remove unsupported stale paths that create real
  maintenance confusion; `aggressive` may remove obsolete compatibility paths,
  duplicate entry points, transition code, and stale docs after evidence and
  verification. Set it at the project/workspace level or override it under
  `bugFix`, `testCoverage`, `securityMaintenance`, `harnessAuto`, or workspace
  `architecture`.
  `opportunityDiscovery` is a read-only proposal job. It asks the supervisor to
  inspect concrete project evidence, find a small number of high-value feature or
  optimization opportunities, and write `opportunities.json`; it must not edit
  files, create branches, commit, push, or open PRs. The bot stores and dedupes
  suggestions, then sends Telegram/Feishu messages with `/opportunity` commands.
  Use `/opportunity discuss <id>` to prepare a decision conversation and a
  delegation brief draft with acceptance criteria, non-goals, risks, stop
  conditions, and verification plan. Then use Autopilot / Continue via
  supervisor to hand confirmed work to the Loop Supervisor. Use `/opportunity
  dismiss <id>` when it should not be pursued.
  Feishu/Lark suggestion cards include readable per-item problem, value, and
  approach summaries plus view, discuss, and dismiss actions for each
  suggestion. Telegram uses per-suggestion discuss/dismiss buttons only while
  each callback payload fits Telegram's 64-byte `callback_data` limit; otherwise
  use the typed `/opportunity` commands shown in the message.
- `workspaces` define coordinated multi-repository jobs. Use this when
  repositories should be evaluated together, such as a frontend/backend pair in
  the same product directory. A workspace job is one scheduled WorkOrder with one
  run id, but each repository keeps its own branch and PR. The supervisor must
  inspect cross-repository contracts, change only the repositories that need
  changes, link related PRs, and verify every repository is clean and back on its
  configured switch-back branch before finalizing. Workspaces can define the same
  maintenance task families as projects: `architecture`, `bugFix`,
  `testCoverage`, `securityMaintenance`, `harnessAuto`, `opportunityDiscovery`,
  and `pullRequestReview`. The internal job kind `workspace-architecture` exists
  only for historical run-id compatibility; it does not mean workspace support is
  limited to architecture.

Enable the supervisor only when at least one project uses `agent-supervised`:

```bash
LOOP_SUPERVISOR_ENABLED=true
LOOP_SUPERVISOR_AGENT=codex       # codex (default) or claude
LOOP_SUPERVISOR_DIR=              # blank -> <state-dir>/loop-supervisor
LOOP_SUPERVISOR_POOL_SIZE=1       # >1 starts tmux_proj_loop-supervisor-1/-2/...
LOOP_SUPERVISOR_RESET_BEFORE_WORK_ORDER=clear
LOOP_SUPERVISOR_WORKTREE_ISOLATION=isolated # isolated | source | auto
TCB_LOOP_SUPERVISOR_REVISION_MAX_ATTEMPTS=3
```

Example project:

```yaml
scheduler:
  jitter:
    enabled: true
    architectureMaxDelayMinutes: 10
    bugFixMaxDelayMinutes: 20
    testCoverageMaxDelayMinutes: 20
    securityMaintenanceMaxDelayMinutes: 20
    harnessAutoMaxDelayMinutes: 20
    opportunityDiscoveryMaxDelayMinutes: 20
    automationGovernanceReviewMaxDelayMinutes: 20
    pullRequestReviewMaxDelayMinutes: 30
    repositoryPullRequestReviewMaxDelayMinutes: 30
projects:
  - id: datavibe-backend
    name: Datavibe Backend
    path: /path/to/datavibe-backend
    agent: codex
    schedule: "30 5 * * *"
    runner:
      kind: agent-supervised
      timeoutMs: 7200000
      maxTurns: 20
      requireConfirmation: false
    cleanupPolicy: conservative
    goal: Improve architecture in small verified slices and commit each round.
    maxRounds: 3
    targetScore: 95
    assessment:
      command: pnpm assess
    execution:
      agent: true
    commit:
      enabled: true
      branch: loop/datavibe-backend/architecture
    pullRequest:
      enabled: true
      base: main
      switchBack: main
      autoMerge: false
      githubAccount: example-user
    bugFix:
      enabled: true
      schedule: "45 10 * * *"
      branch: loop/datavibe-backend/bug-fix
      cleanupPolicy: conservative
      maxRounds: 3
      maxBugsPerRound: 2
      requireRegressionTest: true
      prompt: >
        Find and fix only real functional or reliability bugs. Do not nitpick
        style, do not add features, and stop when no confirmed real bug remains.
    testCoverage:
      enabled: true
      schedule: "20 14 * * *"
      branch: loop/datavibe-backend/test-coverage
      targetCoverage: 80
      maxRounds: 5
      requireMeaningfulTests: true
      allowIntegrationTests: true
      allowSmokeTests: true
      allowE2ETests: true
      allowAiEvalTests: false
      prompt: >
        Raise meaningful test coverage to at least 80%. Do not add weak tests
        purely to move the metric; prioritize real behavior, critical paths, and
        regressions found while testing.
    securityMaintenance:
      enabled: true
      schedule: "10 16 * * *"
      branch: loop/datavibe-backend/security-maintenance
      maxRounds: 3
      riskAssessment:
        # Replace with a project-owned deterministic command that emits the
        # documented risk-assessment JSON contract.
        command: pnpm security:assess
        actionThreshold: 70
        criticalThreshold: 90
      allowDependencyUpdates: true
      allowConfigHardening: true
      allowStaticAnalysisFixes: true
      prompt: >
        Check and fix confirmed security risks. Include dependencies, GitHub
        security findings, static analysis, secrets, auth boundaries, webhooks,
        CORS, file/path handling, uploads, command execution, sensitive logging,
        CI secrets, and supply-chain issues. Do not blindly upgrade dependencies
        or harden config unless the risk is real or plausibly reachable.
    harnessAuto:
      enabled: true
      schedule: "50 16 * * *"
      branch: loop/datavibe-backend/harness-auto
      cleanupPolicy: balanced
      maxRounds: 4
      strategy: health-first
      tasks:
        - kind: bug-fix
          enabled: true
          weight: 40
        - kind: security-maintenance
          enabled: true
          weight: 30
        - kind: test-coverage
          enabled: true
          weight: 20
        - kind: architecture
          enabled: true
          weight: 10
      stopWhen:
        healthScoreAtLeast: 95
        noConfirmedIssues: true
      prompt: >
        Assess current project health first, then choose only justified
        subtasks. Keep the run in one PR and stop when the configured health
        condition is met.
    opportunityDiscovery:
      enabled: true
      schedule: "20 10 * * *"
      scheduleJitterMinutes: 15
      maxSuggestions: 3
      minConfidence: medium
      categories:
        - product-feature
        - workflow-automation
        - developer-experience
        - reliability
      cooldownDays: 14
      requireEvidence: true
      prompt: >
        Propose only grounded work with clear owner value. Include evidence,
        risks, acceptance checks, and a concise implementation approach.
    pullRequestReview:
      enabled: true
      schedule: "0 1 * * *"
      lookbackHours: 48
      consecutivePasses: 2
      autoMerge: true
      mergeMethod: squash
      prompt: >
        Review loop-created PRs from the previous day. Do not nitpick; focus on
        introduced bugs, broken tests, CI failures, mergeability, data loss,
        security, migrations, and user-visible regressions.
    allowedActions: [tests, docs, small-refactor]
    blockedActions: [direct-model-api, broad-rewrite]
```

The jitter values are maximum execution-window delays, not deterministic hash
seeds. Each scheduled occurrence draws once and persists its `notBefore` time, so
restarts do not redraw it. Omitted scheduler settings default to enabled with a
60-minute maximum for every task family; set `enabled: false` to require fixed
schedule times. `scheduleJitterMinutes` on a specific task overrides its family
maximum. Missed intervals normally coalesce to the latest occurrence instead of
starting a burst after downtime.

Before agent-backed work starts, the bot also rechecks recent owner activity,
interactive queue activity, quiet hours, Resource Guardian, and locally observed
Claude/Codex capacity. Official exhaustion waits for reset/re-probe; constrained
capacity is reserved for user work; unknown capacity admits autonomous work
conservatively. These decisions appear in the Agent Capacity Runtime Overview
domain on `tcb dashboard`, the TUI, chat Dashboard, and Observer/Home MCP status.
Use `tcb automation capacity status` for the complete local snapshot and
`tcb automation capacity history --since 24h` for bounded decision evidence.
Capacity transitions notify the operator once per observed state change.

The configured security assessment command must print a JSON object containing
numeric `riskScore` (0–100). It may also include boolean `critical` or
`severity: critical`, plus string arrays `findings` and
`suggestedBotImprovements`. A score at or above `actionThreshold` dispatches a
security WorkOrder; a critical finding always dispatches, even when the score is
lower. A lower score is recorded as `not-needed`, while a non-zero exit, invalid
JSON, or missing numeric score blocks dispatch without modifying the repository.

Example workspace:

```yaml
workspaces:
  - id: geo
    name: Geo Workspace
    root: /path/to/realestate
    agent: codex
    runner:
      kind: agent-supervised
    cleanupPolicy: conservative
    repositories:
      - id: geo-backend
        name: Geo Backend
        path: /path/to/realestate/geo-backend
        role: backend
        pullRequest:
          enabled: true
          base: main
          switchBack: main
      - id: geo-frontend
        name: Geo Frontend
        path: /path/to/realestate/geo-frontend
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
    harnessAuto:
      enabled: true
      schedule: "50 16 * * *"
      maxRounds: 4
      strategy: health-first
      stopWhen:
        healthScoreAtLeast: 95
        noConfirmedIssues: true
    opportunityDiscovery:
      enabled: true
      schedule: "20 10 * * *"
      maxSuggestions: 3
      minConfidence: medium
      categories: [product-feature, workflow-automation, developer-experience]
      cooldownDays: 14
    pullRequestReview:
      enabled: true
      schedule: "0 9 * * *"
      lookbackHours: 36
      consecutivePasses: 2
      autoMerge: false
```

Supervisor dispatch still uses this bot's managed Claude Code / Codex sessions. It
does not call model-provider APIs directly. If the supervisor session is missing or
the queue cannot accept the WorkOrder, the scheduler keeps the fire eligible for a
later retry instead of consuming that cron occurrence.

Workspace scheduling is controlled by the top-level `workspace.runner`; the
legacy `architecture.runner` field is retained only for architecture-job
compatibility. Non-architecture workspace tasks such as `bugFix`,
`testCoverage`, `securityMaintenance`, `harnessAuto`, `opportunityDiscovery`,
and `pullRequestReview` inherit the workspace runner and are not architecture
subfeatures.

Useful commands:

- `tcb loop validate <file> [--json]`
- `tcb loop tick <file> [--now <iso>] [--json]`
- `tcb loop targets list <file> [--json]`
- `tcb loop targets disable <file> <project|workspace|repo> <id> [--json]`
- `tcb loop targets enable <file> <project|workspace|repo> <id> [--json]`
- `tcb loop run <file> <projectId> [--json]` for command-backed/manual runs
- `tcb loop reports list [--project <id>] [--status <passed|failed>] [--limit <1-100>] [--json]`
  for a bounded command-backed and supervisor report history
- `tcb loop backlog list [--project <id>] [--status <open|closed|all>] [--limit <1-100>] [--json]`
- `tcb loop skills refresh <file> [--write] [--json]`
- `tcb capabilities status --task architecture [--json]` to see the external
  skills/tools a task family expects
- `tcb capabilities install --default [--json]` to print the curated approved
  skill plan before running `tcb loop skills sync <file>`
- `tcb capabilities update --default [--json]` to print the refresh path before
  running `tcb loop skills refresh <file> --write`

Disabling a repository review target stops discovery and queued consumption on
the next tick that reads the updated config. Pending and retry-wait reviews stay
queued without consuming dispatch attempts; re-enabling the target resumes them.
Paused entries do not block enabled repositories behind them in the queue. A
pause does not cancel work already admitted or change a tick's config snapshot.
This target switch does not pause Project Recovery or active delegation.

### Optional RalphWorks task execution

Architecture, bug-fix, test-coverage and security-maintenance tasks use native execution by default.
An operator may explicitly select RalphWorks separately for each standalone
single-project family through `execution.architecture`, `execution.bugFix` or
`execution.testCoverage` or `execution.securityMaintenance`. The existing scheduler, pre-dispatch assessment,
worktree preparation, admission and leases still own the run. Other task families,
active delegation, all workspace tasks and harness-auto keep native behavior,
including maintenance subtasks selected by harness-auto.

Install the public `ralph` CLI separately and configure its runtime through
RalphWorks. The bot neither loads runtime file contents nor manages provider
credentials. Opt in through the dedicated commands (configuration output is JSON;
parameter values are redacted):

```bash
tcb loop architecture get /path/to/loop.yaml example
tcb loop architecture set /path/to/loop.yaml example ralphworks --profile builtin:architecture --runtime local --param maxChanges=2
tcb loop architecture set /path/to/loop.yaml example native
tcb loop bugfix get /path/to/loop.yaml example
tcb loop bugfix set /path/to/loop.yaml example ralphworks --runtime local
tcb loop bugfix set /path/to/loop.yaml example native
tcb loop test-coverage get /path/to/loop.yaml example
tcb loop test-coverage set /path/to/loop.yaml example ralphworks --runtime local
tcb loop test-coverage set /path/to/loop.yaml example native
tcb loop security-maintenance get /path/to/loop.yaml example
tcb loop security-maintenance set /path/to/loop.yaml example ralphworks --runtime local
tcb loop security-maintenance set /path/to/loop.yaml example native
```

The project must already enable `execution.agent` and use
`runner.kind: agent-supervised`. The equivalent optional configuration is:

```yaml
execution:
  agent: true
  architecture:
    kind: ralphworks
    profile: builtin:architecture
    runtime: local
    params:
      maxChanges: 2
  bugFix:
    kind: ralphworks
    runtime: local
  testCoverage:
    kind: ralphworks
    runtime: local
  securityMaintenance:
    kind: ralphworks
    runtime: local
```

Each family defaults independently to native when its selector is absent; setting
one back to native preserves the others. External selection is rejected unless
supervised agent execution is enabled. Invalid selections and credential-like
parameters are rejected before writing configuration.

Default profiles are `builtin:architecture`, `builtin:bugfix`,
`builtin:test-coverage` and `builtin:security-maintenance`. For `builtin:bugfix`, the bot supplies discovery mode
(`mode: discover`) and derives `maxFixes` from `bugFix.maxBugsPerRound`, capped at the built-in profile limit of 10. For
`builtin:test-coverage`, it derives `targetCoverage`, `includeIntegration` and
`includeE2E` from the configured coverage policy. Custom profile references remain
opaque; the generated task still carries caller policy and requires the report
to account for that policy. A custom profile cannot waive bot acceptance gates.
For `builtin:security-maintenance`, the bot supplies `allowDependencyUpdates`,
`allowConfigHardening` and `allowStaticAnalysisFixes` from caller policy and rejects
conflicting parameters. The task retains action/critical risk thresholds,
`maxRounds`, custom prompt and cleanup policy. Risk-based dispatch remains in the
bot. `maxFixes` remains the profile's independently configured parameter; it is
not derived from rounds or risk scores.

`profile`, `runtime` and `params` are optional. Runtime and profile strings are
opaque references resolved by RalphWorks; params are non-secret strings, finite
numbers or booleans. Credential-like parameter names are rejected. This is an
external execution opt-in, not a new bot model integration. The initial supported
transport is explicitly `--executor host --workspace current --commit none`.
The external tool runs in the bot-owned working tree and cannot own Git delivery.
Use it only for trusted task/profile/runtime inputs within that authorized scope.

Lifecycle snapshots request only PID, parent PID, process group and start time.
They reject malformed, partial or duplicate identity rows; CPU, memory and command
text remain part of the separate host resource sampler. This reduces probe work
but does not guarantee that process enumeration cannot time out.

Ownership snapshot failures report whether the process probe failed or the
ownership-persistence callback failed, with sanitized error name/code, killed
flag, signal and elapsed milliseconds. Unknown metadata is reported as unknown
or null; raw error messages, commands, process output and paths are excluded.
During execution, including a timeout crossing successful CLI close, one fresh
probe retry is allowed for a confirmed five-second `ps` timeout marked by the
probe's own timer after its helper closes
(`ResourceProcessProbeTimeoutError`, `ETIMEDOUT`). The observed exit signal is
diagnostic information, not timeout proof. A helper that ignores TERM receives
KILL through its original handle after 250 ms; retry still waits for helper close. A
fresh successful snapshot and any required ownership persistence reset that
consecutive retry budget. Recovered timeouts appear as `ownershipProbeRetries`
in the process result, with a count and last sanitized timeout diagnostic. Each
allowed retry also writes a structured warning containing only those safe fields.
The retry shares the original execution deadline. Cancellation, child exit,
final verification and stop cleanup retain fresh-proof requirements; parser,
other probe and persistence failures are not retried. Quarantine and process
stop verification remain authoritative.

The bot generates a concrete Markdown task from the WorkOrder goal, allowed and
blocked actions, planning acceptance criteria, stop conditions and required
checks. The original goal and task-specific prompt remain caller context. The
external phase owns bounded implementation, required local verification and the
family report; native review, final system acceptance, commits and PR delivery
remain bot-owned downstream work. Pending downstream actions alone do not block
an external completion request, but incomplete implementation or missing/failed
required local verification and plan/report evidence still do. Scheduled checks
and output validation may follow that request and retain their existing gates.
A skipped assessment or null score is not measured success. RalphWorks resolves
the methodology and skills. Before invocation the
bot requires the exact repository root, a clean worktree, an unchanged HEAD and
no existing `.ralph` task state. An absent `.ralph` or a verified empty, non-symlink directory is allowed; any contents, lock entry, symlink, non-directory or unreadable directory blocks invocation without cleanup. Configured preflight checks must pass without leaving
changes. The CLI receives a unique invocation ID, caller-owned receipt path and explicit `--state-dir` pointing to fresh `ralph-active-state` under the attempt's artifact directory, outside the worktree. Runtime inputs, resources, progress, run records and current pointer stay there. RalphWorks keeps its worktree-scoped `.ralph/run.lock` with PID/UUID ownership, so different state directories cannot run concurrently against the same worktree; this tiny coordination lock is not path-bearing task metadata.
The bot checks task/receipt hashes, source identity, terminal status, final-round
checks, result artifacts and declared output hashes. A nonempty
family report (`ARCHITECTURE_REPORT.md`, `BUGFIX_REPORT.md`,
`COVERAGE_REPORT.md` or `SECURITY_REPORT.md`) must preserve the WorkOrder's baseline findings, scope,
policy, verification and risks, including required planning or score evidence.
Receipt success does not prove that a task target or plan review passed.

After the CLI and tracked descendants stop, the bot moves the job-owned external active state to the run's archive directory: `architecture-execution/ralph-state`
for architecture and `external-execution/ralph-state` for bug-fix, test-coverage or security-maintenance.
The receipt preserves original paths; the reservation binds the selected active root and `accepted-receipt.json` records the archive
mapping and identity. Historical reservations without that field retain validation against the original worktree `.ralph` layout; existing artifacts are not migrated or rewritten. A cross-filesystem archive failure blocks delivery and
retains state for inspection. Preexisting Ralph state is never removed. Failed
runs retain generated evidence for inspection. Valid terminal state is archived;
missing or invalid receipts retain caller-owned active state outside the worktree. Existing archive destinations are never replaced. Do not commit generated runtime state.
An existing attempt reservation blocks automatic re-execution of the same
WorkOrder, including readiness retries or recovery. Inspect its evidence and
start a new authorized run after resolving the blocker.

The native supervisor then performs review and delivery only: it inspects the
actual diff and attributed external evidence, independently reruns checks and
assessment, completes honest `reviewGate` and `planReview` fields, and commits or
opens a PR only under existing policies. It must not rerun implementation, sync,
reset, discard changes or invoke a fallback native implementation skill. Missing
planning/score evidence blocks acceptance. The system gate revalidates the
receipt and output evidence before its existing deterministic gates; all existing
CI, GitHub, clean-worktree and final acceptance rules still apply.

The external phase receives at most 80% of the remaining WorkOrder budget,
reserving time for native review, verification and delivery. Actual elapsed time
is deducted before the native phase; cleanup never extends an accepted deadline.

The review prompt carries its fixed UTC deadline and actual remaining budget;
transport retries and summary finalization consume that same allowance. Required
commands use the repository's documented budgets rather than a guessed short
limit for an entire selected test batch. A local timeout may receive at most one
verification-only retry when its old processes are confirmed stopped and a
justified larger limit fits the remaining budget. Preserve both attempts and
require an actual passing result; assertion failures never authorize retrying
implementation, editing tests or skipping a gate. The frozen system still owns
final acceptance.

External review inventories checks first and starts long read-only checks before
reviewing the diff, preserving fixed inputs, logs, child cleanup and actual
results. When assessment and an explicitly configured eval use exactly the same
command, the production system gate owns its fresh independent execution; the
reviewer inspects prior passing evidence without repeating that command merely
to duplicate the gate. Distinct assessment commands and assessment-only setups
still require review-phase execution. All other required checks remain required.
A review handoff is preliminary until the production gate passes; reserve time
for that command, Git delivery and the final summary within the original budget.
Keep the handoff concise and reference exact command manifests and logs rather
than copying full selected-file lists. Omit optional `planReview` when no planning
contract exists. Required planning flags are JSON booleans, never null or strings;
score claims require measured evidence. Deterministic gate evidence is one string
reference, and its optional command can remain in the referenced manifest. Prepare
a truthful incomplete draft during verification, then publish completed status
only after required checks and authorized Git delivery finish.

Keep this backend explicitly optional. A frozen fourteen-execution composition
study on mesh-talk completed all six native scoped tasks but none of the six
RalphWorks scoped tasks within twenty minutes, despite passing independent
automated checks on all resulting patches. A separate history task completed
through the real system gate in both modes, and one separately registered
service-failure replay completed with source acceptance. An unpaired thirty-minute
diagnostic still blocked when a required reviewer-selected Node batch reached its
own 120-second timeout while overall time remained. Choose the existing runner
and command budgets to cover implementation and independent review; increasing
the total timeout alone does not establish reliability. Preserve failed evidence,
configured checks and native review rather than treating a completed receipt as
acceptance or silently retrying implementation. These small known-fixture results
do not establish default replacement readiness or live-daemon delivery coverage.

A separate reliability follow-up preserves those failures and tests the improved
composition in eight fresh runs: two calls, one presence and one history task per
method, with the same 45-minute total WorkOrder allowance and at most two combined
worker/validator slots. Both native and RalphWorks complete review, local commit
and the production gate in 4/4 runs; independent checks pass for every result.
Partially masked source review accepts 2/4 native results and 4/4 RalphWorks
results: native presence loses actual semantic source context and native history
loses the original visual requirement for helper-only changes. All eight preserve
the assessed behavior and original assertions. Source-report accuracy is 3/4
versus 4/4, and completeness 2/4 versus 4/4, with reviewer qualifications retained.
The separate baseline-sensitive calls endpoint passes 1/2 native and 2/2 RalphWorks
results; one pass per method prevents replacement admission, so a passing probe
alone must not be described as preserving an admitted replacement.

The architecture profile now defaults its existing configured-check timeout to
180 seconds; explicit profile/task overrides still apply. Bot review, revisions,
readiness recovery and final acceptance share the original deadline. Independent
gates, receipt provenance and quarantine remain required; there is no implementation
replay or native fallback. The tested 45-minute configuration supports explicit
opt-in while leaving native as the backward-compatible default. These small
known-fixture results do not validate the old twenty-minute allowance, isolate
the effects of candidate/budget/concurrency changes, or exercise live daemon,
tmux, notifications or remote PR delivery. Both projects' full local gates pass
for the frozen candidate; final documentation is checked separately. Detailed
outcomes, retained failures, actual command/Git evidence and cleanup/integrity
records are in the separate `2026-10-23-composition-optimization` evidence bundle.

For cancellation or a deadline with healthy ownership, one stop operation first
captures and persists a fresh process census before sending TERM to observed
children and the original live root handle. This preserves ancestry for ordinary
preflight shell children born between polls. Census capture has a 250 ms bound;
failure or expiry requests TERM immediately and permanently retains ownership
uncertainty, even if a late snapshot is empty. An existing ownership failure
requests cooperative TERM immediately without this census wait.

An independent timer allows 1.25 seconds after actual TERM for cooperative
cleanup, including the compatible CLI's one-second detached-worker escalation,
then forces only the still-live original root handle. Descendant signals require
fresh exact identities. An unverified process in the launched group prevents
successful stop proof; its group number alone never permits adoption or a signal.
Root exit is tracked separately from pipe closure.
A successful snapshot that crosses either event is discarded before ownership
inference and refreshed within the same serialized scan. Final proof therefore
uses a table begun after close; probe failures retain their original handling.

Stop proof has a 3.25-second total budget from the first stop request. New stop
probes use the remaining budget; a pre-existing probe retains its own bounded
helper lifetime, but cannot delay root signals or stop settlement. Late results
cannot resume tracking or establish success. Root closure alone never proves
descendant shutdown: unavailable verification retains the first ownership failure
and quarantine even if cooperative cleanup succeeds. Structured cleanup warnings
report the TERM request, observed root exit/close and sanitized probe diagnostics.
RalphWorks remains responsible for its cooperative child cleanup;
an external tool that deliberately daemonizes outside observable ancestry is
outside this contract. Unverified process termination is a failure requiring
a durable quarantine and operator reconciliation, not permission to reuse a worktree.
Quarantine is recorded before child launch and has no TTL: source paths, execution
worktrees, admission and cleanup stay blocked across restarts and ordinary lease
expiry. After the external CLI has been invoked, missing/invalid receipts retain
quarantine because a process snapshot
cannot prove that an incompatible CLI did not detach an unobserved child. This is
a cooperative compatible-CLI contract, not a hostile-process containment sandbox.
If a configured preflight command fails before CLI invocation, the error names
its 1-based command index and exit status. The attempt directory retains
`preflight-failure.json` with the command hash and bounded, redacted output;
the exception never includes the shell command or captured output. When the
process runner has positively verified closure and stopped descendants, that
prelaunch failure releases only its own quarantine without fabricating a
receipt. Proven preflight cancellation or timeout follows the same rule.
The reservation and diagnostic remain, and normal failure retention applies.
Rejected ownership/probe/persistence checks, rejected lifecycle claims and
post-launch receipt failures retain quarantine.

Inspect and explicitly reconcile through:

```bash
tcb loop architecture quarantine list
tcb loop architecture quarantine release <workOrderId> --processes-stopped
```

Release requires the operator to establish that all external processes stopped;
the command also rechecks every recorded PID/start-time identity and refuses
release while one remains. Do not release an uncertain hold merely because its
ordinary failure retention expired.

Released bot-owned Loop worktrees are archived before removal, including failed,
cancelled and timed-out runs. Newly created WorkOrders default to zero failure
retention; an explicit positive retention window or retained lease is respected.
Live work, uncertain ownership and quarantine continue to block cleanup. Terminal
handling and the existing startup/tick reconciliation perform cleanup; current
project workspaces and evaluation copies outside the bot-owned root are excluded.
For explicit source-worktree execution, startup/tick reconciliation releases an
expired retained lease once the matching WorkOrder is terminal and no live owner
or quarantine protects the source. This lease release preserves the source files
and shared supervisor session; it does not require worktree deletion or new work.

Recovery lives under `~/.tmux-claude-bot/state/loop-worktree-archives/` (or the configured
state directory). Private compressed JSON records preserve the original path,
HEAD, index, binary staged/unstaged patches, changed/untracked source, file modes,
symlink targets and reports. `objects.git` holds verified recovery refs in a shared
Git object store, including commits unique to an independent checkout. Each record
names its `objectStore` and `headRef` for recovery with Git; source patches and file
data are stored alongside that identity. Cleanup verifies the archive and rechecks
source identity before deletion. Failure retains the workspace for a later retry.
Ignored reproducible dependencies and build caches are excluded; nonignored source,
browser traces/screenshots and coverage evidence are preserved. Symlink targets are
recorded without following them. These compact recovery records are not disposable
workspaces and are not automatically expired.

For a standalone checkout, recovery also preserves all local refs and reflog tips,
including side branches, annotated tags and older stashes, before its Git directory
is removed. The `standaloneHistory` map records original refs and reflog object IDs;
objects use recovery refs named `refs/loop-recovery/<object-id>`. Cleanup verifies
the snapshot again immediately before direct removal.
Synchronous archival is deliberately bounded: 32 MiB per captured source/index file,
64 MiB aggregate captured input, 10,000 filesystem entries, 128 MiB
JSON/decompressed record, and 256 distinct Git history tips. Oversized evidence stays in its workspace with an
explicit archive-limit reason for a separate archival operation; it is never
silently discarded. Clean tracked files are hashed with a fixed-size buffer and
recovered from Git, so large byte-identical assets do not consume the captured-byte
budget. Raw bytes that differ from the index despite Git reporting clean (for
example line-ending normalization or a lossy clean filter) are preserved as
bounded file overlays. Compressed records are read with a bounded decompression limit.

A cooperative cancellation or timeout may still publish a valid terminal receipt.
After verified child shutdown the bot reads and validates that same correlated
receipt without launching another command, archives state and clears quarantine.
`reconciled-stop.json` preserves the raw receipt status separately from the bot
cancellation/timeout outcome. Cancellation always wins over a late `completed`
receipt: no native finalization or delivery runs. Missing, foreign or invalid
receipts and uncertain child termination keep the durable hold.

The dedicated CLI is the configuration surface. Chat, TUI, Observer MCP and the
operator skill use the existing task/report views and link to these commands;
they do not gain independent backend editors or scheduler paths.


For the intelligent automation terminology map and maintenance boundaries, see
`docs/intelligent-automation.md`.


## 9. Home operator

When `HOME_OPERATOR_ENABLED=true`, the bot auto-starts a dedicated agent session
(Claude Code or Codex) in a fixed home directory. That session becomes the default
chat target whenever no project is selected — so you can manage the whole fleet by
talking to it directly: it drives `tcb send`, `tcb open`, and the rest of the CLI,
plus the `tmux-claude-bot` AI skill.

**Enable it** during setup (the wizard asks, default no) or manually:

```bash
HOME_OPERATOR_ENABLED=true    # enable
HOME_OPERATOR_AGENT=claude    # claude (default) or codex
HOME_OPERATOR_DIR=            # blank → <state-dir>/home (auto-created)
```

**Usage notes:**

- `/home` — switch a Telegram or Feishu/Lark channel back to the operator at any time.
- The operator runs `--dangerously-skip-permissions` (it can't respond to interactive
  prompts — messages to it go straight to the agent).
- It is excluded from project work targets; `tcb send` and relay commands refuse
  it as a target to avoid loops.
- The dashboard shows it as "home operator", not a work project.

---

## 10. Daily task audit

The daily task audit checks the previous Singapore calendar day for actively
discovered scheduled tasks and explicit task records. It is the bot's
self-check/self-healing task for hosted schedules: launchd service health, Loop
Engineering jobs, and local monitors that report through `tcb task report`. It
can ask the Loop Supervisor to repair bot-owned failures on a configured branch,
then sends the final success/failure/missing summary with the repair dispatch
result to Telegram and/or Feishu.

```bash
TASK_AUDIT_ENABLED=true
TASK_AUDIT_SCHEDULE=0 2 * * *     # UTC; 10:00 Singapore time
TASK_AUDIT_TICK_MS=300000
TASK_AUDIT_CHANNEL=both           # telegram | lark | both
TASK_AUDIT_AUTO_REPAIR=true
TASK_AUDIT_REPO_PATH=/path/to/tmux-claude-bot
TASK_AUDIT_REPAIR_BRANCH=dev
TASK_AUDIT_REPAIR_WORKTREE_ISOLATION=isolated
SYSTEM_SELF_HEAL_ENABLED=true
SYSTEM_SELF_HEAL_TICK_MS=3600000
SYSTEM_SELF_HEAL_AGENT_SWEEP_ENABLED=true
```

Run the same audit immediately through the running bot:

```bash
tcb task audit --force
tcb task audit --force --json
```

The audit actively discovers tmux-claude-bot-owned launchd jobs and
loop-engineering schedules, then merges that expected-task list with the shared
ledger. Loop Engineering writes to the ledger automatically. Article monitors,
radar monitors, and other local jobs should
call `tcb task report` from their own scheduler or status exporter because their
domain-specific health rules belong in the owning project. Auto-repair is
deliberately scoped: the supervisor must inspect evidence, classify each
failure, fix only tmux-claude-bot bugs on the repair branch, run
`pnpm verify:local`, review the diff, and commit verified fixes.
Target-project failures and external service, auth, or network failures are
reported as blockers rather than patched blindly.

The system self-heal tick is the hourly counterpart to the daily summary. It
does not force the daily audit notification schedule, but it does reconcile
terminal WorkOrders, ledger repair state, repair queue ownership, and configured
project-recovery candidates. When existing evidence is enough to proceed, it
uses the same repair queues, Loop Supervisor admission checks, worktree
isolation, and verification policy as Daily Task Audit repair. With
`SYSTEM_SELF_HEAL_AGENT_SWEEP_ENABLED=true`, the same tick also queues a broad
active-agent self-heal prompt through operator-equivalent admission, while
keeping the WorkOrder notification mode autonomous, so automation can inspect
across files, logs, state, queue artifacts, and PR/CI evidence with the same
open-ended mandate as an operator asking whether the last 24 hours completed
normally. The prompt must not shrink to a fixed checklist: when it finds an
abnormality, it also investigates why existing automation did not detect, retry,
or repair it without a manual prompt, and fixes that bot-owned automation gap when evidence
is sufficient. If ordinary admission blocks the broad sweep before a WorkOrder is
queued, the tick records a `system-self-heal` ledger occurrence as
`skipped/not-needed` with the exact wait reason. A later hourly sweep retries
through normal admission; the skipped occurrence does not mean an investigation
executed or the underlying tasks recovered. Actual preparation failures remain
`failed/pending` for repair. Disable the whole tick only for deliberate maintenance windows with
`SYSTEM_SELF_HEAL_ENABLED=false` or `SYSTEM_SELF_HEAL_TICK_MS=0`; disable only
the broad agent sweep with `SYSTEM_SELF_HEAL_AGENT_SWEEP_ENABLED=false`.

The audit also checks its own previous execution. If the previous daily audit
failed, timed out, could not dispatch auto-repair, or only partially delivered
its final notification, the next audit records a `daily-audit:self:<scheduledAt>`
self-repair item and routes it through the same auto-repair pipeline. Active
self-repair items are not re-dispatched while their repair status is `running`,
which prevents recursive repair storms.

---

## 11. Managing the service

The bot is a managed, auto-restarting service. **Restart via the service manager**,
not the dev scripts (the manager respawns it):

```bash
# macOS (launchd)
launchctl kickstart -k "gui/$(id -u)/com.octopusgarage.tmux-claude-bot"
# Linux (systemd --user)
systemctl --user restart tmux-claude-bot
# either OS, via the CLI
tcb service restart
```

To pick up source changes, deploy a fresh build: `node dist/cli.js install` (or
re-run `install.sh`), which rebuilds `dist/` before restarting.

---

## 12. Troubleshooting

- **Bot not responding** → `tcb doctor`; check exactly one bot process is running
  (multiple cause a Telegram 409); check network/proxy reachability.
- **"No session" / can't talk to a project** → `/resume` if it was accidentally
  exited, `/start` for a new agent session, or switch/open the project.
- **Mac sleeps at the wrong time** → inspect mode, phase, power source, and the
  fixed wake with `tcb power status`; see §5 for the scheduled setup sequence.
- **TUI says "can't reach the control socket"** → the bot isn't running; start the
  service.
- **Machine warm / slow** → `/sysload` or `tcb sysload` to spot a runaway process.
- **Logs** → `tcb logs --since 1h --run-id <id>` (CLI) or `/logs` (chat,
  owner-only). Chat `/logs` defaults to current-session WARN/ERROR records from
  the last hour; use `/logs N` for the last N current-session records or
  `/logs t_<trace>` for one trace. For an unfamiliar incident, begin with
  `tcb logs --summary --since 1h`; it reports record volume, malformed complete
  lines, top components, and repeated WARN/ERROR signatures without dumping the
  whole day.
- **Take over shows an unknown task state** → the candidate list and confirmation
  screen show process-bound task evidence. Codex helpers are omitted, and the
  exact open parent rollout identifies the session; child rollouts are not
  separate parent candidates. For Codex, `busy` means an unfinished typed root task, and
  `idle` means a completed or aborted root task. `unknown` means the bounded log
  read cannot establish that state, rather than a task failure. Processes with
  missing or ambiguous parent identity are omitted. Refresh the list if an old
  candidate button can no longer be confirmed safely.
- **Take over candidate order**: Telegram, Feishu/Lark and `tcb adopt` list
  candidates by their own session transcript's most recent update, newest first,
  across Claude and Codex. Unknown activity times appear last; equal times keep
  discovery order. This ordering does not infer whether a task is busy or idle.
- **After `tcb adopt`, typing prints raw escape sequences** (e.g. `d0;1:3u`, `s5;1:3u`)
  → the orphaned claude/codex process was killed by signal before it could reset the
  terminal's enhanced keyboard mode. Run one of these in the affected terminal:
  - `reset` (fastest, clears the screen)
  - `printf '\033[<u\033[<u\033[<u\033[>4;0m\033[?1004l\033[?2004l'` then press Enter
    (resets the mode without clearing the screen)
  - or close the terminal window and open a new one. Current bot versions reset the
    orphan's terminal automatically during takeover, so this only affects sessions
    adopted before the fix.
- **`tcb adopt` says the agent did not start** → inspect the managed pane with
  `/peek` or `tcb peek <session>`. New managed sessions disable oh-my-zsh automatic
  update prompts so shell startup should not swallow the pasted `claude`/`codex`
  command; if the pane still shows a shell prompt or command error, fix that shell
  prompt/start command and retry the adoption.

---

## Acknowledgements

Autopilot's core idea — engineering a feedback loop that watches a coding agent in
its session pane and keeps nudging it forward so it never stalls mid-task — is owed to
**[ForgeFlow](https://github.com/Kingson4Wu/ForgeFlow)**, an earlier project that
pioneered exactly this feedback loop: observe the pane → decide by rules →
recover from stalls → repeat, driving an AI CLI (Claude / Gemini / Codex) through
long programming tasks unattended.

ForgeFlow runs that loop **locally** — one session, in the foreground, at the
machine. tmux-claude-bot carries the same idea to its **remote** form: the loop
becomes a long-running service you start, observe, and steer from anywhere —
Telegram, Feishu/Lark, or a terminal UI — across many projects at once, surviving
restarts, and grown with goal cycling, completion sentinels, human-in-the-loop
gates, usage and wall-clock budgets, and a safety governor. Where ForgeFlow is the
local origin of the loop, this is its remote, chat-native evolution. With thanks.

---

## Keeping this in sync

This manual is the canonical user-facing doc and **must track the features**. When
you add or change a user-facing command or feature:

1. update this file (and the linked [commands.md](commands.md) / [tui.md](tui.md));
2. `tests/docs-contract.test.ts` enforces the enumerable surfaces — every CLI command
   (`tcb …`) must be named here, every chat command must be in commands.md, and this
   manual must link the references — so drift fails CI rather than rotting silently.


## Remote Access Security

Remote identity allowlists cannot detect a stolen allowed account. Optional
local authenticator enrollment adds chat grants lasting 24 hours by default.
Configure future grants with `tcb security grant-hours <hours>`. Authorization
is checked once at ingress; queued and running work continues after locking or
expiry. Run `tcb security status --json` to inspect migration state and `tcb security setup` in a trusted
local terminal to enable protection immediately. Existing installs retain access
until enrollment. In chat, use `/unlock`, approve privately with
`/approve <request-id> <code>`, and `/lock` when finished. Local revoke, recovery,
queue behavior and host-isolation limits are documented in [security.md](security.md).


### Optional RalphWorks PR review passes

PR review retains native discovery, repair, GitHub decisions, consecutive-pass
counts, CI/mergeability checks and final acceptance. An operator can explicitly
select `projects[].pullRequestReview.reviewer` or
`prReview.repositories[].reviewer` with `kind: ralphworks` for individual immutable
review passes. Native remains the default. Workspace reviewer opt-in is rejected;
this selector does not change task implementation selection or harness behavior.
Project selection requires `execution.agent: true` and `runner.kind:
agent-supervised`; repository review already requires supervised execution.

```bash
tcb loop pr-review get /path/to/loop.yaml project example
tcb loop pr-review set /path/to/loop.yaml project example ralphworks --runtime local
tcb loop pr-review set /path/to/loop.yaml repository example ralphworks --profile builtin:code-review
tcb loop pr-review set /path/to/loop.yaml project example native
```

The same non-secret primitive parameters, redaction, opaque runtime references
and credential rejection rules apply. Each configured reviewer is cloned into
its matching WorkOrder; it cannot authorize provider APIs in bot-owned code.
For each candidate and exact base/head revision, the supervisor invokes:

```bash
tcb loop pr-review pass /path/to/work-order.json 42 --repository example/repository --base <base-sha> --head <head-sha> --timeout-minutes 10
```

The command reads the stored WorkOrder and invokes the public external boundary
for one pass using `builtin:code-review` by default. Its JSON report is
`CODE_REVIEW.json`, distinct from the implementation security report
`SECURITY_REPORT.md`. The bot binds evidence to repository, candidate number,
base/head and diff digest. Findings and incomplete reports never count as a
clean pass; external failure never silently falls back to native review. Source
and Git mutations during the external review pass are rejected. Bounded native
repairs still follow existing policy; every new revision invalidates previous
clean-pass counts. The configured consecutive clean passes must all match the
current revision before approval or merge. Every PR decision records the exact
`reviewedHeadSha`. The independent bot gate verifies revision-bound evidence
alongside normal CI and delivery checks. A pass timeout can shorten the stored
WorkOrder deadline; it cannot extend it. Reports and receipts remain preserved
and must never be edited to force acceptance.

Review snapshots remain available through the final gate. Once the parent
WorkOrder is terminal, startup and Loop tick reconciliation archive and remove
its snapshots using the existing failure-retention policy, even if the parent
execution checkout is already gone. Pass records, receipts, logs and archived
Ralph state remain in the run directory; `CODE_REVIEW.json` is retained beside
the pass records, and `workspace-cleanup.json` points to the verified shared
recovery archive. Git history, the index and local file bytes are preserved by
the same recovery mechanism used for execution worktrees. A terminal parent
cannot start another pass.

Active review locks, live worker ownership, retained leases, quarantine,
mismatched identities and unavailable process inspection retain the snapshot.
Cleanup checks same-user open files and working directories before removal;
`lsof` must be available. Failed archival is retried by normal reconciliation.
No additional schedule or retention setting is needed.

External PR review binds every clean pass to one complete frozen base/head/diff identity. Immediately before delivery, re-read the current PR state and merge with `--match-head-commit` set to the reviewed head. Post-merge API state cannot independently reconstruct whether the base moved immediately before the merge; native CI, mergeability and branch policy remain required.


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
