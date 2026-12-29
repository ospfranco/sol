// Failure artifacts: every failing e2e test leaves what an agent needs to debug it
// without asking, in build/e2e-artifacts/<run>/<file>/<test>/ (or $SOL_E2E_ARTIFACTS/<file>/<test>/):
// the tree, effects, clipboard, test errors, window state, a panel screenshot, the app's logs, the
// last bridge commands and the debug dump. Gathering is bounded by short timeouts and never throws,
// so it can't hang a run or hide the original failure; a dead app still yields its logs and the
// command history. `preload.ts` calls `collectFailure` when a test fails; `index.ts` keeps the
// command log and registers each running app here.

import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "../..");
/** How many bridge commands each app keeps for the artifacts. */
const COMMANDS_KEPT = 50;
/** Longest a JSON value in commands.json gets before it is cut. */
const VALUE_CHARS = 4000;
/** Time limits for gathering from a live app: one command, and the screenshot. */
const CAPTURE_MS = 1000;
const SCREENSHOT_MS = 2000;
/** See SOL_E2E_SLOW_GATHER below. */
const SLOW_GATHER_MS = 1000;

export type CommandRecord = {
	at: string;
	cmd: string;
	/** Sent this many times in a row with the same arguments (a wait polling): the last one is shown. */
	repeated?: number;
	args?: unknown;
	ms?: number;
	ok?: boolean;
	result?: unknown;
	error?: string;
};

/**
 * A ring buffer of an app's last bridge commands, with their arguments and replies. A command
 * repeated with the same arguments (a wait polling `tree`) takes one entry, so a long wait doesn't
 * push out the steps before it.
 */
export class CommandLog {
	private entries: CommandRecord[] = [];
	private lastArgs = "";

	start(cmd: string, args: Record<string, unknown>): CommandRecord {
		const at = new Date().toISOString();
		const argsJson = JSON.stringify(args);
		const last = this.entries.at(-1);
		if (last && last.cmd === cmd && argsJson === this.lastArgs) {
			last.repeated = (last.repeated ?? 1) + 1;
			last.at = at;
			for (const key of ["ok", "ms", "result", "error"] as const) delete last[key];
			return last;
		}
		this.lastArgs = argsJson;
		const record: CommandRecord = { at, cmd };
		if (Object.keys(args).length > 0) record.args = args;
		this.entries.push(record);
		if (this.entries.length > COMMANDS_KEPT) this.entries.shift();
		return record;
	}

	finish(record: CommandRecord, ok: boolean, value: unknown, ms: number) {
		record.ok = ok;
		record.ms = Math.round(ms);
		if (ok) record.result = value;
		else record.error = value instanceof Error ? value.message : String(value);
	}

	/** The kept commands, oldest first, with long values cut (unfinished ones have no `ok`). */
	snapshot(): CommandRecord[] {
		return this.entries.map((entry) => ({
			...entry,
			...(entry.args === undefined ? {} : { args: cut(entry.args) }),
			...(entry.result === undefined ? {} : { result: cut(entry.result) }),
		}));
	}
}

function cut(value: unknown): unknown {
	const json = JSON.stringify(value);
	if (json === undefined || json.length <= VALUE_CHARS) return value;
	return `${json.slice(0, VALUE_CHARS)}… (${json.length} characters, cut)`;
}

/** What the artifacts need from a running app (the driver's `Sol`). */
export interface ArtifactSource {
	readonly configRoot: string;
	readonly pid: number;
	readonly commands: CommandLog;
	send(cmd: string, args?: Record<string, unknown>, timeout?: number): Promise<unknown>;
}

const running = new Set<ArtifactSource>();

/** Called by the driver when an app starts, and when it quits. */
export function track(app: ArtifactSource) {
	running.add(app);
}

export function untrack(app: ArtifactSource) {
	running.delete(app);
}

/** The test being run and the file being run, set by `preload.ts`; hooks name their artifacts by them. */
export type TestInfo = {
	file: string;
	/** Its describes' names and its own, joined with " > ". */
	name: string;
	finished?: boolean;
	/** What the test body threw, kept for gathering after the test (outside its time limit). */
	error?: unknown;
	why?: string;
	collected?: boolean;
};
let lastTest: TestInfo | undefined;
let fileInRun: string | undefined;

