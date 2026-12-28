// Fork: the JS side of the e2e test bridge (e2e/PROTOCOL.md). Loaded only in the E2E build
// (install.ts). The native bridge (macos/sol-macOS/Testing/) sends `e2eRequest` events
// through the app's emitter; this answers with SolNative.e2eRespond(id, json). It also
// installs the seams that only exist in JS: the pinned OS version, the clock for luxon,
// DevSettings.reload and the appearance restart recorded instead of reloading, and
// uncaught exceptions reported as test errors. Feature code never imports this.

import { freezeClock, now } from "lib/clock";
import type { Widget } from "lib/item";
import { Settings as LuxonSettings } from "luxon";
import { runInAction, toJS } from "mobx";
import {
	DevSettings,
	NativeEventEmitter,
	NativeModules,
	Platform,
} from "react-native";
import RNRestart from "react-native-restart-newarch";
import type { IRootStore } from "store";
import { coverage } from "./coverage";

const native = NativeModules.SolNative;

type Args = Record<string, unknown>;
type Request = { id: number; cmd: string; args?: Args };

function record(kind: string, payload: Args = {}) {
	native.e2eRecord(JSON.stringify({ ...payload, kind }));
}

function testError(message: string, details: Args = {}) {
	native.e2eRecord(JSON.stringify({ ...details, error: message }));
}

// The app's modules are required lazily: this file loads before them (install.ts).
function root(): IRootStore {
	return require("store").root;
}

function nextFrame() {
	return new Promise<void>((resolve) => {
		requestAnimationFrame(() => resolve());
	});
}

/** MobX reactions run synchronously; after two frames React has rendered and committed. */
async function settle() {
	await Promise.resolve();
	await nextFrame();
	await nextFrame();
}

/** Freezes the clock at the fixture's time; an invalid one is a test error (real clock). */
function freezeFixtureClock(value: unknown, where: string) {
	const ms = typeof value === "string" ? Date.parse(value) : null;
	if (Number.isNaN(ms)) {
		testError(`invalid time in ${where}: ${value}`);
		freezeClock(null);
		return;
	}
	freezeClock(ms);
}

/** HTTP requests the app has sent and not yet seen answered (`idle` waits for them). */
let pendingRequests = 0;

function countRequests() {
	const proto = XMLHttpRequest.prototype;
	const send = proto.send;
	proto.send = function (this: XMLHttpRequest, ...args: [unknown]) {
		pendingRequests++;
		this.addEventListener("loadend", () => {
			pendingRequests--;
		});
		try {
			return send.apply(this, args as never);
		} catch (error) {
			pendingRequests--; // no loadend follows a send that threw
			throw error;
		}
	};
}

