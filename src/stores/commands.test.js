// Commands that ask first, and items' global shortcuts, in the stores. AppleScripts only reach the
// fake native side (stores.harness).

import { beforeEach, describe, expect, test } from "bun:test";
import {
	CONFIG,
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
		root.ui.setShortcut("sleep", wiki);
		expect(lastHotkeys()).toEqual({ ...others, sleep: wiki });
		expect(callsOf("showToast")).toEqual([]);
	});
});
