// Runs the e2e tests (scripts/e2e-run.sh calls this; docs/fork/testing.md says how to use it): the
// files side by side, the tests of each in random order from a printed seed, never a second try.
// Failure artifacts and bun's JUnit report go to build/e2e-artifacts/<run>/.

import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { cpus } from "node:os";
import { join, relative, resolve } from "node:path";
import { sweepRoots } from "../driver/sweep";

const REPO = resolve(import.meta.dir, "../..");
const ARTIFACTS = join(REPO, "build/e2e-artifacts");
const KEEP_RUNS_MS = 7 * 86_400_000;
/** One file per three cores, at most 4: leaves room for other work on the Mac. Each has its own app. */
const PARALLEL = Math.max(1, Math.min(4, Math.floor(cpus().length / 3)));
/**
 * The limit per test. A guard against a hang, not a speed check: the driver's own limits come first.
 * Bun's 5 s is too close on a slow machine, and at the limit bun kills the app, so the next tests of
 * the file fail too.
 */
const TIMEOUT_MS = "15000";
/** bun's flags whose value may be the next argument, so that it isn't taken for a path. */
const VALUE_FLAGS = ["-t", "--test-name-pattern", "--rerun-each"];

export type Options = {
	seed?: number;
	parallel: number;
	repeat: number;
	timeout: string;
	artifacts?: string;
	/** Test an app that isn't built from these sources too. */
	oldApp: boolean;
	/** What bun gets: paths and its own flags. */
	bunArgs: string[];
};

export function parseArgs(argv: string[]): Options {
	const options: Options = { parallel: PARALLEL, repeat: 1, timeout: TIMEOUT_MS, oldApp: false, bunArgs: [] };
	let paths = false;
	for (let i = 0; i < argv.length; i++) {
		const [, flag, inline] = argv[i].match(/^(--[\w-]+)(?:=([\s\S]*))?$/) ?? [undefined, argv[i], undefined];
		const text = () => {
			const value = inline ?? argv[++i];
			if (value === undefined) throw new Error(`${flag} needs a value`);
			return value;
		};
		const number = (least: number) => {
			const value = text();
			if (!/^\d+$/.test(value) || Number(value) < least) throw new Error(`${flag} takes a whole number from ${least}`);
			return Number(value);
		};
		if (flag === "--seed") options.seed = number(0);
		else if (flag === "--parallel") options.parallel = number(1);
		else if (flag === "--repeat") options.repeat = number(1);
		else if (flag === "--timeout") options.timeout = String(number(1));
		else if (flag === "--artifacts") options.artifacts = resolve(text());
		else if (flag === "--old-app") options.oldApp = true;
		else if (flag === "--retry") throw new Error("no retries: a test that passes only the second time is flaky");
		else if (VALUE_FLAGS.includes(flag) && inline === undefined) options.bunArgs.push(flag, text());
		else {
			options.bunArgs.push(argv[i]);
			paths ||= !argv[i].startsWith("-");
		}
	}
	if (!paths) options.bunArgs.push("e2e");
	return options;
}

/** How many tests ran, and the full names of those that failed, from bun's JUnit report. */
export function readReport(xml: string): { ran: number; failed: string[] } {
	const unescaped = (text = "") =>
		text.replace(/&(quot|apos|lt|gt|amp);/g, (_, name: string) => ({ quot: '"', apos: "'", lt: "<", gt: ">", amp: "&" })[name] ?? "");
	const suites: string[] = []; // the file, then the describes around the test
	const report = { ran: 0, failed: [] as string[] };
	let test = "";
	let failed = false;
	for (const [tag, close, kind] of xml.matchAll(/<(\/?)(testsuite|testcase|skipped|failure|error)\b[^>]*>/g)) {
		const name = unescaped(tag.match(/ name="([^"]*)"/)?.[1]);
		if (kind === "testsuite") close ? suites.pop() : suites.push(name);
		else if (kind === "skipped") report.ran--; // left out by -t
		else if (kind === "testcase" && !close) {
			report.ran++;
			failed = false;
			test = [...suites, name].join(" > ");
		} else if (kind !== "testcase" && !close && !failed) {
			failed = true;
			report.failed.push(test);
		}
	}
	return report;
}