const handlers: Record<string, (args: Args) => Promise<unknown>> = {
	coverage,

	/** Answers at once: JS has run everything queued before this request. */
	async caughtUp() {
		return {};
	},

	/** The busy-logic knob (SOL_E2E_BUSY_LOGIC_AFTER_INPUT_MS): holds the JS thread for `ms`. */
	async busy({ ms }) {
		const end = Date.now() + (typeof ms === "number" ? ms : 0);
		while (Date.now() < end) {
			// Busy on purpose: nothing else runs on the JS thread meanwhile.
		}
		return {};
	},

	async settled() {
		await settle();
		return {};
	},

	/** Settles until no request is pending, for at most `ms` (a little under native's limit). */
	async idle({ ms }) {
		const deadline = Date.now() + (typeof ms === "number" ? ms : 1000);
		await settle();
		while (pendingRequests > 0 && Date.now() < deadline) await settle();
		return { pending: pendingRequests };
	},

	/** Forgets in-memory state, before native replaces the config root's files. */
	async resetBegin() {
		const { ui, keystroke, emoji, bookmarks, shortcuts } = root();
		runInAction(() => {
			ui.closeConfirm();
			shortcuts.closeKeyboardRecorder();
			shortcuts.clearShortcutSearch();
			ui.closeQuickLinkForm();
			ui.setQuery("");
			ui.focusWidget("SEARCH" as Widget);
			ui.frequencies = {};
			ui.selectionTimestamps = {};
			ui.openingTimestamps = {};
			ui.history = [];
			ui.historyPointer = 0;
			ui.apps = [];
			bookmarks.forget();
			ui.translationResults = [];
			ui.launchAtLoginStatus = null;
			keystroke.commandPressed = false;
			keystroke.controlPressed = false;
			emoji.frequentlyUsedEmojis = {};
		});
		await settle();
		return {};
	},

	/** Loads the fixture native has written, as the app does at launch. */
	async resetLoad({ clock }) {
		freezeFixtureClock(clock, "e2e/clock.json at reset");
		const { ui, emoji, scripts, bookmarks } = root();
		const { solNative } = require("lib/SolNative");
		await ui.hydrate();
		await emoji.hydrate();
		scripts.loadScripts();
		ui.updateApps(await solNative.getApplications());
		await ui.readPermissions(); // e2e/permissions.json
		await bookmarks.getBookmarks();
		ui.setQuery("");
		await settle();
		return {};
	},

	/** `set`: ISO 8601 time to freeze at, or null for the real clock; `advance`: ms. */
	async clock({ set, advance }) {
		if (set !== undefined) {
			const ms = set === null ? null : Date.parse(String(set));
			if (Number.isNaN(ms))
				throw new Error(`clock: not an ISO 8601 time: ${set}`);
			freezeClock(ms);
		}
		if (typeof advance === "number") {
			freezeClock(now() + advance);
		}
		return { now: new Date(now()).toISOString() };
	},

	/** For debugging failures only: tests must not assert on it (scripts/check.sh). */
	async state() {
		const { ui, bookmarks } = root();
		return {
			query: ui.query,
			focusedWidget: ui.focusedWidget,
			selectedIndex: ui.selectedIndex,
			onboardingStep: ui.onboardingStep,
			temporaryResult: toJS(ui.temporaryResult),
			items: ui.searchItems
				.slice(0, 20)
				.map((item) => ({ id: item.id, name: item.name, type: item.type })),
			apps: ui.apps.length,
			bookmarks: bookmarks.bookmarks.length,
			now: new Date(now()).toISOString(),
		};
	},
};

async function answer({ id, cmd, args }: Request) {
	let reply: Args;
	try {
		const handler = handlers[cmd];
		if (!handler) throw new Error(`unknown JS command ${cmd}`);
		reply = { ok: true, result: (await handler(args ?? {})) ?? {} };
	} catch (error) {
		reply = { ok: false, error: String((error as Error)?.message ?? error) };
	}
	native.e2eRespond(id, JSON.stringify(reply));
}

/** Emoji support follows the OS version; the E2E build reports a pinned one. */
function pinOSVersion() {
	const platform = Platform as unknown as {
		__constants: unknown;
		constants: Args;
	};
	platform.__constants = {
		...platform.constants,
		osVersion: native.getConstants().e2eOSVersion,
	};
}

/** A reload would restart the JS under the test; record it instead. */
function recordReloads() {
	DevSettings.reload = (reason?: string) => record("reload", { reason });
	RNRestart.restart = () => record("restart");
	RNRestart.Restart = () => record("restart");
}

function reportUncaughtExceptions() {
	const previous = ErrorUtils.getGlobalHandler();
	ErrorUtils.setGlobalHandler((error: any, isFatal?: boolean) => {
		testError(`uncaught JS exception: ${error?.message ?? error}`, {
			stack: String(error?.stack ?? ""),
			fatal: !!isFatal,
		});
		previous(error, isFatal);
	});
}

export function install() {
	pinOSVersion();
	// The fixture's time from launch on, as after a reset.
	const clock = native.getConstants().e2eClock;
	freezeFixtureClock(clock, "e2e/clock.json at launch");
	LuxonSettings.now = now;
	countRequests();
	recordReloads();
	reportUncaughtExceptions();
	new NativeEventEmitter(native).addListener(
		"e2eRequest",
		(request: Request) => {
			void answer(request);
		},
	);
	native.e2eRespond(
		0,
		JSON.stringify({ ok: true, result: { listening: true } }),
	);
}
