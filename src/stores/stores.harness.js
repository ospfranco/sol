// The stores in a unit test: the real ones, on a fake native side whose files are in memory.
// Import this before any store; `startSol()` then starts them as Sol's launch does.

import { mock } from "bun:test";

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
	setLaunchAtLogin: record("setLaunchAtLogin"),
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
		createFolderWatcher: () => ({}),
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
mock.module("@sentry/react-native", () => ({
	captureException: (error) => {
		throw error;
	},
}));
mock.module("react-native-restart-newarch", () => ({ default: {} }));

let running;

/** Lets what the stores started finish: the app scan, promises. */
export const settle = () => new Promise((done) => setTimeout(done, 0));

/** Launches Sol on the files as they are; one that ran before quits first, without a trace. */
export async function startSol() {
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
	};
	running = root;
	await settle();
	return root;
}
