import { EventEmitter, once } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSystemPowerHistoryProbe } from "../../src/core/power/power-history.js";

const processMocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  execFileSync: vi.fn(() => {
    throw Object.assign(new Error("bounded output exceeded"), { code: "ENOBUFS" });
  }),
}));
vi.mock("node:child_process", () => processMocks);

function fixture() {
  return Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    kill: vi.fn(() => true),
  });
}

const wake = "2026-08-12 09:15:00 +0800 Wake                 Wake from Deep Idle due to rtc";

describe("bounded system power history probe", () => {
  let child: ReturnType<typeof fixture>;
  beforeEach(() => {
    vi.useFakeTimers();
    processMocks.spawn.mockReset();
    processMocks.execFileSync.mockClear();
    child = fixture();
    processMocks.spawn.mockReturnValue(child);
  });
  afterEach(() => {
    child.stdout.destroy();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("retains transitions after more than eight MiB of irrelevant system output", async () => {
    const result = createSystemPowerHistoryProbe("darwin")();
    const noise = `${"assertion detail ".repeat(100)}\n`;
    for (let index = 0; index < 6000; index += 1) child.stdout.write(noise);
    child.stdout.write(wake.slice(0, 35));
    child.stdout.write(wake.slice(35));
    child.emit("close", 0, null);

    expect(await result).toEqual({
      status: "available",
      detail: "read-only pmset power history",
      output: `${wake}\n`,
    });
    expect(processMocks.spawn).toHaveBeenCalledWith("/usr/bin/pmset", ["-g", "log"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    expect(child.kill).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves UTF-8 split across chunks and accepts an unterminated final row", async () => {
    const result = createSystemPowerHistoryProbe("darwin")();
    const bytes = Buffer.from(`${wake} 💡`);
    child.stdout.write(bytes.subarray(0, bytes.length - 2));
    child.stdout.write(bytes.subarray(bytes.length - 2));
    child.emit("close", 0, null);
    expect(await result).toMatchObject({ status: "available", output: `${wake} 💡\n` });
  });

  it.each(["nonzero", "error", "stream", "spawn"])(
    "rejects %s failures without accepting partial transition evidence",
    async (failure) => {
      if (failure === "spawn")
        processMocks.spawn.mockImplementation(() => {
          throw new Error("private diagnostic");
        });
      const result = createSystemPowerHistoryProbe("darwin")();
      if (failure !== "spawn") child.stdout.write(`${wake}\n`);
      if (failure === "nonzero") child.emit("close", 1, null);
      if (failure === "error") child.emit("error", new Error("private diagnostic"));
      if (failure === "stream") child.stdout.emit("error", new Error("private diagnostic"));
      expect(await result).toEqual({
        status: "failed",
        detail: "macOS power history probe failed",
      });
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("bounds a stalled process and ignores late success after timeout", async () => {
    const result = createSystemPowerHistoryProbe("darwin")();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toEqual({
      status: "failed",
      detail: "macOS power history probe timed out",
    });
    expect(child.kill).toHaveBeenCalledExactlyOnceWith("SIGKILL");
    expect(child.stdout.destroyed).toBe(true);
    child.stdout.emit("data", `${wake}\n`);
    child.emit("close", 0, null);
    expect((await result).status).toBe("failed");
    expect(child.kill).toHaveBeenCalledTimes(1);
  });

  it("rejects overdue close even before the deadline timer can run", async () => {
    const result = createSystemPowerHistoryProbe("darwin")();
    vi.spyOn(performance, "now").mockReturnValue(performance.now() + 5001);
    child.emit("close", 0, null);
    expect(await result).toMatchObject({
      status: "failed",
      detail: "macOS power history probe timed out",
    });
  });

  it("does not accept output assembled after the close handler crosses its deadline", async () => {
    const result = createSystemPowerHistoryProbe("darwin")();
    child.stdout.write(`${wake}\n`);
    const started = performance.now();
    vi.spyOn(performance, "now")
      .mockReturnValueOnce(started + 4999)
      .mockReturnValue(started + 5001);
    child.emit("close", 0, null);
    expect(await result).toMatchObject({
      status: "failed",
      detail: "macOS power history probe timed out",
    });
  });

  it.each(["line", "complete-line", "read", "retained"])(
    "fails closed at the %s byte bound",
    async (bound) => {
      const result = createSystemPowerHistoryProbe("darwin")();
      if (bound === "line" || bound === "complete-line")
        child.stdout.write("x".repeat(64 * 1024 + 1) + (bound === "complete-line" ? "\n" : ""));
      else {
        const chunk =
          bound === "read" ? `${"x".repeat(32 * 1024)}\n` : `${wake} ${"detail".repeat(1000)}\n`;
        for (let index = 0; index < 2100; index += 1) {
          child.stdout.write(chunk);
          if (child.kill.mock.calls.length > 0) break;
        }
      }
      expect(await result).toEqual({
        status: "failed",
        detail: "macOS power history exceeded bounded read limits",
      });
      expect(child.kill).toHaveBeenCalledExactlyOnceWith("SIGKILL");
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each(["", "  \n", "unexpected private output"])(
    "distinguishes empty input from unrecognized nonempty output %j",
    async (output) => {
      const result = createSystemPowerHistoryProbe("darwin")();
      child.stdout.write(output);
      child.emit("close", 0, null);
      expect(await result).toMatchObject({
        status: "available",
        output: output.trim() === "" ? "" : "unrecognized history",
      });
    },
  );

  it("does not launch a command on unsupported hosts", async () => {
    expect(await createSystemPowerHistoryProbe("linux")()).toMatchObject({ status: "unsupported" });
    expect(processMocks.spawn).not.toHaveBeenCalled();
  });

  it("reaps an actual owned probe process on deadline without a shell", async () => {
    const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    const realChild = actual.spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    const closed = once(realChild, "close");
    processMocks.spawn.mockReturnValue(realChild);
    try {
      const result = createSystemPowerHistoryProbe("darwin")();
      await vi.advanceTimersByTimeAsync(5000);
      expect(await result).toMatchObject({ status: "failed" });
      expect(await closed).toEqual([null, "SIGKILL"]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      realChild.kill("SIGKILL");
      await closed.catch(() => {});
    }
  });
});
