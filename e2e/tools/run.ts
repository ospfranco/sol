// One e2e run the way the gate and the burn-in run it (spec 0 § E); scripts/e2e-run.sh calls this.
//
//   1. sweeps config roots abandoned by killed runs (e2e/driver/sweep.ts);
//   2. checks e2e/quarantine.json (malformed or expired: no run, exit 1);
//   3. runs the test files side by side (--parallel N), each file's tests in random order with a
//      printed seed (--seed N reproduces it), zero retries, the quarantined tests left out: this
//      run decides the exit code;
//   4. runs the quarantined tests in scope on their own: failures are reported, never gating;
//      a quarantine entry that names no test, or tests in several files, fails the run;
//   5. failure artifacts and a JUnit report go to build/e2e-artifacts/<run>/;
//   6. the blocking run's passes and failures per test go into the stability ledger
//      (e2e/affected/stability.ts), if the app is known to be built from these sources.
//
// Usage: scripts/e2e-run.sh [--seed N] [--parallel N] [--quarantine FILE] [--artifacts DIR] [bun test args …]
// The bun test arguments select what runs (default: e2e), as with `bun test`: paths (`e2e/
// characterization/search.test.ts`), `-t <pattern>`, `--rerun-each N`. Paths with a dot need
// "./" or a directory to be read as paths, as in bun.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { cpus } from "node:os";
import { join, relative, resolve } from "node:path";
import { knownApp } from "../affected/app";
import { junitTests } from "../affected/map";
import { sweepRoots } from "../driver/sweep";
import { type Entry, localToday, QUARANTINE_FILE, readQuarantine, testNamePattern } from "./quarantine";

const REPO = resolve(import.meta.dir, "../..");
const ARTIFACTS = join(REPO, "build/e2e-artifacts");
/** Run folders older than this are deleted at the start of a run. */
const KEEP_RUNS_DAYS = 7;
/**
 * The time limit per test when none is given. It is a guard against a hang, not a speed check: the
 * driver's own limits (2 s for an expectation, 5 s for a command, 12 s for show and hide) come
 * first. bun's default of 5 s was too close on a
 * runner, where a test of several steps takes up to 4 s, and bun kills the test's app at the limit,
 * so the file's next tests fail too.
 */
const TEST_TIMEOUT_MS = "15000";
/**
 * How many test files run at once when --parallel isn't given; each has an app of its own. One per
 * three cores leaves room for other work on the Mac (docs/fork/e2e-step5.md, "Parallel runs").
 */
export function defaultParallel(cores = cpus().length): number {
	return Math.max(1, Math.min(4, Math.floor(cores / 3)));
}
/** bun test flags that take a value as the next argument (so it isn't read as a path). */
const VALUE_FLAGS = new Set([
	"-t",
	"--test-name-pattern",
	"--timeout",
	"--rerun-each",
	"--reporter",
	"--reporter-outfile",
	"--max-concurrency",
	"--path-ignore-patterns",
	"--shard",
	"--preload",
	"--timings",
	"--coverage-dir",
	"--coverage-reporter",
]);

export type RunOptions = {
	seed: number;
	quarantine: string;
	artifacts?: string;
	/** How many test files run at once. */
	parallel: number;
	/** bun test arguments, without -t (in `namePattern`) and --parallel. */
	bunArgs: string[];
	paths: string[];
	namePattern?: string;
};

/** Splits the wrapper's own options from bun test's. */
export function parseArgs(argv: string[]): RunOptions {
	const options: RunOptions = {
		seed: Math.floor(Math.random() * 2 ** 32),
		quarantine: QUARANTINE_FILE,
		parallel: defaultParallel(),
		bunArgs: [],
		paths: [],
	};
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		const [flag, inline] = arg.startsWith("--") && arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
		const value = () => {
			const next = inline ?? argv[++i];
			if (next === undefined) throw new Error(`${flag} needs a value`);
			return next;
		};
		if (flag === "--seed") {
			const seed = Number(value());
			if (!Number.isInteger(seed) || seed < 0) throw new Error("--seed takes a whole number ≥ 0");
			options.seed = seed;
		} else if (flag === "--parallel") {
			const parallel = Number(value());
			if (!Number.isInteger(parallel) || parallel < 1) throw new Error("--parallel takes a whole number ≥ 1");
			options.parallel = parallel;
		} else if (flag === "--quarantine") options.quarantine = resolve(value());
		else if (flag === "--artifacts") options.artifacts = resolve(value());
		else if (flag === "--retry" || /^--retry=/.test(arg)) throw new Error("no retries: a test that passes only on a retry is flaky (quarantine it)");
		else if (flag === "--randomize" || flag === "--no-randomize") {
			// always random, with the printed seed
		} else if (flag === "-t" || flag === "--test-name-pattern") options.namePattern = value();
		else if (VALUE_FLAGS.has(flag) && inline === undefined) {
			options.bunArgs.push(arg, value());
		} else if (flag === "--bail" && inline === undefined && /^\d+$/.test(argv[i + 1] ?? "")) {
			options.bunArgs.push(arg, argv[++i]); // bun's --bail takes an optional count
		} else {
			options.bunArgs.push(arg);
			if (!arg.startsWith("-")) options.paths.push(arg);
		}
	}
	if (options.paths.length === 0) {
		options.paths.push("e2e");
		options.bunArgs.push("e2e");
	}
	return options;
}

