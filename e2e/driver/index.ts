// The e2e driver: launches the E2E build of Sol and talks to its test bridge over the
// protocol in e2e/PROTOCOL.md. Tests import only this module, never src/, so the same
// tests can verify any implementation of the protocol (a native rewrite included).

import { afterAll, afterEach, beforeAll, beforeEach } from "bun:test";
import { type Subprocess, spawn } from "bun";
import {
	appendFileSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { inflateSync } from "node:zlib";
import { CommandLog, collectHookFailure, gatherAfterTest, saveLaunchFailure, track, untrack } from "./artifacts";
import { callerTestFile, collectCoverage } from "./coverage";
import { rootPrefix } from "./sweep";

const REPO = resolve(import.meta.dir, "../..");
const DEFAULT_APP = join(REPO, "build/Build/Products/E2E/sol-e2e.app/Contents/MacOS/sol-e2e");
const FIXTURES = resolve(import.meta.dir, "../fixtures");
const PROTOCOL = 9;
/** A file to append each command's round trip to (`{"cmd", "ms"}` per line), for timing tables. */
const TIMINGS = process.env.SOL_E2E_TIMINGS;
/** Default time a wait polls before it fails. */
export const WAIT_MS = 2000;

export type TreeNode = { id?: string; text?: string; class: string; hidden: boolean; parent: number };
export type Effect = { kind: string; seq: number; [key: string]: unknown };
export type TestError = { kind: string; message: string; [key: string]: unknown };
export type WindowState = {
	visible: boolean;
	key: boolean;
	alpha: number;
	appActive: boolean;
	inputFocused: boolean;
	firstResponder: string | null;
};

/** An app in the fixture's app list (`e2e/apps.json`). */
export type FixtureApp = { name: string; path: string; localizedName?: string; isRunning?: boolean };

/** A recorded HTTP response (`e2e/network.json`); `url` or `urlRegex` is required. */
export type Recording = {
	method?: string;
	url?: string;
	urlRegex?: string;
	bodyRegex?: string;
	status?: number;
	headers?: Record<string, string>;
	body?: string;
	bodyBase64?: string;
};

/**
 * What the app starts from (e2e/PROTOCOL.md → Fixtures). Everything is optional: `base` is a
 * directory under e2e/fixtures/ (default `default`), the rest is written over it.
 */
export type Fixture = {
	base?: string;
	/** Merged over the base's config.json. */
	config?: Record<string, unknown>;
	/** state.json (Sol's runtime state), replacing the base's. */
	state?: Record<string, unknown>;
	apps?: FixtureApp[];
	network?: Recording[];
	/** ISO 8601 time the clock is frozen at; null for the real clock. */
	clock?: string | null;
	/** Files in scripts/, by name. */
	scripts?: Record<string, string>;
	/** Any other file under the config root, by relative path. */
	files?: Record<string, string>;
};

/** A value an expectation accepts: equal, or a string matching a RegExp. */
export type Match = unknown;
export type EffectMatch = { kind: string | RegExp; [key: string]: Match };

export type LaunchOptions = {
	/** Path to the sol-e2e binary; defaults to the E2E build in build/, or $SOL_E2E_APP. */
	app?: string;
	/** Milliseconds to wait for the bridge to come up. */
	startTimeout?: number;
	/**
	 * Ready once this text shows, instead of once the search field has the focus: for a first
	 * launch (the `first-launch` fixture), which starts without one.
	 */
	readyText?: string;
	/** What the app starts from (default: the `default` fixture). */
	fixture?: Fixture;
	/** More environment for the app: the E2E build's experiment knobs (`SOL_E2E_…`). */
	env?: Record<string, string>;
};

/** The reply to input; `logicWaits` only with `SOL_E2E_INPUT_AT_ONCE` (PROTOCOL.md § Launching). */
export type Delivered = { logicWaits?: number };

class BridgeError extends Error {}

/**
 * Samples the frontmost app's process id until `stop()`, which returns every pid seen. Lets a
 * test prove no instance ever took the user's focus, whatever the user does meanwhile.
 */
export function watchFrontmost(interval = 50) {
	const seen = new Set<number>();
	let running = true;
	const sample = async () => {
		const asn = (await new Response(Bun.spawn(["lsappinfo", "front"]).stdout).text()).trim();
		const info = await new Response(Bun.spawn(["lsappinfo", "info", "-only", "pid", asn]).stdout).text();
		const pid = Number(info.match(/\bpid\s*=\s*(\d+)/)?.[1]);
		if (pid) seen.add(pid);
	};
	const loop = (async () => {
		while (running) {
			await sample();
			await Bun.sleep(interval);
		}
	})();
	return {
		async stop(): Promise<Set<number>> {
			running = false;
			await loop;
			if (seen.size === 0) throw new Error("could not read the frontmost app");
			return seen;
		},
	};
}

/** Polls `probe` until it returns a value that isn't undefined, or throws after `timeout` ms. */
export async function waitFor<T>(
	probe: () => Promise<T | undefined> | T | undefined,
	what: string | (() => string | Promise<string>),
	timeout = WAIT_MS,
	interval = 10,
): Promise<T> {
	const deadline = Date.now() + timeout;
	for (;;) {
		const value = await probe();
		if (value !== undefined) return value;
		if (Date.now() > deadline) {
			const description = typeof what === "string" ? what : await what();
			throw new Error(`timed out after ${timeout} ms waiting for ${description}`);
		}
		await Bun.sleep(interval);
	}
}

/** `expected` matches `actual`: RegExp against a string, objects by their listed keys. */
export function matches(actual: unknown, expected: Match): boolean {
	if (expected instanceof RegExp) return typeof actual === "string" && expected.test(actual);
	if (expected !== null && typeof expected === "object" && !Array.isArray(expected)) {
		if (actual === null || typeof actual !== "object") return false;
		return Object.entries(expected).every(([key, value]) => matches((actual as Record<string, unknown>)[key], value));
	}
	return isDeepStrictEqual(actual, expected);
}

/** Pairs each expected effect with a different recorded one, in any order; null if one is missing. */
function matchEffects(effects: Effect[], expected: EffectMatch[]): Effect[] | null {
	const used = new Set<number>();
	const paired: Effect[] = [];
	for (const want of expected) {
		const index = effects.findIndex((effect, i) => !used.has(i) && matches(effect, want));
		if (index < 0) return null;
		used.add(index);
		paired.push(effects[index]);
	}
	return paired;
}

const KEY_CODES: Record<string, number> = {
	enter: 36, return: 36, tab: 48, space: 49, backspace: 51, delete: 51, escape: 53, esc: 53,
	left: 123, right: 124, down: 125, up: 126,
	a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14,
	r: 15, y: 16, t: 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24,
	"9": 25, "7": 26, "-": 27, "8": 28, "0": 29, "]": 30, o: 31, u: 32, "[": 33, i: 34, p: 35,
	l: 37, j: 38, "'": 39, k: 40, ";": 41, "\\": 42, ",": 43, "/": 44, n: 45, m: 46, ".": 47,
	"`": 50,
};
const MODIFIERS: Record<string, string> = {
	cmd: "cmd", command: "cmd", shift: "shift", ctrl: "ctrl", control: "ctrl", alt: "alt", option: "alt", opt: "alt",
};

/** "cmd+shift+a" → key code and modifiers for the `key` command. */
export function parseKey(name: string): { code: number; mods: string[] } {
	const parts = name.toLowerCase().split("+");
	const key = parts.pop() ?? "";
	const code = KEY_CODES[key];
	if (code === undefined) throw new Error(`unknown key ${key} in ${name}`);
	const mods = parts.map((part) => {
		const mod = MODIFIERS[part];
		if (!mod) throw new Error(`unknown modifier ${part} in ${name}`);
		return mod;
	});
	return { code, mods };
}

function guardConfigRoot(root: string) {
	const real = join(homedir(), ".config", "sol");
	const resolved = realpathSync(root);
	const realResolved = existsSync(real) ? realpathSync(real) : real;
	if (resolved === realResolved || resolved.startsWith(`${realResolved}/`)) {
		throw new Error(`refusing to run against the real config root ${realResolved}`);
	}
}

/** The `reset` arguments for a fixture: its base directory and the files written over it. */
export function fixtureFiles(fixture: Fixture = {}): { fixture: string; files: Record<string, string> } {
	const base = join(FIXTURES, fixture.base ?? "default");
	if (!existsSync(base)) throw new Error(`no fixture directory ${base}`);
	const files: Record<string, string> = {};
	const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
	if (fixture.config) {
		const baseConfigPath = join(base, "config.json");
		const baseConfig = existsSync(baseConfigPath) ? JSON.parse(readFileSync(baseConfigPath, "utf8")) : {};
		files["config.json"] = json({ ...baseConfig, ...fixture.config });
	}
	if (fixture.state) files["state.json"] = json(fixture.state);
	if (fixture.apps) files["e2e/apps.json"] = json(fixture.apps);
	if (fixture.network) files["e2e/network.json"] = json(fixture.network);
	if (fixture.clock !== undefined) files["e2e/clock.json"] = json(fixture.clock === null ? {} : { now: fixture.clock });
	for (const [name, content] of Object.entries(fixture.scripts ?? {})) files[`scripts/${name}`] = content;
	Object.assign(files, fixture.files);
	return { fixture: base, files };
}

export class Sol {
	private nextId = 1;
	private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
	private process!: Subprocess;
	private socket!: WebSocket;

	/** Process id of the app, from `hello`. */
	pid = 0;

	/** The test file `setupSol` started this app for: its coverage is recorded (coverage.ts). */
	coverageFile?: string;

	/** The last bridge commands, for the failure artifacts (artifacts.ts). */
	readonly commands = new CommandLog();

	private constructor(
		readonly configRoot: string,
		private readonly app: string,
		private readonly env: Record<string, string> = {},
	) {}

	/** Starts an instance with the default fixture, ready for a test (search field focused). */
	static async launch(options: LaunchOptions = {}): Promise<Sol> {
		const app = options.app ?? process.env.SOL_E2E_APP ?? DEFAULT_APP;
		if (!existsSync(app)) throw new Error(`no E2E build at ${app}: run scripts/e2e-build.sh`);
		// The name holds this process's id, so the sweep knows when the root is abandoned (sweep.ts).
		const root = mkdtempSync(join(tmpdir(), rootPrefix()));
		guardConfigRoot(root);
		const start = fixtureFiles(options.fixture);
		cpSync(start.fixture, root, { recursive: true });
		for (const [path, content] of Object.entries(start.files)) {
			const file = join(root, path);
			mkdirSync(dirname(file), { recursive: true });
			writeFileSync(file, content);
		}
		const sol = new Sol(root, app, options.env);
		await sol.start(options.startTimeout, options.readyText);
		return sol;
	}

	/**
	 * Quits the app and starts it again on the same config root, as a user restarting Sol:
	 * the new process knows only what the old one persisted there. For tests tagged
	 * `@relaunch` (spec 0 § E: reset, don't relaunch, except for persistence).
	 */
	async relaunch(startTimeout?: number): Promise<void> {
		// Per-test coverage, when a run collects it. A test that launched its own app has no `test`
		// record, so its relaunch leaves none either.
		const file = this.coverageFile;
		if (file) await collectCoverage(this, file, "part"); // what the test ran before the quit
		await this.stop();
		await this.start(startTimeout);
		if (file) await collectCoverage(this, file, "launch"); // the new start counts as a launch
	}

	/** Starts the app on this config root and connects (the root already holds a fixture). */
	private async start(startTimeout = 20_000, readyText?: string): Promise<void> {
		const root = this.configRoot;
		const token = crypto.randomUUID();
		rmSync(join(root, "e2e-bridge.json"), { force: true }); // a previous process's port
		const child = spawn({
			cmd: [
				this.app,
				"-SolConfigRoot", root,
				"-SolBridgePort", "0",
				"-SolOSVersion", "26.0",
				"-SolAppearance", "light",
				"-AppleLanguages", "(en)",
				"-AppleLocale", "en_US",
			],
			// The token goes in the environment: other users can read argv, not the environment.
			env: { ...process.env, ...this.env, TZ: "Europe/Amsterdam", SOL_E2E_TOKEN: token },
			// Whatever the app writes by a relative path (the LLVM profile runtime's empty file
			// at launch, say) lands in its config root, not in the caller's directory.
			cwd: root,
			stdout: Bun.file(join(root, "app.log")),
			stderr: Bun.file(join(root, "app.err.log")),
		});
		this.process = child;
		track(this);
		try {
			const info = await waitFor(
				() => {
					if (child.exitCode !== null) throw new Error(`sol-e2e exited with ${child.exitCode}; see ${root}`);
					const file = join(root, "e2e-bridge.json");
					return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
				},
				"the bridge to listen",
				startTimeout,
				20,
			);
			const socket = new WebSocket(`ws://127.0.0.1:${info.port}`);
			await new Promise<void>((ok, fail) => {
				socket.addEventListener("open", () => ok(), { once: true });
				socket.addEventListener("error", () => fail(new Error("could not connect to the bridge")), { once: true });
			});
			this.attach(socket);
			const hello = (await this.send("hello", { token, protocol: PROTOCOL })) as { protocol: number; pid: number };
			if (hello.protocol !== PROTOCOL) throw new Error(`bridge speaks protocol ${hello.protocol}, driver ${PROTOCOL}`);
			this.pid = hello.pid;
			// Ready once the UI has rendered and focused its search field.
			if (readyText) await this.waitForText(readyText, 10_000);
			else await waitFor(async () => ((await this.window()).inputFocused ? true : undefined), "the search field to focus", 10_000);
			await this.expectNoErrors(); // e.g. a request made while starting up
		} catch (error) {
			child.kill();
			untrack(this);
			const saved = saveLaunchFailure(this, error);
			if (saved && error instanceof Error) error.message += `\n(e2e artifacts: ${saved})`;
			throw error;
		}
	}

	private attach(socket: WebSocket) {
		this.socket = socket;
		socket.addEventListener("message", (event) => {
			const reply = JSON.parse(String(event.data));
			const waiter = this.pending.get(reply.id);
			if (!waiter) return;
			this.pending.delete(reply.id);
			if (reply.ok) waiter.resolve(reply.result);
			else waiter.reject(new BridgeError(`${reply.error}`));
		});
		socket.addEventListener("close", () => {
			for (const waiter of this.pending.values()) waiter.reject(new BridgeError("bridge closed"));
			this.pending.clear();
		});
	}

	/** Quits the app (killing it if it doesn't exit within 3 s); the config root stays. */
	private async stop() {
		try {
			await this.send("quit");
		} catch {
			// the bridge closes as the app exits
		}
		const exited = await Promise.race([this.process.exited, Bun.sleep(3000).then(() => null)]);
		if (exited === null) {
			this.process.kill();
			await this.process.exited;
		}
	}

	/** Sends one protocol command; rejects at once if the app is gone, or after `timeout` ms. */
	send(cmd: string, args: Record<string, unknown> = {}, timeout = 5000): Promise<unknown> {
		const record = this.commands.start(cmd, args);
		if (this.socket.readyState !== WebSocket.OPEN) {
			const error = new BridgeError(`bridge not open for ${cmd} (app exit code ${this.process.exitCode}; logs in ${this.configRoot})`);
			this.commands.finish(record, false, error, 0);
			return Promise.reject(error);
		}
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			const sent = performance.now();
			const timer = setTimeout(() => {
				this.pending.delete(id);
				const error = new BridgeError(`no reply to ${cmd} within ${timeout} ms`);
				this.commands.finish(record, false, error, performance.now() - sent);
				reject(error);
			}, timeout);
			this.pending.set(id, {
				resolve: (value) => {
					clearTimeout(timer);
					this.commands.finish(record, true, value, performance.now() - sent);
					if (TIMINGS) appendFileSync(TIMINGS, `${JSON.stringify({ cmd, ms: performance.now() - sent })}\n`);
					resolve(value);
				},
				reject: (error) => {
					clearTimeout(timer);
					this.commands.finish(record, false, error, performance.now() - sent);
					reject(error);
				},
			});
			this.socket.send(JSON.stringify({ id, cmd, ...args }));
		});
	}

	// MARK: Commands

	/**
	 * Back to the ready state with `fixture`, without relaunching. Returns the app's time in
	 * ms. Fails if test errors arrived after the previous test's check (late work of that test).
	 */
	async reset(fixture: Fixture = {}): Promise<number> {
		// Above the app's own worst case (its steps time out first and say which one failed).
		const result = (await this.send("reset", fixtureFiles(fixture), 30_000)) as { ms: number; lateErrors: TestError[] };
		if (result.lateErrors.length > 0) {
			throw new Error(
				`test errors arrived after the previous test ended:\n${result.lateErrors.map((e) => `  ${e.kind}: ${e.message}`).join("\n")}`,
			);
		}
		return result.ms;
	}

	/** Waits until the app has handled what it was sent and rendered the result. */
	async settled(): Promise<number> {
		return ((await this.send("settled")) as { ms: number }).ms;
	}

	/** Shows the panel as the global hotkey would; replies once settled (PROTOCOL.md § Settled). */
	show() {
		// Above the app's worst case (4 s to catch up, then 5 s to settle), so its error,
		// which names the step that failed, arrives first.
		return this.send("show", {}, 12_000) as Promise<Delivered>;
	}

	/** Hides the panel; replies once settled (PROTOCOL.md § Settled). */
	hide() {
		// Same timeout as show.
		return this.send("hide", {}, 12_000) as Promise<Delivered>;
	}

	/** Types text key by key through the app's key handling; `via: "insert"` uses insertText. */
	type(text: string, via: "keys" | "insert" = "keys") {
		return this.send("type", { text, via }) as Promise<Delivered>;
	}

	/** Presses the global shortcut of the item with this id; fails if Sol has none registered for it. */
	hotkey(item: string) {
		return this.send("hotkey", { item });
	}

	/** Presses a key by name: "enter", "escape", "down", "cmd+a", "cmd+shift+z", "ctrl+n", "cmd+1". */
	press(name: string) {
		return this.send("key", parseKey(name));
	}

	/** What a key that is held down sends after its press: one more press, marked as a repeat. */
	repeat(name: string) {
		return this.send("key", { ...parseKey(name), repeat: true });
	}

	/**
	 * Clicks the center of the first visible element with this identifier or, given
	 * `{ text }`, this exact text (a button's label, say).
	 */
	click(target: string | { text: string }) {
		return this.send("click", typeof target === "string" ? { element: target } : { text: target.text });
	}

	/** Presses a key by macOS virtual key code. */
	key(code: number, mods: string[] = []) {
		return this.send("key", { code, mods });
	}

	async tree(): Promise<TreeNode[]> {
		return (await this.send("tree")) as TreeNode[];
	}

	/** The string on the app's clipboard (its own pasteboard, never the user's). */
	async clipboard(): Promise<string | null> {
		return ((await this.send("clipboard")) as { string: string | null }).string;
	}

	async effects(since = 0): Promise<Effect[]> {
		return (await this.send("effects", { since })) as Effect[];
	}

	/** Test errors since the last reset (unrecorded network requests, JS exceptions). */
	async errors(clear = false): Promise<TestError[]> {
		return (await this.send("errors", { clear })) as TestError[];
	}

	async window(): Promise<WindowState> {
		return (await this.send("window")) as WindowState;
	}

	/** The panel as PNG bytes. */
	async screenshot(): Promise<{ png: Uint8Array; width: number; height: number }> {
		const shot = (await this.send("screenshot")) as { png: string; width: number; height: number };
		return { png: Buffer.from(shot.png, "base64"), width: shot.width, height: shot.height };
	}

	/** Freezes the app's clock at `set` (ISO 8601; null: the real clock) or moves it by `advance` ms. */
	async clock(change: { set?: string | null; advance?: number }): Promise<string> {
		return ((await this.send("clock", change)) as { now: string }).now;
	}

	/** Internal state, for debugging a failure only: tests must not assert on it. */
	debugState(): Promise<unknown> {
		return this.send("state");
	}

	// MARK: Reading the tree

	/** Nodes with this id, visible ones first. */
	async byId(id: string): Promise<{ node: TreeNode; texts: string[] }[]> {
		const tree = await this.tree();
		const found = tree.flatMap((node, index) => (node.id === id ? [{ node, texts: textsWithin(tree, index) }] : []));
		return found.sort((a, b) => Number(a.node.hidden) - Number(b.node.hidden));
	}

	/** Texts inside the visible element with this id, or undefined if there is none. */
	async textsOf(id: string): Promise<string[] | undefined> {
		return (await this.byId(id)).find((found) => !found.node.hidden)?.texts;
	}

	// MARK: Expectations (they poll until true, or fail after `timeout` ms)

	/** Waits until some visible node's text satisfies `match`, and returns that node. */
	waitForText(match: string | RegExp | ((text: string) => boolean), timeout = WAIT_MS): Promise<TreeNode> {
		const test =
			typeof match === "function"
				? match
				: typeof match === "string"
					? (t: string) => t === match
					: (t: string) => match.test(t);
		return waitFor(
			async () => (await this.tree()).find((n) => !n.hidden && n.text !== undefined && test(n.text)),
			`text ${String(match)}`,
			timeout,
		);
	}

	/** Waits until visible element `id` exists and, with `text`, one of its texts matches. */
	async expectElement(id: string, expected: { text?: string | RegExp } = {}, timeout = WAIT_MS): Promise<string[]> {
		return waitFor(
			async () => {
				const texts = await this.textsOf(id);
				if (!texts) return undefined;
				if (expected.text === undefined || texts.some((t) => matches(t, expected.text))) return texts;
				return undefined;
			},
			async () => `${id}${expected.text === undefined ? "" : ` with text ${String(expected.text)}`} (has ${JSON.stringify(await this.textsOf(id))})`,
			timeout,
		);
	}

	/** Waits until result row `index` (0 = top) shows `text` (one of its texts equals or matches it). */
	expectRow(index: number, expected: { text: string | RegExp }, timeout = WAIT_MS): Promise<string[]> {
		return this.expectElement(`search-row-${index}`, expected, timeout);
	}

	/** Waits until visible element `id` is gone. */
	expectGone(id: string, timeout = WAIT_MS): Promise<true> {
		return waitFor(async () => ((await this.textsOf(id)) === undefined ? true : undefined), `${id} to be gone`, timeout);
	}

	/** Waits until every expected effect has a matching recorded one (any order, extra effects allowed). */
	async expectEffects(expected: EffectMatch[], options: { since?: number; timeout?: number } = {}): Promise<Effect[]> {
		let last: Effect[] = [];
		return waitFor(
			async () => {
				last = await this.effects(options.since ?? 0);
				return matchEffects(last, expected) ?? undefined;
			},
			() => `effects ${format(expected)} (recorded: ${JSON.stringify(last)})`,
			options.timeout ?? WAIT_MS,
		);
	}

	/** The last effect's sequence number, to pass as `since` later. */
	async effectsMark(): Promise<number> {
		return (await this.effects()).at(-1)?.seq ?? 0;
	}

	/**
	 * Waits until the app has reported test errors matching `expected` (any order), then clears
	 * them: a test that expects an error handles it, so the check after the test passes.
	 */
	async expectErrors(expected: { kind: string | RegExp; [key: string]: Match }[], timeout = WAIT_MS): Promise<TestError[]> {
		let last: TestError[] = [];
		const found = await waitFor(
			async () => {
				last = await this.errors();
				return matchEffects(last as unknown as Effect[], expected) ?? undefined;
			},
			() => `test errors ${format(expected)} (reported: ${JSON.stringify(last)})`,
			timeout,
		);
		await this.errors(true);
		return found as unknown as TestError[];
	}

	/** Fails if the app reported test errors; `setupSol` calls it after every test. */
	async expectNoErrors(): Promise<void> {
		const errors = await this.errors(true);
		if (errors.length > 0) {
			throw new Error(`the app reported test errors:\n${errors.map((e) => `  ${e.kind}: ${e.message}`).join("\n")}`);
		}
	}

	/** Quits the app and removes its config root. */
	async quit() {
		untrack(this);
		await this.stop();
		rmSync(this.configRoot, { recursive: true, force: true });
	}
}

