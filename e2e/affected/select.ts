// Change-based test selection (spec 0 § D), run by scripts/test-affected.sh: picks the e2e
// tests a change can affect through the per-test coverage map (map.ts), runs them with the
// unit tests bun finds for the change, and burns in the tests that aren't proven stable
// (stability.ts). How to use it and why it decides as it does: docs/fork/e2e-step4.md.

import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { CoverageRecord } from "../driver/coverage";
import { APP, appFresh, appTime, buildInputs, COVERAGE, git, knownApp, paths, stampApp } from "./app";
import {
	buildMap,
	type CoverageMap,
	junitTests,
	MAP_VERSION,
	mappedFiles,
	REPO,
	readMap,
	writeMap,
} from "./map";
import { type Entry as Quarantined, readQuarantine } from "../tools/quarantine";
import { shellQuote } from "../tools/run";
import { byPasses, progress, readLedger, type Unproven, unprovenTests } from "./stability";
import { changedTests, ignoredPatterns, type ParsedFile, type ParsedTest, parseTests } from "./tests";

/** The exit code of --check when no e2e test ran: check.sh must not call that a pass. */
const E2E_SKIPPED = 3;

const USAGE = `Usage: scripts/test-affected.sh [--base <ref>] [--plan] [--full] [--no-build]
       scripts/test-affected.sh --changed-tests [--base <ref>]
       scripts/test-affected.sh --build-only

Runs the tests a change can affect: unit tests (bun test --changed), the e2e tests whose
recorded coverage meets the changed files, the @smoke set, new or changed tests, and tests that
failed since they were last stable. Then the burn-in: those last two kinds run until they passed
20 times in a row, once; passes are kept in build/e2e-coverage/stability.json, so a stable test
isn't burned in again until it changes or fails. Changes are the diff against the merge base with
origin/main plus uncommitted and untracked files.

  --base <ref>     compare against <ref> instead of the merge base with origin/main
  --plan           print what would run and why, run nothing
  --full           run every e2e test (and rebuild the coverage map)
  --no-build       don't build the E2E app: test the one in build/ (e2e skipped if none,
                   which fails with --full; no map is built from an app that
                   may be older than the sources)
  --changed-tests  print the new or changed tests since the base, one per line:
                   <file> TAB <test name> TAB <bun test -t pattern>; nothing else
  --build-only     build the E2E app if the sources changed since the last build, and stop: the
                   next call tests it (CI saves its build cache in between)
  --check          as called by scripts/check.sh: other arguments are check.sh's own and
                   ignored, the unit tests are left to check.sh, and the exit code is
                   ${E2E_SKIPPED} when there was no app to test`;

const MAP = join(COVERAGE, "map.json");
const RUN = join(COVERAGE, "run");
/** Every e2e run goes through step 5's wrapper: random order, no retries, quarantine, artifacts. */
const E2E_RUN = "./scripts/e2e-run.sh";

// MARK: git

function lines(text: string): string[] {
	return text.split("\n").filter(Boolean);
}

/** Files at `ref`, or null if it has none at that path. */
function showAt(ref: string, path: string): string | null {
	const result = Bun.spawnSync(["git", "show", `${ref}:${path}`], { cwd: REPO, stdout: "pipe", stderr: "pipe" });
	return result.exitCode === 0 ? result.stdout.toString() : null;
}

export type Change = { path: string; deleted: boolean };

