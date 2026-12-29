// The run script (scripts/e2e-run.sh → e2e/tools/run.ts), in a small repository of its own with test
// files that need no app.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs, readReport } from "./run";

const REPO = resolve(import.meta.dir, "../..");
let repo: string;

function write(path: string, content: string) {
	mkdirSync(dirname(join(repo, path)), { recursive: true });
	writeFileSync(join(repo, path), content);
}

const sources = () => spawnSync("./scripts/e2e-sources.sh", { cwd: repo, encoding: "utf8" }).stdout;
/** What scripts/e2e-build.sh leaves next to the app. */
const built = () => write("build/Build/Products/E2E/sources", sources());

function run(...args: string[]) {
	const env = { ...process.env, SOL_E2E_APP: undefined };
	const { status, stdout, stderr } = spawnSync("./scripts/e2e-run.sh", args, { cwd: repo, encoding: "utf8", env });
	return { status, output: stdout + stderr };
}

beforeAll(() => {
	repo = mkdtempSync(join(tmpdir(), "e2e-run-test-"));
	for (const path of ["scripts/e2e-run.sh", "scripts/e2e-sources.sh", "e2e/tools/run.ts", "e2e/driver/sweep.ts"]) {
		mkdirSync(dirname(join(repo, path)), { recursive: true });
		cpSync(join(REPO, path), join(repo, path));
	}
	spawnSync("git", ["init", "-q"], { cwd: repo });
	write(".gitignore", "build/\n");
	write("src/app.ts", "1");
	const print = `for (const name of "abcdef") test(name, () => console.log("ran " + name));`;
	write("e2e/order.test.ts", `import { test } from "bun:test";\n${print}`);
	write(
		"e2e/second.test.ts",
		`import { describe, expect, test } from "bun:test";
import { appendFileSync, readFileSync } from "node:fs";
describe("outer", () => describe("inner", () => test('fails the "2nd" time', () => {
	appendFileSync("build/runs", "x");
	expect(readFileSync("build/runs", "utf8").length).not.toBe(2);
})));`,
	);
	write("e2e/exits.test.ts", `import { test } from "bun:test";\ntest("exits", () => process.exit(0));`);
	write("e2e/broken.test.ts", `throw new Error("on purpose");`);
});

beforeEach(() => {
	write("build/runs", "");
	built();
});

afterAll(() => rmSync(repo, { recursive: true, force: true }));

describe("e2e-run.sh", () => {
	test("runs only on an app built from the sources as they are, unless told otherwise", () => {
		expect(run("e2e/order.test.ts").status).toBe(0);
		spawnSync("git", ["add", "-A"], { cwd: repo });
		expect(run("e2e/order.test.ts").status).toBe(0); // the same content

		write("src/new.ts", "");
		const refused = run("e2e/order.test.ts");
		expect(refused.status).toBe(2);
		expect(refused.output).toContain("isn't built from these sources");
		expect(refused.output).not.toContain("ran a");
		const forced = run("--old-app", "e2e/order.test.ts");
		expect(forced.status).toBe(0);
		expect(forced.output).toContain("WARNING");

		built();
		write("src/app.ts", "2");
		expect(run("e2e/order.test.ts").status).toBe(2);
		rmSync(join(repo, "build/Build"), { recursive: true });
		expect(run("e2e/order.test.ts").status).toBe(2);
	});

	test("a random order, which its seed gives again", () => {
		const order = (seed: string) => run("--seed", seed, "e2e/order.test.ts").output.match(/ran \w/g)?.join();
		expect(order("1234")).toBe(order("1234") as string);
		expect(new Set(["1234", "99", "5"].map(order)).size).toBeGreaterThan(1);
		expect(run("e2e/order.test.ts").output).toMatch(/e2e run passed: seed \d+, 6 tests, 0 failed/);
	});

	test("--repeat counts the runs that passed and names the seeds of the others", () => {
		const { status, output } = run("--repeat", "3", "--artifacts", "build/repeat", "e2e/second.test.ts");
		expect(status).toBe(1);
		const seed = output.match(/FAILED: seed (\d+)/)?.[1];
		expect(output).toContain('failed: e2e/second.test.ts > outer > inner > fails the "2nd" time');
		expect(output).toContain(`2 of 3 runs passed; failing seeds: ${seed}\n`);
		expect(readFileSync(join(repo, "build/repeat/run-2/output.log"), "utf8")).toContain("(fail)");
		expect(run("--repeat", "2", "e2e/order.test.ts")).toMatchObject({ status: 0, output: expect.stringContaining("2 of 2 runs passed\n") });
	});

	test("fails when bun ends early, a file doesn't load or nothing matches", () => {
		const exits = run("--parallel", "1", "e2e/exits.test.ts", "e2e/order.test.ts");
		expect(exits.status).toBe(1);
		expect(exits.output).toContain("bun left no report");
		expect(run("e2e/exits.test.ts", "e2e/order.test.ts").status).toBe(1);
		expect(run("e2e/broken.test.ts", "e2e/order.test.ts").status).toBe(1);
		expect(run("e2e/order.test.ts", "-t", "no such test").status).toBe(1);
	});

	test("arguments: its own, and the rest for bun, with e2e when there is no path", () => {
		expect(parseArgs(["-t", "scripts"]).bunArgs).toEqual(["-t", "scripts", "e2e"]);
		expect(parseArgs(["--bail", "--seed=7", "e2e/a.test.ts", "--parallel", "2"])).toMatchObject({
			seed: 7,
			parallel: 2,
			bunArgs: ["--bail", "e2e/a.test.ts"],
		});
		expect(() => parseArgs(["--repeat", "e2e"])).toThrow("whole number");
		expect(() => parseArgs(["--repeat", "0"])).toThrow("whole number");
		expect(() => parseArgs(["--retry=2"])).toThrow("no retries");
	});

	test("tests that -t leaves out don't count, and a failure counts once", () => {
		const report = `<testsuites><testsuite name="e2e/a.test.ts"><testsuite name="x &gt; y">
<testcase name="ok" /><testcase name="left out"><skipped /></testcase>
<testcase name="bad &amp; worse"><failure type="AssertionError" /><failure /></testcase>
</testsuite></testsuite><testsuite name="e2e/b.test.ts"><testcase name="(worker crashed)"><failure>died</failure></testcase></testsuite></testsuites>`;
		expect(readReport(report)).toEqual({
			ran: 3,
			failed: ["e2e/a.test.ts > x > y > bad & worse", "e2e/b.test.ts > (worker crashed)"],
		});
	});
});
