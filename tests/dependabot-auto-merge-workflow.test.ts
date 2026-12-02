import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const root = join(__dirname, "..");

type Workflow = {
  jobs: {
    "auto-merge": {
      if?: string;
      steps: Array<{ name?: string; if?: string; run?: string; with?: Record<string, unknown> }>;
    };
  };
};

const readWorkflow = (): Workflow =>
  parse(
    readFileSync(join(root, ".github/workflows/dependabot-auto-merge.yml"), "utf8"),
  ) as Workflow;

describe("Dependabot auto-merge workflow", () => {
  it("keeps Dependabot PRs in the auto-merge lane even when GitHub opens security updates against main", () => {
    const workflow = readWorkflow();
    const job = workflow.jobs["auto-merge"];

    expect(job.if).toContain("github.event.pull_request.user.login == 'dependabot[bot]'");
    expect(job.if).toContain("github.event.pull_request.user.login == 'app/dependabot'");
    expect(job.if).not.toContain("github.event.pull_request.base.ref == 'dev'");
    expect(job.steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "Retarget Dependabot PR to dev",
          if: "github.event.pull_request.base.ref != 'dev'",
          run: expect.stringContaining('gh pr edit "$PR_URL" --base dev'),
        }),
      ]),
    );
  });

  it("enables squash auto-merge after retargeting and branch refresh for patch or minor updates", () => {
    const workflow = readWorkflow();
    const steps = workflow.jobs["auto-merge"].steps;
    const stepNames = steps.map((step) => step.name);

    expect(stepNames.indexOf("Retarget Dependabot PR to dev")).toBeLessThan(
      stepNames.indexOf("Fetch Dependabot metadata"),
    );
    expect(steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "Fetch Dependabot metadata",
          with: expect.objectContaining({
            "skip-commit-verification": "true",
            "skip-verification": "true",
          }),
        }),
      ]),
    );
    expect(stepNames.indexOf("Refresh Dependabot branch from dev")).toBeLessThan(
      stepNames.indexOf("Enable auto-merge into dev"),
    );
    expect(workflow.jobs["auto-merge"].steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "Enable auto-merge into dev",
          run: expect.stringContaining('gh pr merge --auto --squash "$PR_URL"'),
        }),
      ]),
    );
  });
});

// Execute the workflow's actual shell, with deterministic GitHub and clock stubs.
describe("Dependabot transient recovery", () => {
  for (const [scenario, expectedCalls, expectedStatus] of [
    ["transient", 2, 0],
    ["exhausted", 3, 1],
    ["permanent", 1, 1],
  ] as const) {
    it(`bounds ${scenario} failures without bypassing merge gates`, () => {
      const directory = mkdtempSync(join(tmpdir(), "dependabot-retry-"));
      try {
        writeFileSync(
          join(directory, "gh"),
          `#!/bin/bash
count=0
[ ! -f "$CALLS" ] || count=$(cat "$CALLS")
count=$((count + 1))
echo "$count" > "$CALLS"
if [ "$SCENARIO" = transient ] && [ "$count" -gt 1 ]; then exit 0; fi
if [ "$SCENARIO" = permanent ]; then echo 'GraphQL: Resource not accessible by integration' >&2
else echo 'GraphQL: Something went wrong while executing your query' >&2; fi
exit 1
`,
          { mode: 0o700 },
        );
        writeFileSync(join(directory, "sleep"), "#!/bin/bash\nexit 0\n", { mode: 0o700 });
        const run = readWorkflow().jobs["auto-merge"].steps.find(
          (step) => step.name === "Enable auto-merge into dev",
        )?.run;
        expect(run).toBeDefined();
        const result = spawnSync("bash", ["-e", "-c", run ?? "exit 99"], {
          env: {
            ...process.env,
            PATH: `${directory}:${process.env.PATH}`,
            CALLS: join(directory, "calls"),
            SCENARIO: scenario,
            PR_URL: "https://github.com/example/project/pull/1",
          },
          encoding: "utf8",
          timeout: 5000,
        });
        expect(result.status).toBe(expectedStatus);
        expect(readFileSync(join(directory, "calls"), "utf8").trim()).toBe(String(expectedCalls));
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    });
  }
});
