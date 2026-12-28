// Per-test coverage for change-based test selection (spec 0 § D, e2e/PROTOCOL.md →
// Coverage). Only when a run asks for it: with SOL_E2E_COVERAGE_DIR set, `setupSol` asks
// the app what each test ran (the `coverage` command) and appends one record per test to
// $SOL_E2E_COVERAGE_DIR/records.jsonl, with the app's raw LLVM profile next to it.
// e2e/affected/map.ts turns a full run's records into the coverage map. Without the
// variable every function here returns at once, so a normal run pays nothing.

import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { lastTestParts } from "./artifacts";

const REPO = resolve(import.meta.dir, "../..");

/**
 * The run that asked for coverage, and only that one: a `bun test` a test starts itself
 * (artifacts.test.ts runs fixtures) inherits the variable but isn't part of the map. The
 * first bun process to load this module owns the collection; preload.ts loads it before
 * any test file, so that is the run's own process whatever order the files run in. In a
 * parallel run it is each of bun's workers, which load it anew for every file.
 */
function ownsCollection(): boolean {
	if (!process.env.SOL_E2E_COVERAGE_DIR) return false;
	process.env.SOL_E2E_COVERAGE_OWNER ??= String(process.pid);
	return process.env.SOL_E2E_COVERAGE_OWNER === String(process.pid);
}
const DIR = ownsCollection() ? process.env.SOL_E2E_COVERAGE_DIR : undefined;

/** Whether this process collects coverage (for the tooling's tests). */
export function collecting(): boolean {
	return DIR !== undefined;
}

/**
 * What a record covers: `launch`, what the app ran while starting (before the file's first
 * test, or in a relaunch); `test`, one test (its `beforeEach` reset included); `part`, what
 * a test ran before it relaunched the app, or in an app of its own `describe` next to the file's,
 * merged into the file's next `test` record.
 */
export type CoverageKind = "launch" | "part" | "test";

/** One line of records.jsonl. */
export type CoverageRecord = {
	/** The test file, relative to the repo. */
	file: string;
	kind: CoverageKind;
	/** Source files the app reported (as it knows them: absolute paths at build time). */
	files: string[];
	/** The raw LLVM profile written for this record, or null. */
	profile: string | null;
	/**
	 * For a `test` record: the test's full name as `bun test -t` sees it (its describes' names
	 * and its own, joined by spaces, from preload.ts), so the map doesn't depend on the order
	 * tests ran in.
	 */
	test?: string;
};

type Sender = { send(cmd: string, args?: Record<string, unknown>, timeout?: number): Promise<unknown> };

/** The `coverage` command's reply. */
export type CoverageReply = {
	/** Source files run since launch or the last reset (absolute paths at build time). */
	files: string[];
	/** The raw LLVM profile written, or null. */
	profile: string | null;
	/** What the build counts: JS modules, native code. */
	instrumented: { js: boolean; native: boolean };
};

/** The `coverage` command: what ran since the last reset; `reset` zeroes the counters after. */
export async function coverage(sol: Sender, options: { reset?: boolean; profile?: string } = {}): Promise<CoverageReply> {
	return (await sol.send("coverage", options, 15_000)) as CoverageReply;
}

/** The test file that called the function calling this one (relative to the repo). */
export function callerTestFile(): string {
	if (!DIR) return "";
	const path = new Error().stack?.match(/\/[^\s()]+\.test\.ts(?=:\d+)/)?.[0];
	return path ? relative(REPO, path) : "unknown";
}

/**
 * When the run collects coverage: what the app ran since the last call, recorded for
 * `file`, and the counters reset. Fails if the build has no coverage at all, so a map is
 * never built from empty coverage.
 */
export async function collectCoverage(sol: Sender, file: string, kind: CoverageKind): Promise<void> {
	if (!DIR) return;
	const profile = join(DIR, "profiles", `${randomUUID()}.profraw`);
	mkdirSync(join(DIR, "profiles"), { recursive: true });
	const reply = await coverage(sol, { reset: true, profile });
	if (!reply.instrumented.js && !reply.instrumented.native) {
		throw new Error(
			`SOL_E2E_COVERAGE_DIR is set but the app has no coverage (${JSON.stringify(reply.instrumented)}): rebuild it with scripts/e2e-build.sh`,
		);
	}
	const record: CoverageRecord = { file, kind, files: reply.files, profile: reply.profile };
	if (kind === "test") record.test = lastTestParts()?.join(" ");
	appendFileSync(join(DIR, "records.jsonl"), `${JSON.stringify(record)}\n`);
}
