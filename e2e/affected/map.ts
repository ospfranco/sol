// The per-test coverage map (spec 0 § D): which source files each e2e test ran, JS and
// native, repo-relative. Built from a full run with SOL_E2E_COVERAGE_DIR set (the driver's
// records, e2e/driver/coverage.ts) and bun's JUnit report, which names the tests in the
// order they ran; kept in build/e2e-coverage/map.json (gitignored), one per worktree.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import type { CoverageRecord } from "../driver/coverage";

export const REPO = resolve(import.meta.dir, "../..");
export const MAP_VERSION = 1;

/** What one test file's tests ran; null for a file whose tests collected nothing. */
export type FileCoverage = {
	/** Files the app ran while starting: every test of the file depends on them. */
	launch: string[];
	/** Files each test ran (its reset included), by full test name. */
	tests: Record<string, string[]>;
} | null;

export type CoverageMap = {
	version: number;
	/** The commit the map was built at, and the files that differed from it then. */
	commit: string;
	uncommitted: string[];
	builtAt: string;
	files: Record<string, FileCoverage>;
};

export function readMap(path: string): CoverageMap | null {
	if (!existsSync(path)) return null;
	try {
		const map = JSON.parse(readFileSync(path, "utf8")) as CoverageMap;
		return map.version === MAP_VERSION ? map : null;
	} catch {
		return null;
	}
}

/** Every source file some test ran. */
export function mappedFiles(map: CoverageMap): Set<string> {
	const files = new Set<string>();
	for (const coverage of Object.values(map.files)) {
		for (const file of coverage?.launch ?? []) files.add(file);
		for (const ran of Object.values(coverage?.tests ?? {})) for (const file of ran) files.add(file);
	}
	return files;
}

// MARK: JUnit

export type JUnitTest = {
	file: string;
	/** The full name as `bun test -t` sees it: `parts` joined by spaces. */
	name: string;
	/** The names of the enclosing describes, outermost first, and the test's own. */
	parts: string[];
	skipped: boolean;
	failed: boolean;
	/** Seconds. */
	time: number;
	/** A failure's type (`TimeoutError`, `AssertionError`, …) and message. */
	failure?: { type: string; message: string };
};

function attributes(tag: string): Record<string, string> {
	const decode = (value: string) =>
		value.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (_, entity: string) => {
			const named: Record<string, string> = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
			if (entity[0] !== "#") return named[entity.toLowerCase()];
			return String.fromCodePoint(entity[1] === "x" ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1)));
		});
	const found: Record<string, string> = {};
	for (const [, key, value] of tag.matchAll(/(\w+)="([^"]*)"/g)) found[key] = decode(value);
	return found;
}

/** The tests in bun's JUnit report, in report order, with their full names. */
export function junitTests(xml: string): JUnitTest[] {
	const tests: JUnitTest[] = [];
	const suites: string[] = [];
	let file = "";
	let open: JUnitTest | null = null;
	for (const [tag, close, kind, attrs, selfClosing] of xml.matchAll(
		/<(\/?)(testsuite|testcase|skipped|failure|error)\b([^>]*?)(\/?)>/g,
	)) {
		if (kind === "testsuite") {
			if (close) suites.pop();
			else {
				const { name, file: path } = attributes(tag);
				if (suites.length === 0) file = path ?? name;
				suites.push(name);
			}
		} else if (kind === "testcase") {
			if (close) {
				if (open) tests.push(open);
				open = null;
				continue;
			}
			const own = attributes(attrs);
			// From the nested suites, not `classname`: that joins the describes with " > ", which a
			// name may hold too.
			const parts = [...suites.slice(1), own.name];
			const test = { file, name: parts.join(" "), parts, skipped: false, failed: false, time: Number(own.time ?? 0) };
			if (selfClosing) tests.push(test);
			else open = test;
		} else if (kind === "skipped" && open) {
			open.skipped = true;
		} else if ((kind === "failure" || kind === "error") && open && !close) {
			open.failed = true;
			const { type = "", message = "" } = attributes(attrs);
			open.failure ??= { type, message };
		}
	}
	return tests;
}

// MARK: Native profiles

