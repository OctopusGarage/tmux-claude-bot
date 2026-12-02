import * as fs from "node:fs";
import * as os from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  getLatestCodexReply,
  getRecentCodexConversations,
  listCodexSessions,
  parseCodexRounds,
  readCodexTurnCompletion,
} from "../src/core/agents/codex/codex-history.js";

const ROLLOUT = [
  `{"timestamp":"t1","type":"session_meta","payload":{"id":"abc","cwd":"/home/user/proj"}}`,
  `{"timestamp":"t2","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"给个仓库描述"}]}}`,
  `{"timestamp":"t3","type":"response_item","payload":{"type":"reasoning","role":null,"content":{}}}`,
  `{"timestamp":"t4","type":"response_item","payload":{"type":"function_call","payload":{}}}`,
  `{"timestamp":"t5","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"这是描述。"}]}}`,
].join("\n");

describe("parseCodexRounds", () => {
  it("pairs user input_text with assistant output_text, skipping reasoning/tool items", () => {
    const rounds = parseCodexRounds(ROLLOUT);
    expect(rounds).toHaveLength(1);
    expect(rounds[0]?.user).toBe("给个仓库描述");
    expect(rounds[0]?.assistant).toBe("这是描述。");
  });

  it("returns [] for empty / garbage input", () => {
    expect(parseCodexRounds("")).toEqual([]);
    expect(parseCodexRounds("not json\n{bad")).toEqual([]);
  });

  it("accumulates multiple assistant messages within one round", () => {
    const r = parseCodexRounds(
      [
        `{"payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"hi there friend"}]}}`,
        `{"payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"part1"}]}}`,
        `{"payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"part2"}]}}`,
      ].join("\n"),
    );
    expect(r[0]?.assistant).toBe("part1\npart2");
  });

  it("keeps an assistant message that arrives before any user turn (not dropped)", () => {
    // File starts with an assistant/system message (no preceding user round). It
    // must surface as its own anonymous round, not be silently dropped.
    const r = parseCodexRounds(
      [
        `{"payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"orphan reply"}]}}`,
        `{"payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"a real question"}]}}`,
        `{"payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"a real answer"}]}}`,
      ].join("\n"),
    );
    expect(r).toHaveLength(2);
    expect(r[0]?.user).toBe("");
    expect(r[0]?.assistant).toBe("orphan reply");
    expect(r[1]?.user).toBe("a real question");
    expect(r[1]?.assistant).toBe("a real answer");
  });

  it("does not merge an assistant reply into the prior round when the user turn was filtered (empty text)", () => {
    // The second user turn has no input_text (filtered to empty). Its assistant
    // reply must NOT bleed into the first round — it opens its own anonymous round.
    const r = parseCodexRounds(
      [
        `{"payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"first question"}]}}`,
        `{"payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"first answer"}]}}`,
        `{"payload":{"type":"message","role":"user","content":[{"type":"input_image","text":""}]}}`,
        `{"payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"second answer"}]}}`,
      ].join("\n"),
    );
    expect(r).toHaveLength(2);
    expect(r[0]?.user).toBe("first question");
    expect(r[0]?.assistant).toBe("first answer"); // not "first answer\nsecond answer"
    expect(r[1]?.user).toBe("");
    expect(r[1]?.assistant).toBe("second answer");
  });
});