/** One run of the tests; `quiet`: bun's output goes to output.log in `dir`. */
async function runOnce(options: Options, seed: number, dir: string, quiet: boolean): Promise<boolean> {
	const started = Date.now();
	const junit = join(dir, "junit.xml");
	mkdirSync(dir, { recursive: true });
	rmSync(junit, { force: true }); // an earlier run's, with the same --artifacts
	const output = quiet ? openSync(join(dir, "output.log"), "w") : "inherit";
	const child = Bun.spawn(
		[
			...["bun", "test", "--randomize", `--seed=${seed}`, `--parallel=${options.parallel}`, `--timeout=${options.timeout}`],
			...["--reporter=junit", `--reporter-outfile=${junit}`, ...options.bunArgs],
		],
		{
			cwd: REPO,
			stdio: ["ignore", output, output],
			// The preload can't see bun's flags: the limit tells it a timeout from another failure.
			env: { ...process.env, SOL_E2E_ARTIFACTS: dir, SOL_E2E_TEST_TIMEOUT: options.timeout },
		},
	);
	const status = await child.exited;
	const reported = existsSync(junit);
	const { ran, failed } = readReport(reported ? readFileSync(junit, "utf8") : "");
	// A test file that calls process.exit(0) can end all of bun, which then exits 0.
	const passed = status === 0 && reported && failed.length === 0;
	const seconds = ((Date.now() - started) / 1000).toFixed(1);
	console.log(`e2e run ${passed ? "passed" : "FAILED"}: seed ${seed}, ${ran} tests, ${failed.length} failed, ${seconds} s`);
	for (const name of failed) console.log(`  failed: ${name}`);
	if (!reported) console.log("  bun left no report, so not every test ran: does a test file call process.exit()?");
	else if (!passed && failed.length === 0) console.log("  no test failed, but bun did: see its output (a file that doesn't load, a -t without a match)");
	if (!passed) console.log(`  artifacts: ${relative(process.cwd(), dir) || dir}`);
	return passed;
}

function pruneOldRuns() {
	for (const name of existsSync(ARTIFACTS) ? readdirSync(ARTIFACTS) : []) {
		const path = join(ARTIFACTS, name);
		const old = Date.now() - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > KEEP_RUNS_MS;
		if (old) rmSync(path, { recursive: true, force: true });
	}
}

/** Whether the app in build/ is built from the sources as they are (scripts/e2e-sources.sh). */
function appIsCurrent(): boolean {
	const built = join(REPO, "build/Build/Products/E2E/sources");
	const now = Bun.spawnSync([join(REPO, "scripts/e2e-sources.sh")]).stdout.toString();
	return existsSync(built) && readFileSync(built, "utf8") === now;
}

export async function main(argv: string[]): Promise<number> {
	let options: Options;
	try {
		options = parseArgs(argv);
	} catch (error) {
		console.error(`e2e-run: ${(error as Error).message}`);
		return 2;
	}
	// An app named by $SOL_E2E_APP is the caller's own choice.
	const old = !process.env.SOL_E2E_APP && !appIsCurrent();
	if (old && !options.oldApp) {
		console.error("e2e-run: the E2E app isn't built from these sources: run ./scripts/e2e-build.sh first (--old-app tests it as it is)");
		return 2;
	}
	const removed = sweepRoots();
	if (removed.length > 0) console.log(`removed ${removed.length} config folder(s) of killed runs`);
	pruneOldRuns();

	const { repeat } = options;
	const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
	const base = options.artifacts ?? join(ARTIFACTS, `${stamp}-${process.pid}`);
	const failing: number[] = [];
	for (let i = 1; i <= repeat; i++) {
		const seed = options.seed ?? Math.floor(Math.random() * 2 ** 32);
		if (repeat > 1) console.log(`run ${i} of ${repeat}`);
		if (!(await runOnce(options, seed, repeat > 1 ? join(base, `run-${i}`) : base, repeat > 1))) failing.push(seed);
	}
	if (repeat > 1) {
		console.log(`${repeat - failing.length} of ${repeat} runs passed${failing.length > 0 ? `; failing seeds: ${failing.join(" ")}` : ""}`);
	}
	if (old) console.log("WARNING: the E2E app isn't built from these sources, so this says nothing about them");
	return failing.length > 0 ? 1 : 0;
}

// Not process.exit(): it would drop output still on its way to a slow pipe.
if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
