// The CI workflow's rules (docs/fork/testing.md): the repository is public and its pull requests run it, so
// no secrets, read-only permissions, GitHub's own runners, actions pinned to a commit, and nothing a pull
// request controls in a shell script. Also what a YAML parser doesn't see: references to steps, jobs,
// inputs and files that don't exist.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "../..");

type Step = { id?: string; if?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, unknown> };
type Job = { if?: string; needs?: string; "runs-on"?: string; "timeout-minutes"?: number; outputs?: Record<string, string>; steps: Step[] };
type Workflow = {
	on: Record<string, { inputs?: Record<string, unknown>; branches?: string[] } | null>;
	permissions?: Record<string, string>;
	jobs: Record<string, Job>;
};

const parse = (file: string) => Bun.YAML.parse(readFileSync(join(REPO, file), "utf8"));
const flow = parse(".github/workflows/ci.yml") as Workflow;
const setup = parse(".github/actions/setup-sol/action.yml") as { runs: { steps: Step[] } };
const jobs = Object.entries(flow.jobs);
const steps = [...jobs.flatMap(([, job]) => job.steps), ...setup.runs.steps];

describe("the CI workflow", () => {
	test("read-only, no secrets, never pull_request_target, never a self-hosted runner", () => {
		expect(flow.permissions).toEqual({ contents: "read" });
		expect(JSON.stringify(flow)).not.toMatch(/\bsecrets\b|github\.token/); // parsed: no comments
		for (const [name, job] of jobs) {
			expect([name, job["runs-on"]]).toEqual([name, expect.stringMatching(/^(ubuntu-latest|xcode-27)$/)]);
			expect(job["timeout-minutes"]).toBeGreaterThan(0);
		}
	});

	test("actions are pinned to a commit, and a checkout keeps no credentials", () => {
		for (const { uses, with: options } of steps) {
			if (!uses) continue;
			if (uses.startsWith("./")) expect(existsSync(join(REPO, uses, "action.yml"))).toBe(true);
			else expect(uses).toMatch(/^[\w-]+\/[\w./-]+@[0-9a-f]{40}$/);
			if (uses.startsWith("actions/checkout@")) expect(options?.["persist-credentials"]).toBe(false);
		}
	});

	test("no expression is pasted into a script: values go through env", () => {
		for (const { run } of steps) expect(run ?? "").not.toContain("${{");
	});

	test("run only on this repository", () => {
		for (const [name, job] of jobs) expect([name, job.if]).toEqual([name, expect.stringContaining("github.repository == 'weaselandfox/sol'")]);
	});

	test("a pull request's branch runs once: pushes count on main only; nothing runs on a schedule", () => {
		expect(flow.on.push).toEqual({ branches: ["main"] });
		expect(Object.keys(flow.on).sort()).toEqual(["pull_request", "push", "workflow_dispatch"]);
	});

	test("inputs, needed jobs and their outputs, step ids, scripts and compared paths exist", () => {
		const inputs = Object.keys(flow.on.workflow_dispatch?.inputs ?? {});
		for (const [, job] of jobs) {
			const source = JSON.stringify(job);
			const ids = job.steps.map((step) => step.id);
			for (const [, id] of source.matchAll(/\bsteps\.([\w-]+)\./g)) expect(ids).toContain(id);
			for (const [, name] of source.matchAll(/\binputs\.([\w-]+)/g)) expect(inputs).toContain(name);
			for (const [, script] of source.matchAll(/\.\/(scripts\/[\w-]+\.sh)/g)) expect(existsSync(join(REPO, script))).toBe(true);
			for (const [, name, output] of source.matchAll(/\bneeds\.([\w-]+)\.outputs\.([\w-]+)/g)) {
				expect(job.needs).toBe(name);
				expect(Object.keys(flow.jobs[name]?.outputs ?? {})).toContain(output);
			}
		}
		// A renamed path would never start the OS smoke again.
		const compared = flow.jobs.checks.steps.find(({ id }) => id === "changes")?.run?.match(/ -- ([^;]+);/)?.[1];
		const paths = compared?.split(/[\s\\]+/) ?? [];
		expect(paths).toContain("macos");
		for (const path of paths) expect([path, existsSync(join(REPO, path))]).toEqual([path, true]);
	});
});
