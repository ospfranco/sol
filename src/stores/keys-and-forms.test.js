// What the keys do in the search, the translation screen and the quick-link form, in the stores.

import {
	afterEach,
	beforeEach,
	describe,
	expect,
	jest,
	spyOn,
	test,
} from "bun:test";
import {
	CONFIG,
	callsOf,
	emit,
	files,
	STATE,
	settle,
	startSol,
} from "./stores.harness";

const KEYS = { backspace: 51, enter: 36, escape: 53, down: 125, e: 14 };
const press = (key, { shift = false, meta = false } = {}) =>
	emit("keyDown", { keyCode: KEYS[key], meta, shift });

const WIKI = {
	id: "wiki",
	name: "Team Wiki",
	text: "https://wiki.example.com",
	icon: "Apple",
	color: "#5e6ad2",
	type: "CUSTOM",
};
const SCRIPT = {
	...WIKI,
	id: "script",
	name: "Say Hello",
	text: 'display dialog "hello"',
	isApplescript: true,
};

let root;
let ui;
beforeEach(async () => {
	files.clear();
	files.set(
		CONFIG,
		JSON.stringify({
			hasDismissedGettingStarted: true,
			thirdTranslationLanguage: "fr",
			shortcuts: { wiki: "command+option+1" },
			customItems: [WIKI, SCRIPT],
		}),
	);
	files.set(STATE, JSON.stringify({ onboardingStep: "v1_completed" }));
	root = await startSol();
	ui = root.ui;
	emit("onShow");
	await settle();
});

const select = (name) => {
	ui.setQuery(name);
	expect(ui.currentItem.name).toBe(name);
};

describe("translation", () => {
	/** The requests waiting for an answer, by the text to translate. */
	let waiting;
	let fetchSpy;
	beforeEach(() => {
		waiting = {};
		fetchSpy = spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
			if (!init?.body) return Promise.resolve(new Response("<html></html>"));
			const [[[, request]]] = JSON.parse(
				new URLSearchParams(init.body).get("f.req"),
			);
			const [[text, , to]] = JSON.parse(request);
			return new Promise((resolve, reject) => {
				waiting[text] ??= [];
				waiting[text].push({ to, resolve, reject });
			});
		});
	});
	afterEach(() => fetchSpy.mockRestore());

	const ask = async (text) => {
		ui.setQuery(text);
		ui.translateQuery();
		await settle();
	};
	const answer = async (text) => {
		for (const { to, resolve } of waiting[text]) {
			const inner = JSON.stringify([null, [[[`${text} in ${to}`]]]]);
			const first = JSON.stringify([["wrb.fr", "MkEWBc", inner]]);
			resolve(new Response(`)]}'\n\n${first.length}${first}`));
		}
		await settle();
	};
	const fail = async (text) => {
		for (const { reject } of waiting[text]) reject(new TypeError("offline"));
		await settle();
	};

	test("Enter copies the selected translation and hides Sol", async () => {
		await ask("one");
		await answer("one");
		press("down");
		press("enter");
		expect(callsOf("setClipboard")).toEqual([["one in de"]]);
		expect(callsOf("hideWindow")).toHaveLength(1);
	});

	test("a late answer never replaces a newer one, nor does a late failure", async () => {
		await ask("one");
		await ask("two");
		await ask("three");
		await answer("two");
		expect(ui.translationResults).toEqual([]);
		expect(ui.isLoading).toBe(true);
		await answer("three");
		await fail("one");
		expect(ui.translationFailed).toBe(false);
		expect([...ui.translationResults]).toEqual([
			"three in en",
			"three in de",
			"three in fr",
		]);
	});

	test("an answer after Sol was hidden is dropped", async () => {
		await ask("one");
		emit("onHide");
		await answer("one");
		expect(ui.translationResults).toEqual([]);
		expect(ui.isLoading).toBe(false);
	});

	test("Enter does nothing while loading", async () => {
		await ask("one");
		expect(ui.selectedTranslation).toBeUndefined();
		press("enter");
		expect(callsOf("setClipboard")).toEqual([]);
		expect(callsOf("hideWindow")).toEqual([]);
		await answer("one");
		expect(ui.selectedTranslation).toBe("one in en");
	});

	test("Enter does nothing after a failure, and the next try can succeed", async () => {
		await ask("one");
		await fail("one");
		expect(ui.translationFailed).toBe(true);
		expect(ui.isLoading).toBe(false);
		press("enter");
		expect(callsOf("setClipboard")).toEqual([]);
		expect(callsOf("hideWindow")).toEqual([]);

		waiting = {};
		ui.translateQuery();
		await settle();
		expect(ui.translationFailed).toBe(false);
		await answer("one");
		expect(ui.selectedTranslation).toBe("one in en");
	});

	test("the third language can be unset, also for the next start", async () => {
		ui.setThirdTranslationLanguage(null);
		expect(ui.translationLanguages).toEqual(["en", "de"]);
		root = await startSol();
		expect(root.ui.translationLanguages).toEqual(["en", "de"]);
	});
});

