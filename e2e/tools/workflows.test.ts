// The e2e workflows' rules (docs/fork/testing.md): the repository is public and its pull
// requests run them, so no secrets, read-only permissions, GitHub's own runners, actions pinned to
// a commit, and nothing a pull request controls in a shell script. Also what a YAML parser doesn't
// see: references to steps, inputs and files that don't exist.

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "../..");
const WORKFLOWS = ".github/workflows";

type Step = { id?: string; if?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, unknown> };
type Job = { if?: string; uses?: string; with?: Record<string, unknown>; "runs-on"?: string; "timeout-minutes"?: number; steps?: Step[] };
type Workflow = {
	on: Record<string, { inputs?: Record<string, unknown>; branches?: string[] } | null>;
	permissions?: Record<string, string>;
	jobs: Record<string, Job>;
};

const files = [
	...readdirSync(join(REPO, WORKFLOWS)).filter((name) => /^e2e.*\.yml$/.test(name)).map((name) => `${WORKFLOWS}/${name}`),
	".github/actions/setup-sol/action.yml",
];
const text = (file: string) => readFileSync(join(REPO, file), "utf8");
const workflows = files.filter((file) => file.startsWith(WORKFLOWS)).map((file) => ({ file, flow: Bun.YAML.parse(text(file)) as Workflow }));
const jobs = workflows.flatMap(({ file, flow }) => Object.entries(flow.jobs).map(([name, job]) => ({ file, flow, name, job })));
const steps = [
	...jobs.flatMap(({ job }) => job.steps ?? []),
	...(Bun.YAML.parse(text(files[files.length - 1])) as { runs: { steps: Step[] } }).runs.steps,
];

describe("e2e workflows", () => {
	test("read-only, no secrets, never pull_request_target, never a self-hosted runner", () => {
		expect(workflows.map(({ file }) => file)).toContain(`${WORKFLOWS}/e2e.yml`);
		for (const { file, flow } of workflows) {
			expect([file, flow.permissions]).toEqual([file, { contents: "read" }]);
			expect(Object.keys(flow.on)).not.toContain("pull_request_target");
			expect(JSON.stringify(flow)).not.toMatch(/\bsecrets\b|github\.token/); // parsed: no comments
		}
		for (const { name, job } of jobs) {
			if (job.uses) continue;
			expect([name, job["runs-on"]]).toEqual([name, "xcode-27"]);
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
		for (const { flow, name, job } of jobs) {
			if ("workflow_call" in flow.on) continue; // its caller checks
			expect([name, job.if]).toEqual([name, expect.stringContaining("github.repository == 'weaselandfox/sol'")]);
		}
	});

	test("a pull request's branch runs once: pushes count on main only; nothing runs on a schedule", () => {
		const on = workflows.find(({ file }) => file.endsWith("/e2e.yml"))?.flow.on ?? {};
		expect(on.push).toEqual({ branches: ["main"] });
		expect(Object.keys(on).sort()).toEqual(["pull_request", "push", "workflow_dispatch"]);
	});

	test("called workflows, inputs, step ids and scripts exist", () => {
		for (const { file, flow, job } of jobs) {
			const declared = Object.values(flow.on).flatMap((event) => Object.keys(event?.inputs ?? {}));
			for (const [, name] of text(file).matchAll(/\binputs\.([\w-]+)/g)) expect([file, declared]).toEqual([file, expect.arrayContaining([name])]);
			const source = JSON.stringify(job);
			const ids = (job.steps ?? []).map((step) => step.id);
			for (const [, id] of source.matchAll(/\bsteps\.([\w-]+)\./g)) expect(ids).toContain(id);
			for (const [, script] of source.matchAll(/\.\/(scripts\/[\w-]+\.sh)/g)) expect(existsSync(join(REPO, script))).toBe(true);
			if (!job.uses) continue;
			const called = workflows.find((other) => `./${other.file}` === job.uses)?.flow.on.workflow_call;
			expect(called).not.toBeUndefined();
			for (const name of Object.keys(job.with ?? {})) expect(Object.keys(called?.inputs ?? {})).toContain(name);
		}
	});
});