/** Whether a quarantined test's file is among the selected paths (bun's path filters are substrings). */
export function inScope(entry: Pick<Entry, "file">, paths: string[]): boolean {
	return paths.some((path) => entry.file.includes(path.replace(/^\.\//, "").replace(/\/$/, "")));
}

/**
 * The time limit per test: the --timeout given to bun test, or TEST_TIMEOUT_MS. Passed on as
 * SOL_E2E_TEST_TIMEOUT so the failure artifacts know it (e2e/driver/preload.ts can't see bun's flags).
 */
export function testTimeout(bunArgs: string[]): string {
	const at = bunArgs.findIndex((arg) => arg === "--timeout" || arg.startsWith("--timeout="));
	if (at < 0) return TEST_TIMEOUT_MS;
	const arg = bunArgs[at];
	return arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : bunArgs[at + 1];
}

/** The -t pattern of the blocking run: the user's, minus every quarantined name. */
export function blockingPattern(namePattern: string | undefined, quarantined: Entry[]): string | undefined {
	if (quarantined.length === 0) return namePattern;
	const out = `(?!(?:${quarantined.map((entry) => testNamePattern(entry.test)).join("|")})$)`;
	return namePattern ? `^${out}(?=.*(?:${namePattern}))` : `^${out}`;
}

/** The -t pattern of the quarantine run: the quarantined names (that also match the user's). */
export function quarantinePattern(namePattern: string | undefined, quarantined: Entry[]): string {
	const names = `(?:${quarantined.map((entry) => testNamePattern(entry.test)).join("|")})$`;
	return namePattern ? `^(?=.*(?:${namePattern}))${names}` : `^${names}`;
}

type Case = { file: string; name: string; skipped: boolean; failed: boolean };
type Report = { tests: number; failures: { file: string; name: string }[]; times: number[]; cases: Case[] };

/** Failures, per-test times and every test case (filtered-out ones too) from bun's JUnit report. */
export function readJunit(path: string): Report {
	const report: Report = { tests: 0, failures: [], times: [], cases: [] };
	if (!existsSync(path)) return report;
	for (const { file, parts, skipped, failed, time } of junitTests(readFileSync(path, "utf8"))) {
		const testCase = { file, name: parts.join(" > "), skipped, failed }; // skipped: filtered out by -t
		report.cases.push(testCase);
		if (skipped) continue;
		report.tests++;
		report.times.push(time * 1000);
		if (failed) report.failures.push({ file, name: testCase.name });
	}
	return report;
}

/**
 * Quarantine entries in scope whose name doesn't pick out exactly one test: none of the run's
 * tests has it (a typo, a renamed test), or another test matches it too and would be left out
 * too. bun's -t sees a full name with its parts joined by spaces, so "x > a b" also matches a
 * test "x a > b": names are compared that way. The blocking run's report lists every test of
 * the files it ran, filtered-out ones included.
 */
export function ambiguousEntries(scoped: Entry[], report: Report): string[] {
	const spaced = (name: string) => name.split(" > ").join(" ");
	return scoped.flatMap((entry) => {
		const own = report.cases.filter((c) => c.file === entry.file && c.name === entry.test);
		if (own.length === 0) return [`"${entry.test}" is not a test in ${entry.file}`];
		const matching = report.cases.filter((c) => spaced(c.name) === spaced(entry.test));
		if (matching.length === 1) return [];
		const others = matching.filter((c) => c !== own[0]).map((c) => `${c.file} > ${c.name}`);
		return [`"${entry.test}" also matches ${others.join(", ")} (bun's -t joins the names with spaces): rename one`];
	});
}

function median(values: number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	if (sorted.length === 0) return 0;
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function pruneOldRuns() {
	if (!existsSync(ARTIFACTS)) return;
	const cutoff = Date.now() - KEEP_RUNS_DAYS * 86_400_000;
	for (const name of readdirSync(ARTIFACTS)) {
		const path = join(ARTIFACTS, name);
		try {
			if (statSync(path).mtimeMs < cutoff) rmSync(path, { recursive: true, force: true });
		} catch {
			// another run pruned it first
		}
	}
}

/** An argument as a shell takes it back, a test name with a quote in it included. */
export function shellQuote(arg: string): string {
	return /^[\w./=@:,-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`;
}

/** The last part of what bun printed, kept to tell why it failed. */
const KEEP_OUTPUT = 64 * 1024;

/** Runs bun test, passing its output through as it comes; returns its exit code and output's end. */
async function bunTest(args: string[], env: Record<string, string>): Promise<{ status: number; output: string }> {
	console.log(`$ bun test ${args.map(shellQuote).join(" ")}`);
	const color = process.stdout.isTTY ? { FORCE_COLOR: "1" } : {};
	const child = Bun.spawn(["bun", "test", ...args], {
		cwd: REPO,
		stdin: "inherit",
		stdout: "pipe",
		stderr: "pipe",
		env: { ...process.env, ...color, ...env },
	});
	let output = "";
	const pass = async (stream: ReadableStream<Uint8Array>, to: NodeJS.WriteStream) => {
		const decoder = new TextDecoder();
		const reader = stream.getReader();
		for (let read = await reader.read(); !read.done; read = await reader.read()) {
			// Wait until it is written: on a slow pipe the summary would otherwise overtake bun's output.
			const chunk = read.value;
			await new Promise<void>((written) => to.write(chunk, () => written()));
			output = (output + decoder.decode(chunk, { stream: true })).slice(-KEEP_OUTPUT);
		}
	};
	await Promise.all([pass(child.stdout, process.stdout), pass(child.stderr, process.stderr)]);
	return { status: await child.exited, output };
}

/** What bun printed, without the colours. */
function plain(output: string): string {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: strips the colours bun may print
	return output.replace(/\x1b\[[0-9;]*m/g, "");
}

/**
 * Whether a failed blocking run only failed because the quarantine left it nothing to run: bun
 * said its -t matched no test, its report lists every selected test as filtered out, and the
 * quarantine run did run tests (`quarantinedRan`), so it was the quarantine that emptied the
 * selection, not a -t matching nothing. Any other failure (a file that doesn't load, say) stays
 * a failure.
 */
export function nothingLeftToRun(output: string, report: Report, quarantinedRan: number): boolean {
	return (
		quarantinedRan > 0 &&
		/matched 0 tests/.test(plain(output)) &&
		report.cases.length > 0 &&
		report.cases.every((c) => c.skipped)
	);
}

/** The e2e test files as they are now. */
function testSources(): Map<string, string> {
	const files = [...new Bun.Glob("e2e/**/*.test.ts").scanSync(REPO)];
	return new Map(files.map((file) => [file, readFileSync(join(REPO, file), "utf8")]));
}

/** bun's --rerun-each: how often each test runs. */
export function rerunEach(bunArgs: string[]): number {
	const at = bunArgs.findIndex((arg) => arg === "--rerun-each" || arg.startsWith("--rerun-each="));
	if (at < 0) return 1;
	return Number(bunArgs[at].includes("=") ? bunArgs[at].split("=")[1] : bunArgs[at + 1]) || 1;
}

/** Whether bun counts an error outside the tests, such as a file that throws while loading. */
const errorOutside = (output: string) => /^\s*[1-9]\d* errors?\s*$/m.test(plain(output));

/**
 * Whether bun failed for a reason its report doesn't have: no test in it failed, or there was an
 * error outside the tests (with --rerun-each, that file's other passes are all the report has of it).
 */
export function unexplained(status: number, output: string, failures: number): boolean {
	if (status === 0 || /matched 0 tests/.test(plain(output))) return false;
	return failures === 0 || errorOutside(output);
}

/**
 * Adds the blocking run to the stability ledger. Only what surely ran: nothing if the app, the driver
 * or the fixtures changed since the run started, and no test file edited meanwhile. Returns why
 * results that count are missing from it, or null.
 */
export async function record(
	run: {
		status: number;
		output: string;
		junit: string;
		/** `knownApp()` and the test files when the run started. */
		app: string | null;
		before: Map<string, string>;
		quarantined: Entry[];
		options: Pick<RunOptions, "bunArgs" | "paths">;
		/** The -t the run had. */
		pattern?: string;
	},
	{ appNow = knownApp, sourcesNow = testSources, ledger }: { appNow?: typeof knownApp; sourcesNow?: typeof testSources; ledger?: string } = {},
): Promise<string | null> {
	const { status, output, app, before, options, quarantined } = run;
	try {
		if (!app) return status === 0 ? null : "the app isn't known to be built from these sources";
		const cases = existsSync(run.junit) ? junitTests(readFileSync(run.junit, "utf8")) : [];
		if (cases.length === 0 && status === 0) return null;
		// Loaded here: they bring TypeScript's parser, which a run of fixtures doesn't need.
		const load = () => Promise.all([import("../affected/stability"), import("../affected/tests")]);
		const failures = cases.filter((testCase) => testCase.failed).length;
		const why = unexplained(status, output, failures);
		let missing: string[] = [];
		if (why) {
			const [, { ignoredPatterns }] = await load();
			const ignored = ignoredPatterns(readFileSync(join(REPO, "bunfig.toml"), "utf8")).map((pattern) => new Bun.Glob(pattern));
			const reported = new Set(cases.map((testCase) => testCase.file));
			missing = [...before.keys()].filter(
				(file) => inScope({ file }, options.paths) && !reported.has(file) && !ignored.some((glob) => glob.match(file)),
			);
		}
		if (missing.length === 0 && !cases.some((testCase) => before.has(testCase.file))) return null; // fixtures
		// (Bun writes none either when no file loads.)
		if (!existsSync(run.junit) && !errorOutside(output)) return "bun left no JUnit report";
		if (appNow() !== app) return "the app, the driver or the fixtures changed during the run";
		const now = sourcesNow();
		const sources = new Map([...before].filter(([file, source]) => now.get(file) === source));
		const [{ afterReport, readLedger, writeLedger }, { isComputed }] = await load();
		const pattern = new RegExp(run.pattern ?? "");
		const next = afterReport(readLedger(ledger), {
			cases,
			sources,
			quarantined,
			missing,
			passes: rerunEach(options.bunArgs),
			selected: (test) => isComputed(test) || pattern.test(test.name), // only bun knows a computed name
			unexplained: why,
		});
		writeLedger(next, ledger);
		const edited = [...new Set([...cases.map((testCase) => testCase.file), ...missing])].filter((file) => before.has(file) && !sources.has(file));
		return edited.length > 0 ? `${edited.join(", ")} changed during the run` : null;
	} catch (error) {
		return (error as Error).message;
	}
}

export async function main(argv: string[]): Promise<number> {
	let options: RunOptions;
	try {
		options = parseArgs(argv);
	} catch (error) {
		console.error(`e2e-run: ${(error as Error).message}`);
		return 2;
	}
	const started = Date.now();

	const { removed } = sweepRoots();
	console.log(
		removed.length === 0
			? "sweep: no abandoned config roots"
			: `sweep: removed ${removed.length} abandoned config root(s):\n${removed.map((root) => `  ${root}`).join("\n")}`,
	);

	const { entries, problems } = readQuarantine(options.quarantine, process.env.SOL_E2E_TODAY || localToday(), REPO);
	if (problems.length > 0) {
		for (const problem of problems) console.error(`quarantine: ${problem}`);
		console.error(`e2e-run: fix ${relative(REPO, options.quarantine) || options.quarantine} first; nothing ran`);
		return 1;
	}

	pruneOldRuns();
	const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
	const runDir = options.artifacts ?? join(ARTIFACTS, `${stamp}-seed${options.seed}-${process.pid}`);
	mkdirSync(runDir, { recursive: true });
	const timeout = testTimeout(options.bunArgs);
	const env: Record<string, string> = { SOL_E2E_ARTIFACTS: runDir, SOL_E2E_TEST_TIMEOUT: timeout };
	console.log(`seed ${options.seed} (same order again: scripts/e2e-run.sh --seed ${options.seed} …)`);

	// The limit first: a --timeout among the caller's arguments comes later and is the same value.
	// (bun reads the number after "--parallel " as a path, so it takes an "=".)
	const ordered = ["--randomize", `--seed=${options.seed}`, `--parallel=${options.parallel}`, `--timeout=${timeout}`];
	const junit = (name: string) => [`--reporter=junit`, `--reporter-outfile=${join(runDir, name)}`];
	const ownReporter = options.bunArgs.some((arg) => arg.startsWith("--reporter"));
	// Blocking: everything selected but the quarantined tests.
	const pattern = blockingPattern(options.namePattern, entries);
	const app = knownApp();
	const sources = app ? testSources() : new Map<string, string>();
	rmSync(join(runDir, "junit.xml"), { force: true }); // an earlier run's, with the same --artifacts
	const blocking = await bunTest(
		[...ordered, ...(pattern ? ["-t", pattern] : []), ...(ownReporter ? [] : junit("junit.xml")), ...options.bunArgs],
		env,
	);
	let status = blocking.status;
	// A test file that calls process.exit(0) ends all of bun when the files share one process.
	const noReport = status === 0 && !ownReporter && !existsSync(join(runDir, "junit.xml"));
	if (noReport) status = 1;
	// Not for an app from $SOL_E2E_APP: the proof and the sabotage set fail on purpose.
	const unrecorded = process.env.SOL_E2E_APP
		? null
		: await record({ ...blocking, junit: join(runDir, "junit.xml"), app, before: sources, quarantined: entries, options, pattern });
	const report = readJunit(join(runDir, "junit.xml"));
	const scoped = entries.filter((entry) => inScope(entry, options.paths));
	// (Without a report, bun didn't get as far as running tests; its own error says why.)
	const ambiguous = ownReporter || report.cases.length === 0 ? [] : ambiguousEntries(scoped, report);
	for (const problem of ambiguous) console.error(`quarantine: ${problem}`);

	// Non-blocking: the quarantined tests in scope.
	let quarantineReport: Report | undefined;
	if (scoped.length > 0) {
		console.log(`\n== quarantined (non-blocking): ${scoped.length} test(s)`);
		const files = [...new Set(scoped.map((entry) => `./${entry.file}`))];
		const flags = options.bunArgs.filter((arg) => !options.paths.includes(arg));
		await bunTest(
			[...ordered, "-t", quarantinePattern(options.namePattern, scoped), ...(ownReporter ? [] : junit("junit-quarantine.xml")), ...flags, ...files],
			env,
		);
		quarantineReport = readJunit(join(runDir, "junit-quarantine.xml"));
	}
	// Everything selected is quarantined: bun fails "matched 0 tests", but nothing failed.
	if (status !== 0 && nothingLeftToRun(blocking.output, report, quarantineReport?.tests ?? 0)) {
		console.log("\ne2e-run: every selected test is quarantined; the blocking run had nothing to run");
		status = 0;
	}

	const seconds = ((Date.now() - started) / 1000).toFixed(1);
	if (ambiguous.length > 0) status = 1;
	console.log(`\n== e2e run: ${status === 0 ? "passed" : "FAILED"} (seed ${options.seed}, ${seconds} s)`);
	if (noReport) console.log("bun exited 0 without a JUnit report, so not every test ran: does a test file call process.exit()?");
	if (ambiguous.length > 0) console.log("quarantine: an entry doesn't name exactly one test (above): fix e2e/quarantine.json");
	if (report.tests > 0) {
		console.log(
			`tests: ${report.tests}, failed: ${report.failures.length}, median ${median(report.times).toFixed(0)} ms, max ${Math.max(...report.times).toFixed(0)} ms per test`,
		);
	}
	for (const failure of report.failures) console.log(`  failed: ${failure.file} > ${failure.name}`);
	if (quarantineReport) {
		const scopedEntry = (failure: { name: string }) => scoped.find((entry) => entry.test === failure.name);
		console.log(`quarantined: ${quarantineReport.tests} ran, ${quarantineReport.failures.length} failed (not gating)`);
		for (const failure of quarantineReport.failures) {
			console.log(`  failed (quarantined, ${scopedEntry(failure)?.issue ?? "see e2e/quarantine.json"}): ${failure.file} > ${failure.name}`);
		}
	}
	if (unrecorded) {
		console.log(`stability ledger: not recorded: ${unrecorded}`);
		if (status !== 0) console.log("  this run FAILED, so a test the ledger still calls stable may not be: run it again before you rely on it");
	}
	const kept = readdirSync(runDir).filter((name) => !name.startsWith("junit"));
	if (kept.length > 0) console.log(`artifacts of the failures: ${relative(process.cwd(), runDir) || runDir}`);
	else console.log(`junit report: ${relative(process.cwd(), join(runDir, "junit.xml"))}`);
	return status === 0 ? 0 : 1;
}

// process.exit() would drop output still queued for a slow pipe (bun's output passes through here).
if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
