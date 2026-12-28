// The run wrapper (scripts/e2e-run.sh → e2e/tools/run.ts): its arguments, the -t patterns of the
// quarantine split, and whole runs over a fixture test file that needs no app
// (fixtures/split.fixture.ts): random order a seed reproduces, quarantined failures reported but
// not gating, a run of only quarantined tests, an entry naming no test, an expired quarantine
// refusing to run.

import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { localToday } from "./quarantine";
import {
	ambiguousEntries,
	blockingPattern,
	defaultParallel,
	inScope,
	nothingLeftToRun,
	parseArgs,
	quarantinePattern,
	readJunit,
	shellQuote,
	testTimeout,
} from "./run";

const REPO = resolve(import.meta.dir, "../..");
const FIXTURE = "e2e/tools/fixtures/split.fixture.ts";
const FLAKY = { file: FIXTURE, test: "split > flaky (fails)", issue: "https://github.com/weaselandfox/sol/issues/1", since: localToday() };

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folder(): string {
	const dir = mkdtempSync(join(tmpdir(), "sol-e2e-run-test-"));
	dirs.push(dir);
	return dir;
}

/** Runs the wrapper on the fixture with this quarantine; returns its exit code and output. */
function run(quarantine: unknown[], extra: string[] = []) {
	const dir = folder();
	const file = join(dir, "quarantine.json");
	writeFileSync(file, JSON.stringify(quarantine));
	const result = spawnSync(
		"./scripts/e2e-run.sh",
		["--quarantine", file, "--artifacts", join(dir, "artifacts"), ...extra, `./${FIXTURE}`],
		{ cwd: REPO, encoding: "utf8" },
	);
	return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

const bunName = (fullName: string) => fullName.split(" > ").join(" ");

describe("arguments", () => {
	test("its own options are taken out; the rest goes to bun test; e2e by default", () => {
		const options = parseArgs(["--seed", "42", "-t", "@smoke", "--timeout", "9000", "e2e/characterization"]);
		expect(options).toMatchObject({
			seed: 42,
			namePattern: "@smoke",
			bunArgs: ["--timeout", "9000", "e2e/characterization"],
			paths: ["e2e/characterization"],
		});
		expect(parseArgs([]).bunArgs).toEqual(["e2e"]);
		expect(parseArgs(["--seed=7", "--test-name-pattern=x"]).seed).toBe(7);
		expect(parseArgs(["--rerun-each", "20"]).bunArgs).toEqual(["--rerun-each", "20", "e2e"]);
	});

	test("--parallel is its own option, with a number; without it, by the cores", () => {
		expect(parseArgs(["--parallel", "3", "e2e/x"])).toMatchObject({ parallel: 3, bunArgs: ["e2e/x"], paths: ["e2e/x"] });
		expect(parseArgs(["--parallel=2"])).toMatchObject({ parallel: 2, bunArgs: ["e2e"] });
		expect(parseArgs([]).parallel).toBe(defaultParallel());
		expect([1, 3, 8, 10, 12, 24].map(defaultParallel)).toEqual([1, 1, 2, 3, 4, 4]);
		expect(() => parseArgs(["--parallel", "e2e/x"])).toThrow(/whole number/);
	});

	test("--bail takes a count only as --bail=N or a number after it", () => {
		expect(parseArgs(["--bail", "e2e/characterization"])).toMatchObject({
			bunArgs: ["--bail", "e2e/characterization"],
			paths: ["e2e/characterization"],
		});
		expect(parseArgs(["--bail", "3"]).bunArgs).toEqual(["--bail", "3", "e2e"]);
		expect(parseArgs(["--bail=2", "e2e/x"]).paths).toEqual(["e2e/x"]);
	});

	test("the time limit per test is the caller's --timeout, or 15 s", () => {
		expect(testTimeout(parseArgs(["--timeout", "9000"]).bunArgs)).toBe("9000");
		expect(testTimeout(parseArgs(["--timeout=7000", "e2e"]).bunArgs)).toBe("7000");
		expect(testTimeout(parseArgs([]).bunArgs)).toBe("15000");
	});

	test("refuses retries and bad seeds", () => {
		expect(() => parseArgs(["--retry", "2"])).toThrow(/no retries/);
		expect(() => parseArgs(["--retry=2"])).toThrow(/no retries/);
		expect(() => parseArgs(["--seed", "x"])).toThrow(/whole number/);
	});

	test("a quarantined test is in scope when its file is among the selected paths", () => {
		expect(inScope(FLAKY, ["e2e"])).toBe(true);
		expect(inScope(FLAKY, [`./${FIXTURE}`])).toBe(true);
		expect(inScope(FLAKY, ["e2e/characterization/"])).toBe(false);
	});
});

describe("the quarantine split's -t patterns", () => {
	const other = { ...FLAKY, test: "search > Enter opens (the app)" };
	const names = ["split flaky (fails)", "search Enter opens (the app)", "split order a @smoke", "split flaky (fails) too"];
	const selected = (pattern: string | undefined) => names.filter((name) => (pattern ? new RegExp(pattern).test(name) : true));

	test("the blocking run leaves exactly the quarantined tests out", () => {
		expect(blockingPattern(undefined, [])).toBeUndefined();
		expect(selected(blockingPattern(undefined, [FLAKY, other]))).toEqual(["split order a @smoke", "split flaky (fails) too"]);
		expect(selected(blockingPattern("@smoke", [FLAKY]))).toEqual(["split order a @smoke"]);
		expect(blockingPattern("@smoke", [])).toBe("@smoke");
	});

	test("the quarantine run runs exactly them, within the user's -t", () => {
		expect(selected(quarantinePattern(undefined, [FLAKY, other]))).toEqual([bunName(FLAKY.test), bunName(other.test)]);
		expect(selected(quarantinePattern("Enter", [FLAKY, other]))).toEqual([bunName(other.test)]);
	});
});

describe("runs", () => {
	test("bun gets the time limit: 15 s, or the caller's", () => {
		expect(run([]).output).toContain("--timeout=15000 ");
		expect(run([], ["--timeout", "9000"]).output).toContain("--timeout=9000 ");
		expect(run([], ["--parallel", "2"]).output).toContain("--parallel=2 ");
	});

	test("random order: the printed seed reproduces it; a failing test fails the run", () => {
		const first = run([], ["--seed", "1234"]);
		const second = run([], ["--seed", "1234"]);
		const order = (output: string) => [...output.matchAll(/^ran (\w)$/gm)].map((m) => m[1]).join("");
		expect(first.output).toContain("seed 1234");
		expect(first.output).toContain("--seed=1234");
		expect(order(first.output)).toHaveLength(6);
		expect(order(second.output)).toBe(order(first.output));
		expect(first.status).toBe(1);
		expect(first.output).toContain("e2e run: FAILED");
		expect(first.output).toContain("failed: e2e/tools/fixtures/split.fixture.ts > split > flaky (fails)");
		const other = run([], ["--seed", "99"]);
		const orders = new Set([order(first.output), order(other.output), order(run([], ["--seed", "5"]).output)]);
		expect(orders.size).toBeGreaterThan(1); // different seeds, different orders
	});

	test("a quarantined test still runs, apart, and its failure doesn't fail the run", () => {
		const { status, output } = run([FLAKY]);
		expect(output).toContain("quarantined (non-blocking): 1 test(s)");
		expect(output).toContain("quarantined: 1 ran, 1 failed (not gating)");
		expect(output).toContain(`failed (quarantined, ${FLAKY.issue}): `);
		expect(output).toMatch(/tests: 6, failed: 0/);
		expect(status).toBe(0);
	});

	test("when every selected test is quarantined, the blocking run passes with nothing to run", () => {
		const { status, output } = run([FLAKY], ["-t", "flaky"]);
		expect(output).toContain("every selected test is quarantined");
		expect(output).toContain("quarantined: 1 ran, 1 failed (not gating)");
		expect(output).toContain("e2e run: passed");
		expect(status).toBe(0);
	});

	test("a file that fails to load fails the run, even when all other selected tests are quarantined", () => {
		const { status, output } = run([FLAKY], ["-t", "flaky", "./e2e/tools/fixtures/broken.fixture.ts"]);
		expect(output).toContain("load failure (on purpose)");
		expect(output).not.toContain("every selected test is quarantined");
		expect(output).toContain("e2e run: FAILED");
		expect(status).toBe(1);
	});

	test("a test file that ends bun with exit code 0 fails the run", () => {
		const { status, output } = run([], ["--parallel", "1", "./e2e/tools/fixtures/exits.fixture.ts"]);
		expect(output).toContain("without a JUnit report");
		expect(output).toContain("e2e run: FAILED");
		expect(status).toBe(1);
	});

	test("a -t that matches no test fails the run, quarantine or not", () => {
		const { status, output } = run([FLAKY], ["-t", "nosuchtypo"]);
		expect(output).toContain("matched 0 tests");
		expect(output).not.toContain("every selected test is quarantined");
		expect(output).toContain("e2e run: FAILED");
		expect(status).toBe(1);
	});

	test("all output, and the exit code, reach a slow reader through a pipe", () => {
		const dir = folder();
		writeFileSync(join(dir, "quarantine.json"), "[]");
		const wrapper = `./scripts/e2e-run.sh --quarantine ${dir}/quarantine.json --artifacts ${dir}/artifacts --rerun-each 300 ./${FIXTURE}`;
		// The reader starts late, so the pipe fills while bun still writes: with process.exit() about
		// 150 KB of 330 KB arrived, and the summary came in the middle of bun's output.
		const piped = spawnSync("bash", ["-c", `set -o pipefail; ${wrapper} 2>&1 | (sleep 1; cat)`], { cwd: REPO, encoding: "utf8" });
		const ran = piped.stdout.indexOf("Ran 2100 tests across 1 file");
		expect(ran).toBeGreaterThan(0);
		expect(piped.stdout.indexOf("== e2e run: FAILED")).toBeGreaterThan(ran); // the summary comes last
		expect(piped.stdout.trimEnd().split("\n").at(-1)).toMatch(/^artifacts of the failures: |^junit report: /);
		expect(piped.status).toBe(1); // the flaky fixture test fails
	});

	test("a quarantine entry that names no test fails the run", () => {
		const { status, output } = run([{ ...FLAKY, test: "split > no such test" }]);
		expect(output).toContain(`"split > no such test" is not a test in ${FIXTURE}`);
		expect(output).toContain("e2e run: FAILED");
		expect(status).toBe(1);
	});

	test("an expired or malformed quarantine stops the run before it starts", () => {
		const expired = run([{ ...FLAKY, since: "2020-01-01" }]);
		expect(expired.status).toBe(1);
		expect(expired.output).toContain("fix or remove the test");
		expect(expired.output).toContain("nothing ran");
		expect(expired.output).not.toContain("$ bun test");
		expect(run([{ ...FLAKY, issue: "" }]).output).toContain("no issue");
	});

	test("refuses --retry", () => {
		const result = spawnSync("./scripts/e2e-run.sh", ["--retry", "1"], { cwd: REPO, encoding: "utf8" });
		expect(result.status).toBe(2);
		expect(result.stderr).toContain("no retries");
	});
});

describe("JUnit report", () => {
	test("failures carry their full names, describes outermost first", () => {
		const dir = folder();
		const file = join(dir, "junit.xml");
		writeFileSync(
			file,
			`<testsuites><testsuite name="e2e/a.test.ts" file="e2e/a.test.ts"><testsuite name="outer &gt; x" file="e2e/a.test.ts">
<testcase name="ok" classname="outer &gt; x" time="0.1" file="e2e/a.test.ts" />
<testcase name="filtered out" classname="outer &gt; x" time="0" file="e2e/a.test.ts"><skipped /></testcase>
<testsuite name="inner" file="e2e/a.test.ts">
<testcase name="bad &amp; &quot;worse&quot;" classname="inner &gt; outer &gt; x" time="0.3" file="e2e/a.test.ts"><failure type="AssertionError" /></testcase>
</testsuite></testsuite></testsuite></testsuites>`,
		);
		const report = readJunit(file);
		expect(report.tests).toBe(2);
		expect(report.failures).toEqual([{ file: "e2e/a.test.ts", name: 'outer > x > inner > bad & "worse"' }]);
		expect(report.times.map(Math.round)).toEqual([100, 300]);
		expect(report.cases.map((c) => [c.name, c.skipped])).toEqual([
			["outer > x > ok", false],
			["outer > x > filtered out", true],
			['outer > x > inner > bad & "worse"', false],
		]);
	});

	test("the printed command can be pasted back, a quote in a test name included", () => {
		for (const arg of ["^it's \"5\" > 4$", "a b", "--seed=7", "$HOME", "e2e/a.test.ts"]) {
			expect(spawnSync("sh", ["-c", `printf %s ${shellQuote(arg)}`], { encoding: "utf8" }).stdout).toBe(arg);
		}
		expect(shellQuote("--seed=7")).toBe("--seed=7");
	});

	test("a quarantine entry must name exactly one test, as bun's -t sees names", () => {
		const cases = [
			{ file: "e2e/a.test.ts", name: "x > same", skipped: true, failed: false },
			{ file: "e2e/b.test.ts", name: "x > same", skipped: false, failed: false },
			{ file: "e2e/a.test.ts", name: "x > only here", skipped: true, failed: false },
			{ file: "e2e/a.test.ts", name: "y > a b", skipped: true, failed: false },
			{ file: "e2e/c.test.ts", name: "y a > b", skipped: false, failed: false },
		];
		const report = { tests: 2, failures: [], times: [], cases };
		const entry = (file: string, name: string) => ({ ...FLAKY, file, test: name });
		expect(ambiguousEntries([entry("e2e/a.test.ts", "x > only here")], report)).toEqual([]);
		expect(ambiguousEntries([entry("e2e/a.test.ts", "x > same")], report)).toEqual([
			"\"x > same\" also matches e2e/b.test.ts > x > same (bun's -t joins the names with spaces): rename one",
		]);
		expect(ambiguousEntries([entry("e2e/a.test.ts", "y > a b")], report)).toEqual([
			"\"y > a b\" also matches e2e/c.test.ts > y a > b (bun's -t joins the names with spaces): rename one",
		]);
		expect(ambiguousEntries([entry("e2e/b.test.ts", "x > gone")], report)).toEqual(['"x > gone" is not a test in e2e/b.test.ts']);
		const twice = { ...report, cases: [...cases, { ...cases[2] }] };
		expect(ambiguousEntries([entry("e2e/a.test.ts", "x > only here")], twice)).toEqual([
			"\"x > only here\" also matches e2e/a.test.ts > x > only here (bun's -t joins the names with spaces): rename one",
		]);
	});

	test("a failed blocking run passes only when bun matched no test because of the quarantine", () => {
		const skipped = { file: "e2e/a.test.ts", name: "x > a", skipped: true, failed: false };
		const allSkipped = { tests: 0, failures: [], times: [], cases: [skipped] };
		const matchedNone = '\x1b[31merror\x1b[0m: regex "^(?!(?:x a)$)" matched 0 tests. Searched 1 file';
		expect(nothingLeftToRun(matchedNone, allSkipped, 1)).toBe(true);
		expect(nothingLeftToRun("# Unhandled error between tests\n 1 fail\n 1 error", allSkipped, 1)).toBe(false);
		expect(nothingLeftToRun(matchedNone, allSkipped, 0)).toBe(false); // the quarantine ran nothing either
		expect(nothingLeftToRun(matchedNone, { ...allSkipped, cases: [{ ...skipped, skipped: false }] }, 1)).toBe(false);
	});
});