export function testStarted(test: TestInfo) {
	lastTest = test;
}

/** Bun loads a file's tests, then runs them, then the next file: the last file seen is the one running. */
export function testFileLoaded(file: string) {
	fileInRun = file;
}

function currentFile(): string {
	return fileInRun ?? callerTestFile();
}

/** This run's folder: $SOL_E2E_ARTIFACTS (the run wrapper sets it), else a new one under build/. */
let runFolder: string | undefined;
export function artifactsRun(): string {
	if (!runFolder) {
		const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
		runFolder = resolve(process.env.SOL_E2E_ARTIFACTS || join(REPO, "build/e2e-artifacts", `${stamp}-${process.pid}`));
	}
	return runFolder;
}

/** A file or test name as one folder name. */
export function slug(name: string): string {
	const clean = name
		.replace(/[^A-Za-z0-9._@-]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 100);
	return clean || "unnamed";
}

/** The folder for one failure: `<run>/<file>/<name>`, numbered when a test fails again (reruns). */
function failureFolder(file: string, name: string): string {
	const base = join(artifactsRun(), slug(relative(join(REPO, "e2e"), file) || file), slug(name));
	let folder = base;
	for (let n = 2; existsSync(folder); n++) folder = `${base}-${n}`;
	mkdirSync(folder, { recursive: true });
	return folder;
}

/** The test file that called us, from the stack (`*.test.ts`, or a `*.fixture.ts` the tools run). */
export function callerTestFile(): string {
	const stack = new Error().stack ?? "";
	return stack.match(/(\/[^\s():]+\.(?:test|spec|fixture)\.[cm]?[jt]sx?)/)?.[1] ?? "unknown-file";
}

/** A folder as printed: relative to the working directory when inside it. */
function shown(folder: string): string {
	const path = relative(process.cwd(), folder);
	return path && !path.startsWith("..") ? path : folder;
}

function describeError(error: unknown): string {
	if (error instanceof Error) return error.stack ?? `${error.name}: ${error.message}`;
	return String(error);
}

function safely(run: () => void) {
	try {
		run();
	} catch {
		// an artifact that can't be written must not hide the test's own failure
	}
}

/** Rejects after `ms`, so one stuck command can't hold the others up. */
function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const limit = new Promise<never>((_, fail) => {
		timer = setTimeout(() => fail(new Error(`no ${what} within ${ms} ms`)), ms);
	});
	return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** Everything one app can give: what it shows now (if it still answers), its logs and commands. */
async function gather(app: ArtifactSource, folder: string): Promise<string[]> {
	const missing: string[] = [];
	// Before our own commands join the log.
	const commands = app.commands.snapshot();
	safely(() => writeFileSync(join(folder, "commands.json"), `${JSON.stringify(commands, null, 2)}\n`));

	const json = (name: string, cmd: string, args: Record<string, unknown> = {}) =>
		within(app.send(cmd, args, CAPTURE_MS), CAPTURE_MS + 200, cmd).then((value) =>
			writeFileSync(join(folder, name), `${JSON.stringify(value, null, 2)}\n`),
		);
	const steps: [string, Promise<unknown>][] = [
		["tree", json("tree.json", "tree")],
		["effects", json("effects.json", "effects", { since: 0 })],
		["clipboard", json("clipboard.json", "clipboard")],
		// Read without clearing: the driver's own check after the test still sees them.
		["errors", json("errors.json", "errors", { clear: false })],
		["window", json("window.json", "window")],
		["debug dump", json("debug-state.json", "state")],
		[
			"screenshot",
			within(app.send("screenshot", {}, SCREENSHOT_MS), SCREENSHOT_MS + 200, "screenshot").then((shot) =>
				writeFileSync(join(folder, "screenshot.png"), Buffer.from((shot as { png: string }).png, "base64")),
			),
		],
	];
	const results = await Promise.allSettled(steps.map(([, step]) => step));
	results.forEach((result, i) => {
		if (result.status === "rejected") missing.push(`${steps[i][0]}: ${describeError(result.reason).split("\n")[0]}`);
	});

	// The logs last, so they include whatever the app logged meanwhile.
	for (const log of ["app.log", "app.err.log"]) {
		const from = join(app.configRoot, log);
		if (existsSync(from)) safely(() => copyFileSync(from, join(folder, log)));
		else missing.push(`${log}: not in ${app.configRoot}`);
	}
	return missing;
}