describe("getLatestCodexReply", () => {
  function writeRollout(): string {
    const root = fs.mkdtempSync(join(os.tmpdir(), "codex-home-"));
    const dir = join(root, "sessions", "2026", "06", "11");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(join(dir, "rollout-x.jsonl"), ROLLOUT);
    return root;
  }

  it("returns the reply for the matching sent text from the newest cwd-matched rollout", async () => {
    const root = writeRollout();
    const reply = await getLatestCodexReply(root, "/home/user/proj", "给个仓库描述", null, 0, 0);
    expect(reply).toBe("这是描述。");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("returns null when sentText does not match the latest round (stale-reply guard)", async () => {
    const root = writeRollout();
    const reply = await getLatestCodexReply(
      root,
      "/home/user/proj",
      "an unrelated longer message",
      null,
      0,
      0,
    );
    expect(reply).toBeNull();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("returns null when no rollout matches the project cwd", async () => {
    const root = writeRollout();
    const reply = await getLatestCodexReply(root, "/nope", "给个仓库描述", null, 0, 0);
    expect(reply).toBeNull();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("uses an explicit rolloutPath over the newest cwd-matched rollout (same-cwd contention)", async () => {
    const root = writeRollout(); // rollout-x.jsonl → "这是描述。"
    const dir = join(root, "sessions", "2026", "06", "11");
    // A SECOND session in the SAME cwd, written more recently, with a different
    // reply — the cwd+mtime scan would pick this one (newer), which would be wrong
    // when the user is actually talking to the first session.
    const newer = join(dir, "rollout-newer.jsonl");
    fs.writeFileSync(
      newer,
      [
        `{"type":"session_meta","payload":{"id":"def","cwd":"/home/user/proj"}}`,
        `{"payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"给个仓库描述"}]}}`,
        `{"payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"WRONG SESSION"}]}}`,
      ].join("\n"),
    );
    fs.utimesSync(newer, 9_000_000, 9_000_000); // make it the newest by mtime

    const live = join(dir, "rollout-x.jsonl"); // the session the user is in
    const reply = await getLatestCodexReply(root, "/home/user/proj", "给个仓库描述", live, 0, 0);
    expect(reply).toBe("这是描述。"); // the explicit rollout, NOT the newer one
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe("getRecentCodexConversations", () => {
  const MULTI = [
    `{"timestamp":"t1","type":"session_meta","payload":{"id":"abc","cwd":"/home/user/proj"}}`,
    `{"payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"first question"}]}}`,
    `{"payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"first answer"}]}}`,
    `{"payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"second question"}]}}`,
    `{"payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"second answer"}]}}`,
  ].join("\n");

  function writeRollout(text = MULTI): string {
    const root = fs.mkdtempSync(join(os.tmpdir(), "codex-home-"));
    const dir = join(root, "sessions", "2026", "06", "11");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(join(dir, "rollout-x.jsonl"), text);
    return root;
  }

  it("returns rounds newest-first from the cwd-matched rollout", async () => {
    const root = writeRollout();
    const rounds = await getRecentCodexConversations(root, "/home/user/proj");
    expect(rounds).toHaveLength(2);
    expect(rounds[0]?.user).toBe("second question");
    expect(rounds[0]?.assistant).toBe("second answer");
    expect(rounds[1]?.user).toBe("first question");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("honours the limit, keeping the most recent rounds", async () => {
    const root = writeRollout();
    const rounds = await getRecentCodexConversations(root, "/home/user/proj", 1);
    expect(rounds).toHaveLength(1);
    expect(rounds[0]?.user).toBe("second question");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("returns [] when no rollout matches the project cwd", async () => {
    const root = writeRollout();
    expect(await getRecentCodexConversations(root, "/nope")).toEqual([]);
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe("listCodexSessions", () => {
  function meta(id: string, cwd: string): string {
    return JSON.stringify({ type: "session_meta", payload: { type: "session_meta", id, cwd } });
  }

  function setup(): string {
    const root = fs.mkdtempSync(join(os.tmpdir(), "codex-home-"));
    const dir = join(root, "sessions", "2026", "06", "11");
    fs.mkdirSync(dir, { recursive: true });
    // Two sessions for the project, one for another cwd, and a torn file.
    fs.writeFileSync(
      join(dir, "rollout-a.jsonl"),
      meta("019d3003-2649-7c40-a990-dc49ebb6ec3e", "/home/user/proj"),
    );
    fs.writeFileSync(
      join(dir, "rollout-b.jsonl"),
      meta("019d4444-2649-7c40-a990-dc49ebb6ec3e", "/home/user/proj"),
    );
    fs.writeFileSync(join(dir, "rollout-c.jsonl"), meta("other", "/somewhere/else"));
    fs.writeFileSync(join(dir, "torn.jsonl"), "{not json");
    // Make rollout-b the newest so it sorts first.
    const future = new Date(Date.now() + 60_000);
    fs.utimesSync(join(dir, "rollout-b.jsonl"), future, future);
    return root;
  }

  it("lists cwd-matched sessions newest-first by mtime, keeping UUIDv7 ids", async () => {
    const root = setup();
    const sessions = await listCodexSessions(root, "/home/user/proj");
    expect(sessions.map((s) => s.sessionId)).toEqual([
      "019d4444-2649-7c40-a990-dc49ebb6ec3e",
      "019d3003-2649-7c40-a990-dc49ebb6ec3e",
    ]);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("honours the limit", async () => {
    const root = setup();
    const sessions = await listCodexSessions(root, "/home/user/proj", 1);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.sessionId).toBe("019d4444-2649-7c40-a990-dc49ebb6ec3e");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("returns [] when sessions dir is absent or nothing matches", async () => {
    const root = setup();
    expect(await listCodexSessions(root, "/nope")).toEqual([]);
    const empty = fs.mkdtempSync(join(os.tmpdir(), "codex-home-"));
    expect(await listCodexSessions(empty, "/home/user/proj")).toEqual([]);
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(empty, { recursive: true, force: true });
  });
});

describe("managed Codex turn evidence", () => {
  const sentAt = Date.parse("2026-10-26T10:00:00Z");
  const prompt = "The exact current WorkOrder";
  const event = (type: string, payload: object, timestamp = sentAt + 1) =>
    `${JSON.stringify({ timestamp: new Date(timestamp).toISOString(), type, payload })}\n`;
  const started = (id = "root", root = id, timestamp?: number) =>
    event("event_msg", { type: "task_started", turn_id: id, root_turn_id: root }, timestamp);
  const user = (text = prompt) =>
    event("response_item", {
      type: "message",
      role: "user",
      content: [{ type: "input_text", text }],
    });
  const assistant = (text = "actual final") =>
    event("response_item", {
      type: "message",
      role: "assistant",
      content: [{ type: "output_text", text }],
    });
  const terminal = (id = "root", root = id, type = "task_complete") =>
    event("event_msg", { type, turn_id: id, root_turn_id: root });
  async function fixture(existing = "") {
    const dir = fs.mkdtempSync(join(os.tmpdir(), "codex-bound-turn-"));
    const path = join(dir, "rollout.jsonl");
    fs.writeFileSync(
      path,
      `${JSON.stringify({ type: "session_meta", payload: { id: "live" } })}\n${existing}`,
    );
    const baseline = await readCodexTurnCompletion(path, "live", prompt, Infinity);
    if (baseline.cursor === undefined) throw new Error("missing baseline cursor");
    return { path, cursor: baseline.cursor };
  }

  it("excludes an identical old prompt by the pre-submit cursor even at the same timestamp", async () => {
    const { path, cursor } = await fixture(
      started() + user() + assistant("old marker") + terminal(),
    );
    expect(await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor)).toMatchObject({
      status: "pending",
      output: "",
    });
    fs.appendFileSync(path, started("new") + user() + assistant("fresh result") + terminal("new"));
    expect(await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor)).toMatchObject({
      status: "completed",
      output: "fresh result",
    });
  });

  it("requires exact prompt text, not fuzzy containment", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(
      path,
      started() + user(`prior ${prompt} unrelated suffix`) + assistant() + terminal(),
    );
    expect(await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor)).toMatchObject({
      status: "pending",
      output: "",
    });
  });

  it("requires a fresh task start, not just user text and a terminal event", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(
      path,
      started("root", "root", sentAt - 1) + user() + assistant() + terminal(),
    );
    expect(await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor)).toMatchObject({
      status: "pending",
      output: "",
    });
  });

  it("ignores child and foreign terminal events until the matched root completes", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(
      path,
      started() +
        user() +
        assistant("still active") +
        started("child", "root") +
        terminal("child", "root") +
        terminal("foreign"),
    );
    const active = await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor);
    expect(active.status).toBe("running");
    fs.appendFileSync(path, terminal());
    expect(
      await readCodexTurnCompletion(path, "live", prompt, sentAt, active.cursor),
    ).toMatchObject({ status: "completed", output: "still active" });
  });

  it("recognizes a matching abort as a terminal failure", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(path, started() + user() + terminal("root", "root", "turn_aborted"));
    expect(await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor)).toMatchObject({
      status: "aborted",
    });
  });

  const goalStarted = (id = "goal-1", parent = "root", root = "root", trigger = "goal") =>
    event("event_msg", {
      type: "task_started",
      turn_id: id,
      root_turn_id: root,
      turn_attribution: {
        turn_id: id,
        root_turn_id: root,
        parent_turn_id: parent,
        turn_trigger: trigger,
      },
    });

  it("waits for serial goal continuations without losing the submitted root binding", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(
      path,
      started() +
        user() +
        assistant("root marker") +
        terminal() +
        goalStarted() +
        user("Continue goal"),
    );
    const active = await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor);
    expect(active).toMatchObject({
      status: "running",
      cursor: { turn: { id: "root", matched: true } },
    });
    expect(await readCodexTurnCompletion(path, "live", prompt, Infinity)).toMatchObject({
      status: "running",
    });
    fs.appendFileSync(
      path,
      assistant("first continuation") +
        terminal("goal-1", "root") +
        goalStarted("goal-2", "goal-1") +
        user("Continue again") +
        assistant("last continuation") +
        terminal("goal-2", "root"),
    );
    expect(
      await readCodexTurnCompletion(path, "live", prompt, sentAt, active.cursor),
    ).toMatchObject({
      status: "completed",
      output: "root marker\nfirst continuation\nlast continuation",
    });
    expect(await readCodexTurnCompletion(path, "live", prompt, Infinity)).toMatchObject({
      status: "pending",
    });
  });

  it("recognizes a completed goal chain read in one batch", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(
      path,
      started() +
        user() +
        assistant("root marker") +
        terminal() +
        goalStarted() +
        user("Continue goal") +
        assistant("goal done") +
        terminal("goal-1", "root"),
    );
    expect(await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor)).toMatchObject({
      status: "completed",
      output: "root marker\ngoal done",
    });
  });

  it("does not release a goal continuation before its input record arrives", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(path, started() + user() + terminal() + goalStarted());
    const active = await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor);
    expect(active.status).toBe("running");
    fs.appendFileSync(path, user("Continue") + assistant() + terminal("goal-1", "root"));
    expect(
      await readCodexTurnCompletion(path, "live", prompt, sentAt, active.cursor),
    ).toMatchObject({ status: "completed" });
  });

  it("retains bounded root acceptance output when continuation output exceeds the cap", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(
      path,
      started() +
        user() +
        assistant("root acceptance marker") +
        terminal() +
        goalStarted() +
        user("Continue") +
        assistant("a".repeat(700_000)) +
        assistant("b".repeat(700_000)) +
        terminal("goal-1", "root"),
    );
    let result = await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor);
    while (result.cursor?.atEnd === false) {
      result = await readCodexTurnCompletion(path, "live", prompt, sentAt, result.cursor);
    }
    expect(result.status).toBe("completed");
    expect(result.output.startsWith("root acceptance marker")).toBe(true);
    expect(result.output.length).toBeLessThanOrEqual(1024 * 1024);
    expect(result.output.endsWith("b".repeat(100))).toBe(true);
  });

  it("keeps initial readiness closed for an unlinked child after root completion", async () => {
    const { path } = await fixture();
    fs.appendFileSync(
      path,
      started() + terminal() + goalStarted("goal-1", "foreign") + terminal("goal-1", "root"),
    );
    expect(await readCodexTurnCompletion(path, "live", prompt, Infinity)).toMatchObject({
      status: "running",
    });
  });

  it("cannot use a goal continuation to erase a root abort", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(
      path,
      started() +
        user() +
        terminal("root", "root", "turn_aborted") +
        goalStarted() +
        user("Continue") +
        terminal("goal-1", "root"),
    );
    expect(await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor)).toMatchObject({
      status: "pending",
      output: "",
    });
  });

  it("rejects inconsistent goal attribution", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(
      path,
      started() +
        user() +
        terminal() +
        event("event_msg", {
          type: "task_started",
          turn_id: "goal-1",
          root_turn_id: "root",
          turn_attribution: {
            turn_id: "different",
            root_turn_id: "root",
            parent_turn_id: "root",
            turn_trigger: "goal",
          },
        }) +
        user("Continue") +
        terminal("goal-1", "root"),
    );
    expect(await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor)).toMatchObject({
      status: "pending",
      output: "",
    });
  });

  it("requires the active goal's terminal identity and preserves aborts", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(
      path,
      started() +
        user() +
        terminal() +
        goalStarted() +
        user("Continue") +
        terminal("foreign", "root") +
        terminal(),
    );
    const active = await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor);
    expect(active.status).toBe("running");
    fs.appendFileSync(path, terminal("goal-1", "root", "turn_aborted"));
    expect(
      await readCodexTurnCompletion(path, "live", prompt, sentAt, active.cursor),
    ).toMatchObject({ status: "aborted" });
  });

  it.each([
    ["goal-1", "foreign", "root", "goal"],
    ["goal-1", "root", "foreign", "goal"],
    ["goal-1", "root", "root", "user"],
  ])("does not adopt an unlinked continuation %s/%s/%s/%s", async (id, parent, root, trigger) => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(
      path,
      started() +
        user() +
        terminal() +
        goalStarted(id, parent, root, trigger) +
        user("Other input") +
        assistant("foreign result") +
        terminal(id, root),
    );
    expect(await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor)).toMatchObject({
      status: "pending",
      output: "",
    });
  });

  it("rejects changed live session, fork file and missing transcript instead of cwd fallback", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(path, started() + user() + assistant() + terminal());
    const fork = `${path}.fork`;
    fs.copyFileSync(path, fork);
    expect(await readCodexTurnCompletion(path, "different", prompt, sentAt, cursor)).toMatchObject({
      status: "unavailable",
    });
    expect(await readCodexTurnCompletion(fork, "live", prompt, sentAt, cursor)).toMatchObject({
      status: "unavailable",
    });
    expect(await readCodexTurnCompletion(`${path}.missing`, "live", prompt, sentAt)).toMatchObject({
      status: "unavailable",
    });
  });

  it("does not treat partial terminal JSON as completion and resumes from the last complete line", async () => {
    const { path, cursor } = await fixture();
    const done = terminal();
    fs.appendFileSync(path, started() + user() + assistant() + done.slice(0, -8));
    const pending = await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor);
    expect(pending.status).toBe("running");
    fs.appendFileSync(path, done.slice(-8));
    expect(
      await readCodexTurnCompletion(path, "live", prompt, sentAt, pending.cursor),
    ).toMatchObject({ status: "completed", output: "actual final" });
  });

  it("captures the baseline without parsing inherited history", async () => {
    const { path, cursor } = await fixture(
      `${"x".repeat(3 * 1024 * 1024)}\n${started()}${terminal()}`,
    );
    fs.appendFileSync(path, started() + user() + assistant() + terminal());
    expect(await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor)).toMatchObject({
      status: "completed",
      output: "actual final",
    });
  });
  it.each(["task_complete", "turn_aborted"])(
    "finds the root start before the initial tail for %s",
    async (type) => {
      const { path } = await fixture();
      fs.appendFileSync(
        path,
        started() + assistant("x".repeat(2 * 1024 * 1024)) + terminal("root", "root", type),
      );
      const baseline = await readCodexTurnCompletion(path, "live", prompt, Infinity);
      expect(baseline).toMatchObject({
        status: "pending",
        output: "",
        cursor: { offset: fs.statSync(path).size },
      });
      fs.appendFileSync(
        path,
        started("fresh") + user() + assistant("fresh output") + terminal("fresh"),
      );
      expect(
        await readCodexTurnCompletion(path, "live", prompt, sentAt, baseline.cursor),
      ).toMatchObject({ status: "completed", output: "fresh output" });
    },
  );
  it.each([terminal("child", "root"), terminal() + started("new-root")])(
    "keeps a long history running without a matching latest root terminal: %s",
    async (ending) => {
      const { path } = await fixture();
      fs.appendFileSync(path, started() + assistant("x".repeat(2 * 1024 * 1024)) + ending);
      expect(await readCodexTurnCompletion(path, "live", prompt, Infinity)).toMatchObject({
        status: "running",
      });
    },
  );
  it("fails closed when the root start exceeds the bounded initial history search", async () => {
    const { path } = await fixture();
    fs.appendFileSync(path, started() + assistant("x".repeat(9 * 1024 * 1024)) + terminal());
    expect(await readCodexTurnCompletion(path, "live", prompt, Infinity)).toMatchObject({
      status: "unavailable",
    });
  });
  it("does not establish idle preflight from a torn or malformed trailing record", async () => {
    const { path } = await fixture();
    fs.appendFileSync(path, started().slice(0, -8));
    expect(await readCodexTurnCompletion(path, "live", prompt, Infinity)).toMatchObject({
      status: "unavailable",
    });
    fs.appendFileSync(path, "invalid-json\n");
    expect(await readCodexTurnCompletion(path, "live", prompt, Infinity)).toMatchObject({
      status: "unavailable",
    });
  });
  it.each([
    "# AGENTS.md instructions\nThese AGENTS instructions replace earlier instructions. Mesh help: http://127.0.0.1:54321/v1/help",
    "Please continue with the same task and preserve the existing acceptance checks.",
  ])(
    "retains exact prompt binding through a later same-root context or steering USER: %s",
    async (context) => {
      const { path, cursor } = await fixture();
      fs.appendFileSync(path, started() + user() + assistant("before context"));
      const bound = await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor);
      expect(bound.status).toBe("running");
      fs.appendFileSync(path, user(context) + assistant("after context") + terminal());
      expect(
        await readCodexTurnCompletion(path, "live", prompt, sentAt, bound.cursor),
      ).toMatchObject({ status: "completed", output: "before context\nafter context" });
    },
  );

  it("recognizes same-root abort after a runtime context USER", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(
      path,
      started() +
        user() +
        user("Updated AGENTS instructions") +
        terminal("root", "root", "turn_aborted"),
    );
    expect(await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor)).toMatchObject({
      status: "aborted",
    });
  });

  it("never binds a root that did not receive the exact current prompt", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(
      path,
      started() +
        user("Another task") +
        user("Updated AGENTS instructions") +
        assistant() +
        terminal(),
    );
    expect(await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor)).toMatchObject({
      status: "pending",
      output: "",
    });
  });

  it("resets prior binding on a new root despite later context USER records", async () => {
    const { path, cursor } = await fixture();
    fs.appendFileSync(
      path,
      started() +
        user() +
        assistant("old active output") +
        started("new-root") +
        user("Updated AGENTS instructions") +
        terminal("new-root"),
    );
    expect(await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor)).toMatchObject({
      status: "pending",
      output: "",
    });
  });

  it.each(["task_complete", "turn_aborted"])(
    "invalidates a prior %s when a later USER arrives",
    async (type) => {
      const { path, cursor } = await fixture();
      fs.appendFileSync(
        path,
        started() +
          user() +
          assistant() +
          terminal("root", "root", type) +
          user("Updated AGENTS instructions"),
      );
      expect(await readCodexTurnCompletion(path, "live", prompt, sentAt, cursor)).toMatchObject({
        status: "pending",
        output: "",
      });
    },
  );
});