describe("the shortcut recorder", () => {
	beforeEach(() => jest.useFakeTimers());
	afterEach(() => jest.useRealTimers());

	test("closes two seconds after a shortcut", () => {
		ui.setShowKeyboardRecorderForItem(true, "wiki");
		ui.setShortcutFromUI(["command", "option", "2"]);
		expect(ui.showKeyboardRecorder).toBe(true);
		jest.advanceTimersByTime(2000);
		expect(ui.showKeyboardRecorder).toBe(false);
	});

	test("one opened meanwhile for another item stays open", () => {
		ui.setShowKeyboardRecorderForItem(true, "wiki");
		ui.setShortcutFromUI(["command", "option", "2"]);
		jest.advanceTimersByTime(1000);
		ui.closeKeyboardRecorder();
		ui.setShowKeyboardRecorderForItem(true, "script");
		jest.advanceTimersByTime(5000);
		expect(ui.showKeyboardRecorder).toBe(true);
		expect(ui.keyboardRecorderSelectedItem).toBe("script");
	});

	test("one opened meanwhile to search by shortcut stays open, and the other way round", () => {
		ui.setShowKeyboardRecorderForItem(true, "wiki");
		ui.setShortcutFromUI(["command", "option", "2"]);
		ui.startShortcutSearch();
		jest.advanceTimersByTime(5000);
		expect(ui.showKeyboardRecorder).toBe(true);
		ui.setShortcutFromUI(["command", "option", "2"]);
		ui.setShowKeyboardRecorderForItem(true, "wiki");
		jest.advanceTimersByTime(5000);
		expect(ui.showKeyboardRecorder).toBe(true);
	});
});

test("Down stops at the last row shown when a disabled item matches too", () => {
	ui.disableItem("script");
	ui.setQuery("s");
	const shown = ui.searchItems.length;
	expect(ui.items.length).toBeGreaterThan(shown);
	for (let i = 0; i < shown + 3; i++) press("down");
	expect(ui.selectedIndex).toBe(shown - 1);
});

describe("⇧⌫ on a quick link", () => {
	const names = () => ui.customItems.map(({ name }) => name);

	test("asks first, naming the link; Enter deletes it and frees its shortcut", async () => {
		select("Team Wiki");
		press("backspace", { shift: true });
		expect(ui.confirmDialogShown).toBe(true);
		expect(ui.confirmTitle).toContain("Team Wiki");
		expect(names()).toEqual(["Team Wiki", "Say Hello"]);
		press("enter");
		await settle();
		expect(names()).toEqual(["Say Hello"]);
		expect(ui.shortcuts.wiki).toBeUndefined();
		expect(ui.selectedIndex).toBeLessThan(Math.max(1, ui.searchItems.length));
	});

	test("Escape keeps it", () => {
		select("Team Wiki");
		press("backspace", { shift: true });
		press("escape");
		expect(ui.confirmDialogShown).toBe(false);
		expect(names()).toEqual(["Team Wiki", "Say Hello"]);
		expect(ui.query).toBe("Team Wiki");
	});

	test("only Enter and Escape do something while it asks", () => {
		select("Team Wiki");
		press("backspace", { shift: true });
		press("e", { meta: true });
		press("down");
		expect(ui.focusedWidget).toBe("SEARCH");
		expect(ui.selectedIndex).toBe(0);
		expect(ui.confirmDialogShown).toBe(true);
	});

	test("does nothing on an empty query, where no row is shown", () => {
		const index = ui.searchItems.findIndex(({ id }) => id === "wiki");
		ui.setSelectedIndex(index);
		expect(ui.currentItem.id).toBe("wiki");
		press("backspace", { shift: true });
		expect(ui.confirmDialogShown).toBe(false);
	});

	test("goes by the shift of the key itself, not by one pressed before", () => {
		select("Team Wiki");
		emit("keyDown", { keyCode: 60, meta: false, shift: true });
		press("backspace");
		expect(ui.confirmDialogShown).toBe(false);
		expect(names()).toEqual(["Team Wiki", "Say Hello"]);
	});
});

