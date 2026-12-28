// Commands that ask first, and items' global shortcuts, in the stores. AppleScripts only reach the
// fake native side (stores.harness).

import { beforeEach, describe, expect, test } from "bun:test";
import {
	CONFIG,
	calls,
	callsOf,
	emit,
	failOnErrors,
	files,
	STATE,
	settle,
	startSol,
} from "./stores.harness";

failOnErrors();

const ENTER = 36;
const enter = (repeat = false) =>
	emit("keyDown", { keyCode: ENTER, meta: false, shift: false, repeat });
const scripts = () => callsOf("executeAppleScript").map(([source]) => source);
const lastHotkeys = () => callsOf("updateHotkeys").at(-1)?.[0];

const LINK = {
	id: "wiki",
	name: "Wiki",
	text: "https://wiki.example.com",
	type: "CUSTOM",
};
const SHORTCUTS = {
	shut_down: "command+option+1",
	lock: "command+option+2",
	wiki: "command+option+3",
};

let root;
beforeEach(async () => {
	files.clear();
	files.set(
		CONFIG,
		JSON.stringify({
			hasDismissedGettingStarted: true,
			shortcuts: SHORTCUTS,
			customItems: [LINK],
		}),
	);
	files.set(STATE, JSON.stringify({ onboardingStep: "v1_completed" }));
	root = await startSol();
	emit("onShow");
	await settle();
});

const COMMANDS = [
	["shut_down", "Shut Down", 'tell application "Finder" to shut down'],
	["restart", "Restart", 'tell application "Finder" to restart'],
	["empty_trash", "Empty Trash", 'tell application "Finder" to empty trash'],
];

for (const [id, name, script] of COMMANDS) {
	describe(name, () => {
		const ask = () => {
			root.ui.setQuery(name);
			expect(root.ui.currentItem.id).toBe(id);
			enter();
			expect(root.ui.confirmDialogShown).toBe(true);
			expect(scripts()).toEqual([]);
		};

		test("Enter, then Enter again runs it once", async () => {
			ask();
			enter();
			enter();
			await settle();
			expect(scripts()).toEqual([script]);
		});

		test("hiding Sol closes the question; Enter after that runs nothing", async () => {
			ask();
			emit("onHide");
			expect(root.ui.confirmDialogShown).toBe(false);
			emit("onShow");
			enter();
			await settle();
			expect(scripts()).toEqual([]);
		});

		test("holding Enter asks, and answers nothing", async () => {
			ask();
			enter(true);
			enter(true);
			await settle();
			expect(root.ui.confirmDialogShown).toBe(true);
			expect(scripts()).toEqual([]);
		});

		test("a second click on its row answers nothing", async () => {
			root.ui.setQuery(name);
			root.keystroke.simulateEnter();
			root.keystroke.simulateEnter();
			await settle();
			expect(root.ui.confirmDialogShown).toBe(true);
			expect(scripts()).toEqual([]);
		});

		test("its global shortcut shows Sol with the question", async () => {
			emit("onHide");
			emit("hotkey", { id });
			await settle();
			expect(callsOf("showWindow")).toHaveLength(1);
			expect(root.ui.confirmDialogShown).toBe(true);
			expect(scripts()).toEqual([]);
		});
	});
}

describe("global shortcuts of items", () => {
	test("one that needs no answer keeps Sol hidden", async () => {
		emit("onHide");
		emit("hotkey", { id: "lock" });
		await settle();
		expect(scripts()).toHaveLength(1);
		expect(callsOf("showWindow")).toEqual([]);
	});

	test("disabling an item stops its shortcut at once", () => {
		const { lock, ...others } = SHORTCUTS;
		root.ui.disableItem("lock");
		expect(lastHotkeys()).toEqual(others);
	});

	test("a disabled item's shortcut does nothing, also one from the file", async () => {
		const { lock, ...others } = SHORTCUTS;
		files.set(
			CONFIG,
			JSON.stringify({ shortcuts: SHORTCUTS, disabledItemIds: ["lock"] }),
		);
		root = await startSol();
		expect(lastHotkeys()).toEqual(others);
		emit("hotkey", { id: "lock" });
		await settle();
		expect(scripts()).toEqual([]);

		root.ui.enableItem("lock");
		expect(lastHotkeys()).toEqual(SHORTCUTS);
	});

	test("deleting a quick link stops its shortcut and frees it for another item", () => {
		const { wiki, ...others } = SHORTCUTS;
		root.ui.deleteCustomItem("wiki");
		expect(lastHotkeys()).toEqual(others);
		root.shortcuts.setShortcut("sleep", wiki);
		expect(lastHotkeys()).toEqual({ ...others, sleep: wiki });
		expect(callsOf("showToast")).toEqual([]);
	});
});

describe("running an item", () => {
	const effects = () =>
		calls.filter(([name]) =>
			/hideWindow|open|execute|showWindow|showToast/i.test(name),
		);
	const SCRIPT = {
		...LINK,
		id: "hello",
		name: "Hello",
		text: 'say "hello"',
		isApplescript: true,
	};
	const items = [
		[
			"a quick link",
			LINK,
			[
				["canOpenURL", LINK.text],
				["openURL", LINK.text],
			],
		],
		["an AppleScript link", SCRIPT, [["executeAppleScript", SCRIPT.text]]],
		[
			"a link that can't open",
			{ ...LINK, text: "bad:x" },
			[
				["canOpenURL", "bad:x"],
				["showToast", "Could not open URL: bad:x", "error", 4],
			],
		],
		["a link without text", { ...LINK, text: "" }, []],
		// Only by hand: Enter always took the url alone, the shortcut took both.
		[
			"a link with a url",
			{ ...LINK, url: "/tmp/file" },
			[["openFile", "/tmp/file"]],
		],
	];
	for (const [what, item, expected] of items) {
		test(`${what}: the same by Enter, which hides Sol first, and by its shortcut`, async () => {
			root.ui.customItems = [item];
			root.ui.setQuery(item.name);
			expect(root.ui.currentItem.id).toBe(item.id);
			calls.length = 0;
			enter();
			await settle();
			expect(effects()).toEqual([["hideWindow", false, false], ...expected]);

			calls.length = 0;
			emit("hotkey", { id: item.id });
			await settle();
			expect(effects()).toEqual(expected);
			expect(root.ui.frequencies[item.id]).toBe(2);
		});
	}

	test("⌘ asks an item for its other action only in the search", async () => {
		const done = [];
		root.scripts.scripts = [
			{
				id: "two",
				name: "Two ways",
				type: "USER_SCRIPT",
				callback: () => done.push("plain"),
				metaCallback: () => done.push("meta"),
			},
		];
		root.ui.setQuery("Two ways");
		emit("keyDown", { keyCode: 55, meta: true, shift: false });
		enter();
		emit("hotkey", { id: "two" });
		emit("keyUp", { keyCode: 55 });
		root.ui.setQuery("Two ways");
		enter();
		await settle();
		expect(done).toEqual(["meta", "plain", "plain"]);
	});
});
