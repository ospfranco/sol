// The stores in a unit test: the real ones, on a fake native side whose files are in memory.
// Import this before any store and call `failOnErrors()`; `startSol()` then starts them as Sol's
// launch does.

import { afterEach, beforeEach, expect, mock, spyOn } from "bun:test";

export const CONFIG = "/config/config.json";
export const STATE = "/config/state.json";

/** The files on disk, by path. `null`: there, but it can't be read. */
export const files = new Map();
/** The files that can't be written. */
export const locked = new Set();
/** The paths written, in order. */
export const writes = [];
/** The calls to native code that change something outside Sol, as `[method, ...arguments]`. */
export const calls = [];
/** What the app scan finds. */
export const applications = [];

/** Sol as a login item: the status macOS gives, and its `answer` to a switch if that isn't a yes. */
export const loginItem = { status: "notRegistered", answer: null };

let errors = null;
/** What was logged with console.error since the last call: a test that expects some takes it. */
export const takeErrors = () => errors.splice(0);

/**
 * Fails a test that logs an error it doesn't take: the stores catch what goes wrong and log it, so
 * a test could pass all the same. Every file that starts Sol calls this first; the hooks can't be
 * registered here, since the files share this module.
 */
export function failOnErrors() {
	let spy;
	beforeEach(() => {
		errors = [];
		spy = spyOn(console, "error").mockImplementation((...args) => {
			errors.push(args.map(String).join(" "));
		});
	});
	afterEach(() => {
		const unexpected = takeErrors();
		errors = null;
		spy.mockRestore();
		expect(unexpected).toEqual([]);
	});
}

const listeners = new Map();

/** Sends an event to the stores, as the native side does. */
export function emit(name, event = {}) {
	for (const listener of listeners.get(name) ?? []) listener(event);
}

/** The arguments of every call of `method` so far. */
export const callsOf = (method) =>
	calls.filter(([name]) => name === method).map(([, ...args]) => args);

const record =
	(method, result) =>
	(...args) => {
		calls.push([method, ...args]);
		return result;
	};

const nativeModule = {
	install: () => true,
	getConstants: () => ({ configRoot: "/config", homeDirectory: "/home" }),
	executeAppleScript: record("executeAppleScript", Promise.resolve()),
	openFile: record("openFile"),
	showToast: record("showToast"),
	setGlobalShortcut: record("setGlobalShortcut"),
	setLaunchAtLogin: async (enabled) => {
		calls.push(["setLaunchAtLogin", enabled]);
		const { status, error = null } = loginItem.answer ?? {
			status: enabled ? "enabled" : "notRegistered",
		};
		loginItem.status = status;
		return { status, error };
	},
	getLaunchAtLoginStatus: async () => loginItem.status,
	setShowWindowOn: record("setShowWindowOn"),
	updateHotkeys: record("updateHotkeys"),
	getAccessibilityStatus: async () => true,
	hasFullDiskAccess: async () => false,
	getSafariBookmarks: async () => [],
};

Object.assign(globalThis, {
	__DEV__: false,
	__SolProxy: {
		exists: (path) => files.has(path) || path === "/config",
		readFile: (path) => files.get(path) ?? null,
		writeFile: (path, contents) => {
			if (locked.has(path)) return false;
			files.set(path, contents);
			writes.push(path);
			calls.push(["writeFile", path]);
			return true;
		},
		keepCopy: (path, time) => {
			const text = files.get(path);
			if (text == null) return null;
			const base = path.replace(".json", ".backup-");
			let copy = [...files.keys()].find(
				(other) => other.startsWith(base) && files.get(other) === text,
			);
			for (let i = 1; !copy; i++) {
				const name = `${base}${time}${i > 1 ? `-${i}` : ""}.json`;
				if (!files.has(name)) copy = name;
			}
			files.set(copy, text);
			return copy.replace("/config/", "");
		},
		ls: (path) =>
			[...files.keys()]
				.filter((file) => file.startsWith(`${path}/`))
				.map((file) => file.slice(path.length + 1)),
		mkdir: () => true,
		userName: () => "user",
		getApplications: async () => applications,
		typedSinceHide: () => false,
		hideWindow: record("hideWindow"),
		showWindow: record("showWindow"),
	},
});

mock.module("react-native", () => ({
	NativeModules: { SolNative: nativeModule },
	NativeEventEmitter: class {
		addListener(name, listener) {
			if (!listeners.has(name)) listeners.set(name, new Set());
			listeners.get(name)?.add(listener);
			return { remove: () => listeners.get(name)?.delete(listener) };
		}
	},
	Appearance: {
		getColorScheme: () => "light",
		addChangeListener: () => ({ remove: () => {} }),
	},
	Clipboard: { setString: record("setClipboard"), getString: async () => "" },
	Linking: { openURL: async () => {}, canOpenURL: async () => true },
	Platform: { Version: "26.0" },
	Image: "Image",
	Text: "Text",
	View: "View",
	requireNativeComponent: (name) => name,
}));
mock.module("nativewind", () => ({ cssInterop: () => {} }));
mock.module("react-native-restart-newarch", () => ({ default: {} }));

let running;

/** Lets what the stores started finish: the app scan, promises. */
export const settle = () => new Promise((done) => setTimeout(done, 0));

/** Launches Sol on the files as they are; one that ran before quits first, without a trace. */
export async function startSol() {
	if (!errors) throw new Error("Call failOnErrors() first in the test file");
	running?.cleanUp();
	calls.length = 0;
	writes.length = 0;
	const { createUIStore } = await import("./ui.store");
	const { createKeystrokeStore } = await import("./keystroke.store");
	const { createScriptsStore } = await import("./scripts.store");
	const { createEmojiStore } = await import("./emoji.store");
	const root = {};
	root.ui = createUIStore(root);
	root.keystroke = createKeystrokeStore(root);
	root.scripts = createScriptsStore(root);
	root.emoji = createEmojiStore(root);
	root.cleanUp = () => {
		root.ui.cleanUp();
		root.keystroke.cleanUp();
		root.scripts.cleanUp();
	};
	running = root;
	await settle();
	return root;
}