async function output(cmd: string[]): Promise<string> {
	const child = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
	const [text, error, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	if (code !== 0) throw new Error(`${cmd.join(" ")} failed (${code}): ${error.trim()}`);
	return text;
}

/** The instrumented binary of the app: the debug dylib Xcode splits out, else the executable. */
function instrumentedBinary(app: string): string {
	const dylib = join(dirname(app), `${app.split("/").pop()}.debug.dylib`);
	return existsSync(dylib) ? dylib : app;
}

/**
 * Turns raw LLVM profiles into the source files their executed functions are in. One
 * `llvm-cov export` gives each function's file; then `llvm-profdata show --covered` lists a
 * profile's executed functions (file-local ones carry their file in the name).
 */
async function nativeFiles(profiles: string[], app: string): Promise<Map<string, string[]>> {
	const result = new Map<string, string[]>();
	if (profiles.length === 0) return result;
	const binary = instrumentedBinary(app);
	const merged = `${profiles[0]}.profdata`;
	await output(["xcrun", "llvm-profdata", "merge", "-sparse", profiles[0], "-o", merged]);
	const exported = JSON.parse(
		await output(["xcrun", "llvm-cov", "export", "-skip-expansions", `-instr-profile=${merged}`, binary]),
	) as { data: { functions: { name: string; filenames: string[] }[] }[] };
	const fileOf = new Map(exported.data[0].functions.map((fn) => [fn.name, fn.filenames[0]]));
	const queue = [...profiles];
	const worker = async () => {
		for (let profile = queue.shift(); profile; profile = queue.shift()) {
			const names = (await output(["xcrun", "llvm-profdata", "show", "--covered", "--all-functions", profile]))
				.split("\n")
				.filter(Boolean);
			const files = new Set<string>();
			for (const name of names) {
				const file = name.match(/^(\/[^:]+):/)?.[1] ?? fileOf.get(name);
				if (file) files.add(file);
			}
			result.set(profile, [...files]);
		}
	};
	await Promise.all(Array.from({ length: 8 }, worker));
	return result;
}

// MARK: Building

/** Repo-relative app sources only: src/ and macos/, without Pods and the test bridge. */
export function appSource(path: string): string | null {
	const file = relative(REPO, resolve(REPO, path));
	if (file.startsWith("..")) return null;
	if (file.startsWith("src/testing/") || file.startsWith("macos/sol-macOS/Testing/")) return null;
	if (file.startsWith("src/")) return file;
	if (file.startsWith("macos/") && !file.startsWith("macos/Pods/")) return file;
	return null;
}

/**
 * The map from a full run: the driver's records (one per test, named by preload.ts, in the
 * order the tests ran, plus `launch` and `part` records) checked against the JUnit report's
 * tests file by file. Fails if they don't match: a map must never name the wrong test.
 */
export async function buildMap(options: {
	records: CoverageRecord[];
	junit: Pick<JUnitTest, "file" | "name" | "skipped" | "failed">[];
	/**
	 * Tests left out of the map on both sides (quarantined tests that failed or timed out:
	 * no record, or a partial one); the selection then treats them as not in the map yet.
	 */
	leaveOut?: { file: string; name: string }[];
	app: string;
	commit: string;
	uncommitted: string[];
}): Promise<CoverageMap> {
	const profiles = options.records.flatMap((record) => (record.profile ? [record.profile] : []));
	const native = await nativeFiles(profiles, options.app);
	const filesOf = (record: CoverageRecord) =>
		[...record.files, ...(record.profile ? (native.get(record.profile) ?? []) : [])]
			.map(appSource)
			.filter((file): file is string => file !== null);

	const files: Record<string, FileCoverage> = {};
	const testFiles = [...new Set(options.junit.map((test) => test.file))];
	const stray = [...new Set(options.records.map((record) => record.file))].filter((file) => !testFiles.includes(file));
	if (stray.length > 0) {
		// "unknown": the driver found no test file on the stack (e2e/driver/coverage.ts →
		// callerTestFile), as when setupSol() is called through an async helper.
		throw new Error(
			`coverage records for ${stray.join(", ")}, not a test file of the run: their tests can't be mapped; call setupSol() from the test file itself`,
		);
	}
	for (const testFile of testFiles) {
		const leftOut = new Set((options.leaveOut ?? []).filter((test) => test.file === testFile).map((test) => test.name));
		const ran = options.junit.filter((test) => test.file === testFile && !test.skipped && !leftOut.has(test.name));
		const records = options.records.filter((record) => record.file === testFile);
		if (records.length === 0) {
			files[testFile] = null; // tests that launch their own apps (launch, spike)
			continue;
		}
		const launch = new Set<string>();
		const perTest: { name: string; files: string[] }[] = [];
		let pending = new Set<string>();
		for (const record of records) {
			if (record.kind === "launch") for (const file of filesOf(record)) launch.add(file);
			else {
				for (const file of filesOf(record)) pending.add(file);
				if (record.kind === "test") {
					perTest.push({ name: record.test ?? "", files: [...pending].sort() });
					pending = new Set();
				}
			}
		}
		// A left-out test that relaunched and then timed out leaves its `part` record pending, and
		// that merges into the file's next test record: that test maps to more files than it ran,
		// which selects it more often, never less (the safe side).
		const kept = perTest.filter((test) => !leftOut.has(test.name));
		// The same tests, each as often as it ran (--rerun-each, a name used twice).
		const recorded = kept.map((test) => test.name).sort();
		const reported = ran.map((test) => test.name).sort();
		if (recorded.join("\n") !== reported.join("\n")) {
			const missing = reported.filter((name) => !recorded.includes(name));
			const extra = recorded.filter((name) => !reported.includes(name));
			throw new Error(
				`${testFile}: ${kept.length} coverage records for ${ran.length} tests that ran` +
					(missing.length > 0 ? `; no record for ${missing.join(", ")}` : "") +
					(extra.length > 0 ? `; records for tests the report doesn't list: ${extra.join(", ")}` : "") +
					"; the run must pass in full to build the map",
			);
		}
		const tests: Record<string, string[]> = {};
		for (const { name, files: ran } of kept) tests[name] = [...new Set([...(tests[name] ?? []), ...ran])].sort();
		files[testFile] = { launch: [...launch].sort(), tests };
	}
	return {
		version: MAP_VERSION,
		commit: options.commit,
		uncommitted: options.uncommitted,
		builtAt: new Date().toISOString(),
		files,
	};
}

export function writeMap(path: string, map: CoverageMap) {
	writeFileSync(path, `${JSON.stringify(map, null, 1)}\n`);
}