/** Committed since `base`, staged, unstaged and untracked; a rename is a delete and an add. */
function changes(base: string): Change[] {
	const found = new Map<string, Change>();
	const diff = paths(git(["diff", "--name-status", "-z", "--no-renames", base]));
	for (let i = 0; i + 1 < diff.length; i += 2) found.set(diff[i + 1], { path: diff[i + 1], deleted: diff[i] === "D" });
	for (const path of paths(git(["ls-files", "-z", "--others", "--exclude-standard"]))) {
		found.set(path, { path, deleted: false });
	}
	return [...found.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** Whether `ref` names a commit in this repository. */
function isCommit(ref: string): boolean {
	return Bun.spawnSync(["git", "cat-file", "-e", `${ref}^{commit}`], { cwd: REPO, stderr: "pipe" }).exitCode === 0;
}

// MARK: What a changed file means

export type Kind = "docs" | "infra" | "test" | "unit" | "code" | "none";

const INFRA: [RegExp, string][] = [
	[/^(package\.json|bun\.lock|bunfig\.toml|mise\.toml|Gemfile(\.lock)?)$/, "toolchain or dependencies"],
	[/^(babel|metro|tailwind)\.config\.js$|^app\.json$|^index\.js$/, "JS build config"],
	[/(^|\/)tsconfig[^/]*\.json$/, "TypeScript config"],
	[/^patches\//, "patched dependency"],
	[/^macos\/(Podfile(\.lock)?|\.xcode\.env)$|\.(pbxproj|xcscheme|xcconfig)$|\.xcworkspace\//, "Xcode project or pods"],
	[/^macos\/sol-macOS\/Testing\/|^src\/testing\//, "test bridge"],
	[/^e2e\/(driver|fixtures|affected)\//, "e2e driver, fixtures or selection"],
	[/^e2e\/tools\/|^e2e\/quarantine\.json$/, "e2e guard-rails, run wrapper or quarantine"],
	[/^scripts\/(test-affected|e2e-build|e2e-run|e2e-burnin|e2e-gates)\.sh$/, "selection, E2E build, run or gate script"],
];

/** What a change to `path` means for the tests, and why. */
export function classify(path: string): { kind: Kind; why: string } {
	for (const [pattern, why] of INFRA) if (pattern.test(path)) return { kind: "infra", why };
	if (/^e2e\/.*\.test\.ts$/.test(path)) return { kind: "test", why: "test file" };
	if (/^e2e\/.*\.ts$/.test(path)) return { kind: "infra", why: "e2e helper" };
	if (/\.md$|^docs\/|^LICENSE$|^Header\.jpg$/.test(path)) return { kind: "docs", why: "docs" };
	if (/^src\/.*\.test\.[jt]sx?$/.test(path)) return { kind: "unit", why: "unit test" };
	if (/^src\/.*\.d\.ts$/.test(path)) return { kind: "none", why: "type declarations" };
	if (/^(src|macos)\//.test(path)) return { kind: "code", why: "app code" };
	return { kind: "none", why: "not part of the app or its tests" };
}

const ACCEPTANCE_LINE = /^\s*"(e2e\/acceptance\/spec-\d\d\.test\.ts)",?\s*$/;

/**
 * A bunfig.toml change that only removes acceptance files from `pathIgnorePatterns` (a spec's
 * PR turning its tests on): the files it turns on. Null for any other change.
 */
export function acceptanceTurnedOn(diff: string): string[] | null {
	const turnedOn: string[] = [];
	for (const line of diff.split("\n")) {
		if (/^(\+\+\+|---|@@|diff |index |new file|deleted file)/.test(line) || line === "") continue;
		if (line[0] !== "-") return null;
		const file = line.slice(1).match(ACCEPTANCE_LINE)?.[1];
		if (!file) return null;
		turnedOn.push(file);
	}
	return turnedOn;
}

// MARK: The plan

type Picked = { test: ParsedTest; reasons: Set<string> };

/** A path changed since the map was built. */
export type Drift = { path: string; kind: Kind; why: string };

/**
 * What the changes since the map was built mean: code to intersect with the map, tests
 * changed since (`changedSince`: a test file's tests changed since the map, null if it isn't
 * a test file that runs), and full-run reasons. Code and infra the branch changed itself
 * (`own`) are already counted; a test file it changed still adds the tests changed since the
 * map that aren't its own new or changed ones (`burnIn`). Nothing here is burned in.
 */
export function driftEffects(options: {
	drift: Drift[];
	own: Set<string>;
	known: Set<string>;
	changedSince: (path: string) => ParsedTest[] | null;
	burnIn: Map<string, ParsedTest[]>;
}): { code: string[]; tests: Map<string, ParsedTest[]>; full: string[]; notes: { path: string; note: string }[] } {
	const { own, known, changedSince, burnIn } = options;
	const code: string[] = [];
	const tests = new Map<string, ParsedTest[]>();
	const full: string[] = [];
	const notes: { path: string; note: string }[] = [];
	for (const { path, kind, why } of options.drift) {
		if (kind !== "test" && own.has(path)) continue;
		if (kind === "infra") {
			full.push(`${path} changed since the map was built (${why})`);
			notes.push({ path, note: why });
		} else if (kind === "code") {
			code.push(path);
			if (!known.has(path)) full.push(`${path} changed since the map was built and is not in the map`);
			notes.push({ path, note: known.has(path) ? "app code" : "app code, not in the map" });
		} else if (kind === "test") {
			const since = changedSince(path);
			if (since === null) continue;
			const mine = new Set((burnIn.get(path) ?? []).map((test) => test.pattern));
			const changed = since.filter((test) => !mine.has(test.pattern));
			if (own.has(path) && changed.length === 0) continue; // listed with the branch's changes
			if (changed.length > 0) tests.set(path, changed);
			notes.push({ path, note: `test file: ${changed.length} changed` });
		}
	}
	return { code, tests, full, notes };
}

/**
 * The tests the map says `changedCode` reaches: those that ran a changed file, and every
 * test of a file whose app ran one while starting; with the reason for each.
 */
export function mapSelection(
	parsed: Map<string, ParsedFile>,
	map: CoverageMap,
	changedCode: Set<string>,
): { file: string; test: ParsedTest; reason: string }[] {
	const picks: { file: string; test: ParsedTest; reason: string }[] = [];
	const meets = (files: string[]) => files.filter((file) => changedCode.has(file));
	const short = (files: string[]) =>
		files.length <= 2 ? files.join(", ") : `${files.slice(0, 2).join(", ")} +${files.length - 2}`;
	for (const [file, head] of parsed) {
		const coverage = map.files[file];
		const all = (reason: string) => {
			for (const test of head.tests) picks.push({ file, test, reason });
		};
		if (coverage === null) {
			all("collects no coverage (launches its own apps); code changed");
			continue;
		}
		if (coverage === undefined) {
			all("not in the map yet; code changed");
			continue;
		}
		// What the app ran while starting (module top levels, constructors, and a relaunch's
		// start) counts for every test in the file: each test runs on what it set up.
		const atLaunch = meets(coverage.launch);
		const names = Object.keys(coverage.tests);
		for (const test of head.tests) {
			if (atLaunch.length > 0) picks.push({ file, test, reason: `launch runs ${short(atLaunch)}` });
			const pattern = new RegExp(test.pattern);
			const mapped = names.filter((name) => pattern.test(name));
			if (mapped.length === 0) {
				picks.push({ file, test, reason: "not in the map yet; code changed" });
				continue;
			}
			const ran = meets([...new Set(mapped.flatMap((name) => coverage.tests[name]))]);
			if (ran.length > 0) picks.push({ file, test, reason: `runs ${short(ran)}` });
		}
	}
	return picks;
}

type Plan = {
	base: string;
	map: CoverageMap | null;
	changes: { path: string; note: string }[];
	/**
	 * Changed since the map was built: code and infra files not in `changes`, and test files
	 * with tests changed since that aren't the branch's own new or changed ones.
	 */
	drift: { path: string; note: string }[];
	/** Why everything runs; empty when a selection runs. */
	full: string[];
	/** The selected tests by file, in head order. */
	tests: Map<string, Picked[]>;
	/** New or changed tests (and turned-on acceptance files). */
	burnIn: Map<string, ParsedTest[]>;
	/** The tests to burn in as the ledger is now, and how many of `burnIn` it calls stable. */
	unproven: Unproven[];
	stable: number;
	/** The test files that run, and the quarantine, to ask the ledger again after a run. */
	parsed: Map<string, ParsedFile>;
	quarantined: Quarantined[];
	notes: string[];
	total: number;
};

function makePlan(base: string, forceFull: boolean): Plan {
	const map = readMap(MAP);
	const changed = changes(base);
	const full: string[] = [];
	if (forceFull) full.push("--full");
	if (!map) full.push(existsSync(MAP) ? `the map is from another version (want ${MAP_VERSION})` : "no coverage map yet");
	else if (!isCommit(map.commit)) full.push(`the map's commit ${map.commit.slice(0, 9)} is not in this repository`);
	const messages = lines(git(["log", "--format=%H %s%n%b", `${base}..HEAD`]));
	if (messages.some((line) => line.includes("[full-e2e]"))) full.push("a commit message says [full-e2e]");

	const bunfig = readFileSync(join(REPO, "bunfig.toml"), "utf8");
	const ignored = ignoredPatterns(bunfig).map((pattern) => new Bun.Glob(pattern));
	const isIgnored = (path: string) => ignored.some((glob) => glob.match(path));
	const testFiles = paths(git(["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "e2e"]))
		.filter((path) => /\.test\.ts$/.test(path) && existsSync(join(REPO, path)) && !isIgnored(path))
		.sort();
	const parsed = new Map(testFiles.map((file) => [file, parseTests(readFileSync(join(REPO, file), "utf8"), file)]));
	const total = [...parsed.values()].reduce((sum, file) => sum + file.tests.length, 0);

	const tests = new Map<string, Picked[]>();
	const pick = (file: string, test: ParsedTest, reason: string) => {
		const picked = tests.get(file) ?? [];
		const found = picked.find((entry) => entry.test.pattern === test.pattern);
		if (found) found.reasons.add(reason);
		else picked.push({ test, reasons: new Set([reason]) });
		tests.set(file, picked);
	};
	const burnIn = new Map<string, ParsedTest[]>();
	const notes: string[] = [];
	const known = map ? mappedFiles(map) : new Set<string>();
	const changedCode: string[] = [];
	const changeNotes: { path: string; note: string }[] = [];

	for (const change of changed) {
		const { kind, why } = classify(change.path);
		let note = why;
		if (kind === "infra") {
			const turnedOn =
				change.path === "bunfig.toml" ? acceptanceTurnedOn(git(["diff", "-U0", base, "--", "bunfig.toml"])) : null;
			if (turnedOn && turnedOn.length > 0) {
				note = `turns on ${turnedOn.join(", ")}`;
				for (const file of turnedOn) {
					const head = parsed.get(file);
					if (head) burnIn.set(file, head.tests);
				}
			} else {
				full.push(`${change.path} changed (${why})`);
			}
		} else if (kind === "test") {
			if (change.deleted) note = "test file, deleted";
			else if (isIgnored(change.path)) note = "test file, ignored by bunfig.toml (not run)";
			else {
				const { tests: newOrChanged, whole } = changedTests(
					showAt(base, change.path),
					readFileSync(join(REPO, change.path), "utf8"),
				);
				note = whole
					? `test file: all ${newOrChanged.length} tests new or changed`
					: `test file: ${newOrChanged.length} new or changed`;
				if (newOrChanged.length > 0) burnIn.set(change.path, newOrChanged);
			}
		} else if (kind === "code") {
			changedCode.push(change.path);
			if (map && !known.has(change.path)) {
				full.push(`${change.path} is not in the map`);
				note = "app code, not in the map";
			}
		}
		changeNotes.push({ path: change.path, note });
	}

	// The map records the tree it was built from; what changed since then (a merge of main,
	// a commit made after the run) may have changed what the tests run, so it counts too.
	let drift: { path: string; note: string }[] = [];
	const driftTests = new Map<string, ParsedTest[]>();
	if (map && isCommit(map.commit)) {
		const own = new Set(changed.map((change) => change.path));
		const since = [...new Set([...changes(map.commit).map((change) => change.path), ...map.uncommitted])]
			.sort()
			.map((path) => ({ path, ...classify(path) }));
		const changedSince = (path: string) => {
			const head = parsed.get(path); // a test file that runs (not deleted, not ignored)
			if (!head) return null;
			// Uncommitted when the map was built: what it held then is unknown, so all of it.
			if (map.uncommitted.includes(path)) return head.tests;
			return changedTests(showAt(map.commit, path), readFileSync(join(REPO, path), "utf8")).tests;
		};
		const effects = driftEffects({ drift: since, own, known, changedSince, burnIn });
		changedCode.push(...effects.code);
		full.push(...effects.full);
		drift = effects.notes;
		for (const [file, list] of effects.tests) driftTests.set(file, list);
	}

	// The tests: smoke always, new or changed ones, and what the map says the code reaches.
	for (const [file, head] of parsed) for (const test of head.tests) if (test.name.includes("@smoke")) pick(file, test, "smoke");
	for (const [file, list] of burnIn) for (const test of list) pick(file, test, "new or changed");
	for (const [file, list] of driftTests) for (const test of list) pick(file, test, "changed since the map was built");
	// Failed since it was last stable: once here first, so a test that is simply broken isn't burned in.
	const quarantined = readQuarantine().entries;
	const { unproven, stable } = unprovenTests({ parsed, changed: burnIn, ledger: readLedger(), quarantined });
	for (const { file, test, failed } of unproven) if (failed) pick(file, test, "failed since it was last stable");
	if (map && changedCode.length > 0) {
		for (const { file, test, reason } of mapSelection(parsed, map, new Set(changedCode))) pick(file, test, reason);
	}
	// Head order within each file.
	for (const [file, picked] of tests) {
		const order = (parsed.get(file)?.tests ?? []).map((test) => test.pattern);
		picked.sort((a, b) => order.indexOf(a.test.pattern) - order.indexOf(b.test.pattern));
	}
	if (full.length === 0 && drift.length === 0) {
		if (changed.length === 0) notes.push("no changes: smoke only");
		else if (changeNotes.every((change) => classify(change.path).kind === "docs")) notes.push("docs only: smoke only");
	}
	return { base, map, changes: changeNotes, drift, full, tests, burnIn, unproven, stable, parsed, quarantined, notes, total };
}

// MARK: Printing

function printPlan(plan: Plan, writesMap: boolean) {
	const short = (sha: string) => sha.slice(0, 9);
	const map = plan.map
		? `map built at ${short(plan.map.commit)}${plan.map.uncommitted.length > 0 ? " (with uncommitted changes)" : ""} on ${plan.map.builtAt.slice(0, 16).replace("T", " ")} UTC`
		: "no map";
	console.log(`base ${short(plan.base)}; ${map}`);
	console.log(`changes (${plan.changes.length}):`);
	const width = Math.min(60, Math.max(0, ...plan.changes.map((change) => change.path.length)));
	for (const change of plan.changes) console.log(`  ${change.path.padEnd(width)}  ${change.note}`);
	if (plan.drift.length > 0) {
		console.log(`also changed since the map was built (${plan.drift.length}):`);
		for (const change of plan.drift) console.log(`  ${change.path.padEnd(width)}  ${change.note}`);
	}
	for (const note of plan.notes) console.log(note);
	if (plan.full.length > 0) {
		const map = writesMap ? "and rebuild the map" : "without rebuilding the map (the app may be older than the sources)";
		console.log(`run: all ${plan.total} e2e tests, ${map}. Full run because:`);
		for (const why of plan.full) console.log(`  ${why}`);
	} else {
		const count = [...plan.tests.values()].reduce((sum, picked) => sum + picked.length, 0);
		console.log(`run: ${count} of ${plan.total} e2e tests in ${plan.tests.size} files`);
		for (const [file, picked] of plan.tests) {
			console.log(`  ${file}`);
			for (const { test, reasons } of picked) console.log(`    ${test.name}  ← ${[...reasons].join("; ")}`);
		}
	}
	const { unproven, stable } = plan;
	const proven = stable > 0 ? `; ${stable} new or changed tests skipped, proven stable` : "";
	if (unproven.length > 0) console.log(`burn-in: ${unproven.length} tests not proven stable yet${proven}`);
	else console.log(plan.burnIn.size > 0 ? `burn-in: nothing to prove${proven}` : "burn-in: no new or changed tests");
	for (const test of unproven) console.log(`  ${test.file}  ${test.test.name}  ← ${progress(test)}`);
}

// MARK: Running

async function run(cmd: string[], env: Record<string, string> = {}): Promise<number> {
	console.log(`$ ${cmd.map(shellQuote).join(" ")}`);
	const child = Bun.spawn(cmd, { cwd: REPO, env: { ...process.env, ...env }, stdio: ["inherit", "inherit", "inherit"] });
	return await child.exited;
}

/**
 * `bun test` arguments for these tests: the files and, unless every test in them runs, one
 * name filter (`-t` applies to all the files, so a name another file shares runs there too).
 */
export function testArgs(tests: Map<string, ParsedTest[]>): string[] {
	const files = [...tests.keys()];
	const all = files.every(
		(file) => (tests.get(file)?.length ?? 0) >= parseTests(readFileSync(join(REPO, file), "utf8")).tests.length,
	);
	if (all) return files;
	const names = [...new Set([...tests.values()].flat().map((test) => test.pattern.slice(1, -1)))];
	return [...files, "-t", `^(?:${names.join("|")})$`];
}

/**
 * Whether the app the tests will use is built from these sources, so a full run may collect
 * coverage and write the map: not an app from $SOL_E2E_APP (its sources are unknown), nor
 * one --no-build keeps that this script didn't build from the same inputs.
 */
function appMatchesSources(build: boolean): boolean {
	return !process.env.SOL_E2E_APP && (build || appFresh());
}

/**
 * Builds the E2E app unless the last build here had the same inputs. With --no-build, or an
 * app from $SOL_E2E_APP, tests what is there. `runBuild`: runs the build command, for a caller
 * that must be able to stop it.
 */
export async function ensureApp(build: boolean, runBuild = run): Promise<"ok" | "failed" | "missing"> {
	if (process.env.SOL_E2E_APP) {
		if (appTime() > 0) return "ok";
		console.log(`SOL_E2E_APP is set, but there is no app at ${APP}`);
		return "failed";
	}
	if (appTime() === 0 && !build) return "missing";
	const inputs = buildInputs();
	const fresh = appFresh(inputs);
	if (!build) {
		if (!fresh) console.log("warning: --no-build, and the E2E app may be older than these changes");
		return "ok";
	}
	if (fresh) {
		console.log("E2E app up to date (same inputs as its last build)");
		return "ok";
	}
	if ((await runBuild(["./scripts/e2e-build.sh"])) !== 0) return "failed";
	stampApp(inputs);
	return "ok";
}

/**
 * Every e2e test. With `writesMap` it collects coverage and a passing run rebuilds the map;
 * without (the app may be older than the sources) it asks for no coverage at all.
 */
async function fullRun(writesMap: boolean): Promise<number> {
	if (!writesMap) return await run([E2E_RUN, "e2e"]);
	rmSync(RUN, { recursive: true, force: true });
	mkdirSync(RUN, { recursive: true });
	// The run wrapper leaves its JUnit reports (junit.xml, and junit-quarantine.xml when
	// quarantined tests ran apart) and any failure artifacts in RUN.
	const status = await run([E2E_RUN, "--artifacts", RUN, "e2e"], { SOL_E2E_COVERAGE_DIR: RUN });
	if (status !== 0) {
		console.log("map not rebuilt: the full run failed");
		return status;
	}
	const records = lines(readFileSync(join(RUN, "records.jsonl"), "utf8")).map((line) => JSON.parse(line) as CoverageRecord);
	const commit = git(["rev-parse", "HEAD"]).trim();
	const uncommitted = [
		...paths(git(["diff", "--name-only", "-z", "HEAD"])),
		...paths(git(["ls-files", "-z", "--others", "--exclude-standard"])),
	].sort();
	const started = performance.now();
	const report = (name: string) => {
		const path = join(RUN, name);
		return existsSync(path) ? junitTests(readFileSync(path, "utf8")) : [];
	};
	// Quarantined tests ran apart and never gate: one that failed or timed out (bun killed its
	// app, so no record) stays out of the map, and is selected as "not in the map yet".
	const quarantined = report("junit-quarantine.xml");
	const leaveOut = quarantined.filter((test) => test.failed);
	const junit = [...report("junit.xml"), ...quarantined];
	const map = await buildMap({ records, junit, leaveOut, app: APP, commit, uncommitted });
	writeMap(MAP, map);
	const tests = Object.values(map.files).reduce((sum, file) => sum + Object.keys(file?.tests ?? {}).length, 0);
	console.log(
		`map rebuilt: ${tests} tests, ${mappedFiles(map).size} source files, at ${commit.slice(0, 9)}${uncommitted.length > 0 ? " plus uncommitted changes" : ""} (${((performance.now() - started) / 1000).toFixed(1)} s): ${MAP.slice(REPO.length + 1)}`,
	);
	return 0;
}

/**
 * Runs each unproven test as often as it still needs to be stable, the affected run's passes
 * counted. When runs can't be recorded (an app of unknown sources) that is every pass, every time.
 */
async function burnIn(plan: Plan): Promise<number> {
	const { parsed, quarantined } = plan;
	const unproven = () => unprovenTests({ parsed, changed: plan.burnIn, ledger: readLedger(), quarantined }).unproven;
	const recorded = knownApp() !== null;
	const tests = unproven();
	if (tests.length === 0) return 0;
	console.log(`== burn-in: ${tests.length} tests not proven stable yet (docs/fork/e2e-step5.md)`);
	if (!recorded) console.log("not recorded: the app isn't known to be built from these sources");
	for (const test of tests) console.log(`  ${test.file}  ${test.test.name}  ← ${progress(test)}`);
	let status = 0;
	for (const [passes, group] of byPasses(tests, recorded)) {
		if ((await run([E2E_RUN, "--rerun-each", String(passes), ...testArgs(group)])) !== 0) status = 1;
	}
	if (!recorded) return status;
	const left = unproven();
	console.log(`burn-in: ${tests.length - left.length} of ${tests.length} tests now stable`);
	if (left.length > 0 && status === 0) {
		console.log("burn-in FAILED: every run passed, but these tests are still not proven (a run wasn't recorded, or didn't run them):");
		for (const test of left) console.log(`  ${test.file}  ${test.test.name}  ← ${progress(test)}`);
		return 1;
	}
	return status;
}

async function main() {
	const args = process.argv.slice(2);
	const check = args.includes("--check");
	const option = (name: string) => args.includes(name);
	const baseIndex = args.indexOf("--base");
	if (baseIndex >= 0 && !args[baseIndex + 1]) throw new Error("--base needs a ref");
	const known = ["--base", "--plan", "--full", "--no-build", "--changed-tests", "--build-only", "--check", "--help", "-h"];
	const unknown = args.filter((arg, i) => !known.includes(arg) && i !== baseIndex + 1);
	if (option("--help") || option("-h") || (!check && unknown.length > 0)) {
		console.log(USAGE);
		process.exit(unknown.length > 0 && !check ? 2 : 0);
	}
	if (option("--build-only")) return (await ensureApp(true)) === "ok" ? 0 : 1;
	const base = baseIndex >= 0 ? git(["rev-parse", args[baseIndex + 1]]).trim() : git(["merge-base", "HEAD", "origin/main"]).trim();

	if (option("--changed-tests")) {
		const plan = makePlan(base, false);
		for (const [file, list] of plan.burnIn) for (const test of list) console.log(`${file}\t${test.name}\t${test.pattern}`);
		return 0;
	}

	console.log("== affected tests (scripts/test-affected.sh; docs/fork/e2e-step4.md)");
	const plan = makePlan(base, option("--full"));
	const writesMap = appMatchesSources(!option("--no-build"));
	printPlan(plan, writesMap);
	if (option("--plan")) return 0;

	let status = 0;
	if (check) console.log("unit tests: run in full by check.sh above");
	else {
		const unit = plan.full.length > 0 ? ["bun", "test", "src"] : ["bun", "test", `--changed=${base}`, "src"];
		if ((await run(unit)) !== 0) status = 1;
	}

	const app = await ensureApp(!option("--no-build"));
	if (app === "missing") {
		console.log("e2e skipped: no E2E app to test, and --no-build (scripts/e2e-build.sh builds one)");
		if (check) return E2E_SKIPPED;
		return option("--full") ? 1 : status;
	}
	if (app === "failed") return 1;

	let affected = 0;
	if (plan.full.length > 0) affected = await fullRun(writesMap);
	else if (plan.tests.size > 0) {
		const selected = new Map([...plan.tests].map(([file, picked]) => [file, picked.map((entry) => entry.test)]));
		affected = await run([E2E_RUN, ...testArgs(selected)]);
	}
	if (affected !== 0) {
		// Red either way, and broken tests that each wait for a timeout would take long to repeat.
		console.log("burn-in skipped: the affected e2e tests failed");
		return 1;
	}
	return (await burnIn(plan)) === 0 ? status : 1;
}

if (import.meta.main) {
	try {
		process.exit(await main());
	} catch (error) {
		console.error(`test-affected: ${(error as Error).message}`);
		process.exit(2);
	}
}