/** Decodes an 8-bit, non-interlaced RGB or RGBA PNG (what `screenshot` returns) to RGBA pixels. */
export function decodePng(png: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
	const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
	let offset = 8;
	let width = 0;
	let height = 0;
	let channels = 0;
	const idat: Uint8Array[] = [];
	while (offset < png.length) {
		const length = view.getUint32(offset);
		const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
		const data = png.subarray(offset + 8, offset + 8 + length);
		if (type === "IHDR") {
			width = view.getUint32(offset + 8);
			height = view.getUint32(offset + 12);
			const [depth, colorType, , , interlace] = data.subarray(8, 13);
			channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
			if (depth !== 8 || channels === 0 || interlace !== 0) {
				throw new Error(`unsupported PNG (depth ${depth}, color type ${colorType}, interlace ${interlace})`);
			}
		} else if (type === "IDAT") {
			idat.push(data);
		}
		offset += 12 + length;
	}
	const raw = inflateSync(Buffer.concat(idat));
	const stride = width * channels;
	const pixels = new Uint8Array(height * stride);
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)];
		for (let x = 0; x < stride; x++) {
			const value = raw[y * (stride + 1) + 1 + x];
			const left = x >= channels ? pixels[y * stride + x - channels] : 0;
			const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
			const upLeft = x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels] : 0;
			let predicted = 0;
			if (filter === 1) predicted = left;
			else if (filter === 2) predicted = up;
			else if (filter === 3) predicted = (left + up) >> 1;
			else if (filter === 4) {
				const p = left + up - upLeft;
				const [pa, pb, pc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - upLeft)];
				predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
			}
			pixels[y * stride + x] = (value + predicted) & 0xff;
		}
	}
	if (channels === 4) return { width, height, rgba: pixels };
	const rgba = new Uint8Array(width * height * 4);
	for (let i = 0; i < width * height; i++) {
		rgba.set(pixels.subarray(i * 3, i * 3 + 3), i * 4);
		rgba[i * 4 + 3] = 255;
	}
	return { width, height, rgba };
}

