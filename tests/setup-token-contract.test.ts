import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const source = readFileSync(join(__dirname, "../src/scripts/setup.ts"), "utf8");
const start = source.indexOf("async function validateToken(");
const end = source.indexOf("\n}\n", start) + 2;
const compiled = ts.transpileModule(source.slice(start, end), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;

describe("setup token validation boundary", () => {
  it.each([
    [{ username: "sample_bot" }, "sample_bot"],
    [{}, null],
  ])("normalizes the optional Telegram username: %j", async (me, expected) => {
    const validate = runInNewContext(`${compiled}; validateToken`, {
      botFor: () => ({ api: { getMe: async () => me } }),
    }) as (token: string) => Promise<string | null>;
    expect(await validate("synthetic-token")).toBe(expected);
  });
  it("keeps failed token checks nullable", async () => {
    const validate = runInNewContext(`${compiled}; validateToken`, {
      botFor: () => ({
        api: {
          getMe: async () => {
            throw new Error("unauthorized");
          },
        },
      }),
    }) as (token: string) => Promise<string | null>;
    expect(await validate("synthetic-token")).toBeNull();
  });
});