/**
 * Gathers the artifacts of every running app for a failed test, prints where they are and returns
 * the folder (undefined when no app runs). Never throws.
 */
export async function collectFailure(test: TestInfo, error: unknown, why = "failed"): Promise<string | undefined> {
	if (test.collected || running.size === 0) return undefined;
	test.collected = true;
	try {
		// For e2e/artifacts.test.ts only: makes gathering for one test slow on purpose, to prove that
		// slow gathering can't turn that test's failure into a timeout.
		if (process.env.SOL_E2E_SLOW_GATHER === test.name) await new Promise((done) => setTimeout(done, SLOW_GATHER_MS));
		const folder = failureFolder(test.file, test.name);
		const apps = [...running];
		const summary: Record<string, unknown> = {
			test: test.name,
			file: relative(REPO, test.file),
			why,
			at: new Date().toISOString(),
			apps: [] as unknown[],
		};
		safely(() => writeFileSync(join(folder, "error.txt"), `${describeError(error)}\n`));
		await Promise.all(
			apps.map(async (app, i) => {
				const appFolder = apps.length > 1 ? join(folder, `app-${i + 1}`) : folder;
				mkdirSync(appFolder, { recursive: true });
				const missing = await gather(app, appFolder);
				(summary.apps as unknown[]).push({
					folder: relative(folder, appFolder) || ".",
					pid: app.pid,
					configRoot: app.configRoot,
					missing,
				});
			}),
		);
		safely(() => writeFileSync(join(folder, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`));
		console.error(`e2e artifacts (${why}): ${shown(folder)}`);
		return folder;
	} catch (gatherError) {
		console.error(`e2e artifacts: could not gather (${describeError(gatherError).split("\n")[0]})`);
		return undefined;
	}
}

/**
 * Gathers the artifacts of the test that just ran if its body failed or never finished (bun
 * stopped it at its time limit). Called from `afterEach` hooks, whose time doesn't count
 * against the test's own limit: gathering inside the test could push a failure near the limit
 * past it, and bun would then report a timeout instead of the test's error. Never throws.
 */
export async function gatherAfterTest(): Promise<void> {
	const test = lastTest;
	if (!test || test.collected) return;
	if (test.error !== undefined) await collectFailure(test, test.error, test.why ?? "failed");
	else if (test.finished === false) {
		await collectFailure(test, new Error("the test did not finish in time (bun's time limit)"), "timed out");
	}
}

/** For a failing hook (`reset` before a test, the error check after one) of `setupSol`. */
export async function collectHookFailure(hook: "reset" | "after-test", error: unknown): Promise<string | undefined> {
	const file = currentFile();
	if (hook === "after-test" && lastTest?.file === file) {
		await gatherAfterTest(); // the test's own failure first, if it had one
		return collectFailure(lastTest, error, "failed after the test");
	}
	return collectFailure({ file, name: `${hook} failed` }, error, `${hook} failed`);
}

/**
 * For an app that failed to start: copies its logs and commands (it is gone by now), and returns
 * the folder for the launch error's message. Never throws.
 */
export function saveLaunchFailure(app: ArtifactSource, error: unknown): string | undefined {
	try {
		const folder = failureFolder(currentFile(), "launch failed");
		safely(() => writeFileSync(join(folder, "error.txt"), `${describeError(error)}\n`));
		safely(() =>
			writeFileSync(join(folder, "commands.json"), `${JSON.stringify(app.commands.snapshot(), null, 2)}\n`),
		);
		for (const log of ["app.log", "app.err.log"]) {
			const from = join(app.configRoot, log);
			if (existsSync(from) && statSync(from).isFile()) safely(() => copyFileSync(from, join(folder, log)));
		}
		return shown(folder);
	} catch {
		return undefined;
	}
}