function format(expected: EffectMatch[]): string {
	return JSON.stringify(expected, (_key, value) => (value instanceof RegExp ? String(value) : value));
}

function textsWithin(tree: TreeNode[], root: number): string[] {
	const inside = new Set([root]);
	const texts: string[] = [];
	for (let i = root; i < tree.length; i++) {
		if (i !== root && !inside.has(tree[i].parent)) break; // past the subtree (document order)
		inside.add(i);
		const text = tree[i].text;
		// The element's own text counts even when empty (an empty search field reads [""]).
		if (text !== undefined && (text !== "" || i === root) && !tree[i].hidden) texts.push(text);
	}
	return texts;
}

/** How many `setupSol` apps the running test has: one of its `describe` comes on top of the file's. */
let appsInTest = 0;

/**
 * One app instance for the test file (or the `describe` it is called in): launched once, reset to
 * `fixture` before every test, checked for test errors after every test, quit at the end.
 * `launch.env` starts it with more environment (the E2E build's experiment knobs).
 */
export function setupSol(fixture: Fixture | (() => Fixture) = {}, launch: Pick<LaunchOptions, "env"> = {}): () => Sol {
	let sol: Sol | undefined;
	const file = callerTestFile(); // for per-test coverage (coverage.ts), when a run collects it
	beforeAll(async () => {
		sol = await Sol.launch(launch);
		sol.coverageFile = file;
		await collectCoverage(sol, file, "launch");
	}, 30_000);
	// A failing hook leaves failure artifacts too (artifacts.ts), and so does a failing test body
	// (noted by preload.ts, gathered after the test).
	beforeEach(async () => {
		appsInTest++;
		try {
			await sol?.reset(typeof fixture === "function" ? fixture() : fixture);
		} catch (error) {
			await collectHookFailure("reset", error);
			throw error;
		}
	}, 40_000); // well above reset's own limit, so reset's error (naming its step) shows
	afterEach(async () => {
		appsInTest--;
		// A failed test's artifacts first: the error check below clears the test errors.
		await gatherAfterTest();
		try {
			// Per-test coverage, when a run collects it: one `test` record, from the last app.
			if (sol) await collectCoverage(sol, file, appsInTest > 0 ? "part" : "test");
			await sol?.expectNoErrors();
		} catch (error) {
			await collectHookFailure("after-test", error);
			throw error;
		}
	}, 15_000); // gathering takes up to ~2.5 s, outside the test's own limit
	afterAll(async () => {
		await sol?.quit();
	});
	return () => {
		if (!sol) throw new Error("Sol did not launch (see the beforeAll error)");
		return sol;
	};
}