describe("the quick-link form", () => {
	const create = () => {
		select("Create Quick Link");
		press("enter");
		expect(ui.focusedWidget).toBe("CREATE_ITEM");
	};
	const edit = (name) => {
		select(name);
		press("e", { meta: true });
		expect(ui.focusedWidget).toBe("CREATE_ITEM");
	};
	const hideAndShow = async () => {
		emit("onHide");
		emit("onShow");
		await settle();
	};
	const fields = () => [ui.quickLinkForm.name, ui.quickLinkForm.text];

	test("keeps a new link's text when Sol hides and opens again", async () => {
		create();
		ui.fillQuickLinkForm({ name: "Docs" });
		await hideAndShow();
		expect(ui.focusedWidget).toBe("CREATE_ITEM");
		expect(fields()).toEqual(["Docs", ""]);
		ui.fillQuickLinkForm({ text: "https://docs.example.com" });
		ui.saveQuickLink();
		expect(ui.customItems.at(-1)).toMatchObject({
			name: "Docs",
			text: "https://docs.example.com",
			type: "CUSTOM",
		});
		expect(ui.customItems).toHaveLength(3);
		expect(ui.focusedWidget).toBe("SEARCH");
		expect(ui.query).toBe("");
		await hideAndShow();
		expect(ui.focusedWidget).toBe("SEARCH");
	});

	test("keeps an edited link's text, and what the form doesn't show", async () => {
		edit("Say Hello");
		ui.fillQuickLinkForm({ name: "Say Goodbye" });
		await hideAndShow();
		expect(fields()).toEqual(["Say Goodbye", SCRIPT.text]);
		ui.saveQuickLink();
		expect(ui.customItems).toEqual([WIKI, { ...SCRIPT, name: "Say Goodbye" }]);
	});

	test("is still there after another screen was opened in between", async () => {
		create();
		ui.fillQuickLinkForm({ name: "Docs" });
		emit("onHide");
		emit("onShow", { target: "EMOJIS" });
		expect(ui.focusedWidget).toBe("EMOJIS");
		await hideAndShow();
		expect(ui.focusedWidget).toBe("CREATE_ITEM");
		expect(fields()).toEqual(["Docs", ""]);
	});

	test("Escape drops what was typed", async () => {
		create();
		ui.fillQuickLinkForm({ name: "Docs" });
		press("escape");
		expect(ui.focusedWidget).toBe("SEARCH");
		await hideAndShow();
		expect(ui.focusedWidget).toBe("SEARCH");
		create();
		expect(fields()).toEqual(["", ""]);
	});

	test("Escape ends the editing: the next new link can't overwrite the old one", () => {
		edit("Team Wiki");
		press("escape");
		create();
		expect(fields()).toEqual(["", ""]);
		ui.fillQuickLinkForm({ name: "Docs", text: "https://docs.example.com" });
		ui.saveQuickLink();
		expect(ui.customItems.map(({ name }) => name)).toEqual([
			"Team Wiki",
			"Say Hello",
			"Docs",
		]);
	});

	test("isn't saved without a name or a link", () => {
		create();
		ui.fillQuickLinkForm({ name: "Docs", text: " " });
		ui.saveQuickLink();
		expect(ui.customItems).toHaveLength(2);
		expect(callsOf("showToast")).toHaveLength(1);
		expect(fields()).toEqual(["Docs", " "]);
	});

	/** Edits the quick links in config.json by hand while Sol is hidden, then opens it. */
	const editFile = async (customItems) => {
		emit("onHide");
		const config = JSON.parse(files.get(CONFIG));
		files.set(CONFIG, JSON.stringify({ ...config, customItems }));
		emit("onShow");
		await settle();
		expect(ui.customItems).toEqual(customItems);
	};

	test("stays when Sol opens and loads settings edited by hand; saving keeps that edit", async () => {
		edit("Team Wiki");
		ui.fillQuickLinkForm({ name: "Handbook" });
		await editFile([{ ...WIKI, alias: "tw" }]);
		expect(ui.focusedWidget).toBe("CREATE_ITEM");
		expect(fields()).toEqual(["Handbook", WIKI.text]);
		ui.saveQuickLink();
		expect(ui.customItems).toEqual([
			{ ...WIKI, alias: "tw", name: "Handbook" },
		]);
	});

	test("is saved as a link again when that edit took the link away", async () => {
		edit("Team Wiki");
		ui.fillQuickLinkForm({ name: "Handbook" });
		await editFile([SCRIPT]);
		expect(fields()).toEqual(["Handbook", WIKI.text]);
		ui.saveQuickLink();
		expect(ui.customItems).toEqual([SCRIPT, { ...WIKI, name: "Handbook" }]);
	});

	test("is dropped with the link it edits", async () => {
		edit("Team Wiki");
		ui.showSettings();
		ui.deleteCustomItem("wiki");
		await hideAndShow();
		expect(ui.focusedWidget).toBe("SEARCH");
	});
});
