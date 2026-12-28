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
	failOnErrors,
	files,
	STATE,
	settle,
	startSol,
} from "./stores.harness";

failOnErrors();

const KEYS = {
	backspace: 51,
	enter: 36,
	escape: 53,
	down: 125,
	right: 124,
	e: 14,
};
const press = (key, { shift = false, meta = false, repeat = false } = {}) =>
	emit("keyDown", { keyCode: KEYS[key], meta, shift, repeat });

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

	test("Enter after a failure tries again, without copying or hiding", async () => {
		await ask("one");
		await fail("one");
		expect(ui.translationFailed).toBe(true);
		expect(ui.isLoading).toBe(false);
		waiting = {};
		press("enter", { repeat: true });
		await settle();
		expect(waiting).toEqual({}); // holding the key doesn't
		press("enter");
		await settle();
		expect(ui.translationFailed).toBe(false);
		expect(ui.isLoading).toBe(true);
		expect(callsOf("setClipboard")).toEqual([]);
		expect(callsOf("hideWindow")).toEqual([]);
		await answer("one");
		expect(ui.selectedTranslation).toBe("one in en");
	});

	test("after a failure and with the text gone, Enter does nothing", async () => {
		await ask("one");
		await fail("one");
		ui.setQuery("");
		waiting = {};
		press("enter");
		await settle();
		expect(waiting).toEqual({});
		expect(callsOf("hideWindow")).toEqual([]);
	});

	test('an empty third language ("" in config.json) is none', async () => {
		files.set(
			CONFIG,
			JSON.stringify({
				...JSON.parse(files.get(CONFIG)),
				thirdTranslationLanguage: "",
			}),
		);
		root = await startSol();
		ui = root.ui;
		expect(ui.translationLanguages).toEqual(["en", "de"]);
		await ask("one");
		await answer("one");
		for (const key of ["down", "right"]) {
			press(key);
			expect(ui.selectedTranslation).toBe("one in de");
			press(key);
			expect(ui.selectedTranslation).toBe("one in en");
		}
	});

	test("an empty first or second language is its default", async () => {
		files.set(
			CONFIG,
			JSON.stringify({
				...JSON.parse(files.get(CONFIG)),
				firstTranslationLanguage: "",
				secondTranslationLanguage: "",
				thirdTranslationLanguage: "",
			}),
		);
		root = await startSol();
		ui = root.ui;
		expect(ui.translationLanguages).toEqual(["en", "de"]);
		expect(callsOf("showToast")).toEqual([]);
	});

	test("Down and Right select nothing while there is no translation", async () => {
		await ask("one");
		for (const key of ["down", "right"]) {
			press(key);
			expect(ui.selectedIndex).toBe(0);
		}
		await fail("one");
		press("down");
		expect(ui.selectedIndex).toBe(0);
	});

	test("Down and Right go round the translations shown, also after a language is added", async () => {
		ui.setThirdTranslationLanguage(null);
		await ask("one");
		await answer("one");
		ui.setThirdTranslationLanguage("fr");
		for (const key of ["down", "right"]) {
			press(key);
			expect(ui.selectedTranslation).toBe("one in de");
			press(key);
			expect(ui.selectedTranslation).toBe("one in en");
		}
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
		root.shortcuts.setShowKeyboardRecorderForItem(true, "wiki");
		root.shortcuts.setShortcutFromUI(["command", "option", "2"]);
		expect(root.shortcuts.showKeyboardRecorder).toBe(true);
		jest.advanceTimersByTime(2000);
		expect(root.shortcuts.showKeyboardRecorder).toBe(false);
	});

	test("one opened meanwhile for another item stays open", () => {
		root.shortcuts.setShowKeyboardRecorderForItem(true, "wiki");
		root.shortcuts.setShortcutFromUI(["command", "option", "2"]);
		jest.advanceTimersByTime(1000);
		root.shortcuts.closeKeyboardRecorder();
		root.shortcuts.setShowKeyboardRecorderForItem(true, "script");
		jest.advanceTimersByTime(5000);
		expect(root.shortcuts.showKeyboardRecorder).toBe(true);
		expect(root.shortcuts.keyboardRecorderSelectedItem).toBe("script");
	});

	test("hiding Sol closes it, and one opened next stays open", () => {
		root.shortcuts.setShowKeyboardRecorderForItem(true, "wiki");
		root.shortcuts.setShortcutFromUI(["command", "option", "2"]);
		jest.advanceTimersByTime(1000);
		emit("onHide");
		expect(root.shortcuts.showKeyboardRecorder).toBe(false);
		emit("onShow", { target: "SETTINGS" });
		root.shortcuts.setShowKeyboardRecorderForItem(true, "script");
		jest.advanceTimersByTime(5000);
		expect(root.shortcuts.showKeyboardRecorder).toBe(true);
		expect(root.shortcuts.keyboardRecorderSelectedItem).toBe("script");

		emit("onHide"); // also before a shortcut was recorded, and in the search by shortcut
		expect(root.shortcuts.keyboardRecorderSelectedItem).toBeNull();
		root.shortcuts.startShortcutSearch();
		emit("onHide");
		expect(root.shortcuts.showKeyboardRecorder).toBe(false);
		expect(root.shortcuts.shortcutSearchMode).toBe(false);
	});

	test("one opened meanwhile to search by shortcut stays open, and the other way round", () => {
		root.shortcuts.setShowKeyboardRecorderForItem(true, "wiki");
		root.shortcuts.setShortcutFromUI(["command", "option", "2"]);
		root.shortcuts.startShortcutSearch();
		jest.advanceTimersByTime(5000);
		expect(root.shortcuts.showKeyboardRecorder).toBe(true);
		root.shortcuts.setShortcutFromUI(["command", "option", "2"]);
		root.shortcuts.setShowKeyboardRecorderForItem(true, "wiki");
		jest.advanceTimersByTime(5000);
		expect(root.shortcuts.showKeyboardRecorder).toBe(true);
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

	test("holding the Enter that deletes it doesn't run the row that is next", async () => {
		ui.setQuery("s");
		ui.setSelectedIndex(ui.searchItems.findIndex(({ id }) => id === "script"));
		press("backspace", { shift: true });
		press("enter");
		press("enter", { repeat: true });
		await settle();
		expect(names()).toEqual(["Team Wiki"]);
		expect(ui.searchItems.length).toBeGreaterThan(0);
		expect(callsOf("hideWindow")).toEqual([]);
		expect(ui.history).toHaveLength(0);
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
		press("e", { meta: true }); // nor does ⌘E
		expect(ui.focusedWidget).toBe("SEARCH");
	});

	test("does nothing on another screen, whatever the query matches", () => {
		select("Team Wiki");
		ui.focusWidget("TRANSLATION");
		expect(ui.currentItem.id).toBe("wiki");
		press("backspace", { shift: true });
		expect(ui.confirmDialogShown).toBe(false);
		press("e", { meta: true }); // nor does ⌘E
		expect(ui.focusedWidget).toBe("TRANSLATION");
		expect(ui.quickLinkForm).toBeNull();
	});

	test("goes by the shift of the key itself, not by one pressed before", () => {
		select("Team Wiki");
		emit("keyDown", { keyCode: 60, meta: false, shift: true });
		press("backspace");
		expect(ui.confirmDialogShown).toBe(false);
		expect(names()).toEqual(["Team Wiki", "Say Hello"]);
	});
});

describe("holding Escape", () => {
	const hold = (times = 3) => {
		press("escape");
		for (let i = 0; i < times; i++) press("escape", { repeat: true });
	};

	test("on a question over the quick-link form keeps the form and its text", () => {
		ui.openQuickLinkForm();
		ui.fillQuickLinkForm({ name: "Docs" });
		emit("hotkey", { id: "empty_trash" });
		expect(ui.confirmDialogShown).toBe(true);
		hold();
		expect(ui.confirmDialogShown).toBe(false);
		expect(ui.focusedWidget).toBe("CREATE_ITEM");
		expect(ui.quickLinkForm.name).toBe("Docs");
		press("escape"); // a new press closes it
		expect(ui.quickLinkForm).toBeNull();
	});

	test("on a question over the search doesn't hide Sol; a new press does", () => {
		select("Team Wiki");
		press("backspace", { shift: true });
		hold();
		expect(ui.query).toBe("Team Wiki");
		expect(callsOf("hideWindow")).toEqual([]);
		press("escape");
		expect(callsOf("hideWindow")).toHaveLength(1);
	});

	test("without a question goes back to the search and then hides Sol", () => {
		select("Team Wiki");
		press("backspace", { shift: true });
		press("escape");
		ui.showSettings();
		hold(1);
		expect(ui.focusedWidget).toBe("SEARCH");
		expect(callsOf("hideWindow")).toHaveLength(1);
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

	for (const [what, link] of [
		["a link", WIKI],
		["a script", { ...SCRIPT, alias: "hi", mine: { note: ["kept"] } }],
		["a link without an address", { id: "bare", name: "Bare", type: "CUSTOM" }],
		["one of two that look the same", { ...WIKI, id: "twin" }],
	]) {
		test(`saves ${what} in its place, also after an edit by hand of something else`, async () => {
			await editFile(
				[WIKI, link, SCRIPT].filter((l, i) => i === 1 || l.id !== link.id),
			);
			const index = ui.customItems.findIndex(({ id }) => id === link.id);
			const expected = JSON.parse(JSON.stringify(ui.customItems));
			for (const name of ["First", "Second"]) {
				ui.openQuickLinkForm(ui.customItems[index]);
				ui.fillQuickLinkForm({ name, text: "new" });
				const { color } = ui.quickLinkForm;
				if (name === "Second") {
					// The same links, with the keys of each in another order
					const links = expected.map((item) =>
						Object.fromEntries(Object.entries(item).reverse()),
					);
					await editFile([...links, { ...WIKI, id: "more" }]);
					expected.push({ ...WIKI, id: "more" });
				}
				ui.saveQuickLink();
				expected[index] = {
					icon: "Apple",
					color,
					...expected[index],
					name,
					text: "new",
				};
				expect(ui.customItems).toEqual(expected);
			}
		});
	}

	test("adds a copy when that edit changed the link: the edit stays", async () => {
		edit("Team Wiki");
		ui.fillQuickLinkForm({ name: "Handbook" });
		const changed = { ...WIKI, alias: "tw" };
		await editFile([changed]);
		expect(ui.focusedWidget).toBe("CREATE_ITEM");
		expect(fields()).toEqual(["Handbook", WIKI.text]);
		ui.saveQuickLink();
		expect(ui.customItems).toEqual([
			changed,
			{ ...WIKI, name: "Handbook", id: expect.any(String) },
		]);
		expect(ui.customItems[1].id).not.toBe("wiki");
	});

	for (const [from, to] of [
		[SCRIPT, { ...WIKI, id: "script", name: SCRIPT.name }],
		[{ ...WIKI, id: "script", name: SCRIPT.name }, SCRIPT],
	]) {
		test(`keeps both when that edit made ${from.isApplescript ? "a script a link" : "a link a script"}`, async () => {
			await editFile([WIKI, from]);
			ui.openQuickLinkForm(ui.customItems[1]);
			ui.fillQuickLinkForm({ name: "Say Goodbye" });
			await editFile([WIKI, to]);
			ui.saveQuickLink();
			const copy = { ...from, name: "Say Goodbye", id: expect.any(String) };
			expect(ui.customItems).toEqual([WIKI, to, copy]);
		});
	}

	test("is saved as a link again when that edit took the link away", async () => {
		edit("Team Wiki");
		ui.fillQuickLinkForm({ name: "Handbook" });
		await editFile([SCRIPT]);
		expect(fields()).toEqual(["Handbook", WIKI.text]);
		ui.saveQuickLink();
		expect(ui.customItems).toEqual([SCRIPT, { ...WIKI, name: "Handbook" }]);
	});

	test("a script stays one, with its alias, when that edit took it away", async () => {
		const script = { ...SCRIPT, alias: "hi" };
		await editFile([WIKI, script]);
		edit("Say Hello");
		ui.fillQuickLinkForm({ name: "Say Goodbye" });
		await editFile([WIKI]);
		ui.saveQuickLink();
		expect(ui.customItems).toEqual([WIKI, { ...script, name: "Say Goodbye" }]);
	});

	test("saves the same link when it was added by hand without an id and the file changed", async () => {
		const { id: _, ...byHand } = { ...WIKI, name: "By hand" };
		const reopen = (config) => {
			emit("onHide");
			const now = JSON.parse(files.get(CONFIG));
			files.set(CONFIG, JSON.stringify({ ...now, ...config }));
			emit("onShow");
		};
		reopen({ customItems: [byHand, byHand] });
		const ids = ui.customItems.map(({ id }) => id);
		expect(new Set(ids).size).toBe(2);
		edit("By hand");
		reopen({ searchEngine: "bing" });
		expect(ui.customItems.map(({ id }) => id)).toEqual(ids);
		ui.fillQuickLinkForm({ name: "Renamed" });
		ui.saveQuickLink();
		expect(ui.customItems.map(({ name }) => name).sort()).toEqual([
			"By hand",
			"Renamed",
		]);

		// The same one added again, now that Sol has written the ids
		const saved = JSON.parse(files.get(CONFIG)).customItems;
		reopen({ customItems: [...saved, byHand] });
		expect(new Set(ui.customItems.map(({ id }) => id)).size).toBe(3);
	});

	test("goes on when the same link is opened again, also after an edit by hand of something else", async () => {
		ui.openQuickLinkForm(ui.customItems[0]);
		ui.fillQuickLinkForm({ name: "Handbook" });
		ui.showSettings();
		ui.openQuickLinkForm(ui.customItems[0]);
		expect(fields()).toEqual(["Handbook", WIKI.text]);
		await editFile([WIKI, { ...SCRIPT, alias: "hi" }]);
		ui.openQuickLinkForm(ui.customItems[0]);
		expect(fields()).toEqual(["Handbook", WIKI.text]);
	});

	test("starts empty for a new link while another one is being edited, and adds it", () => {
		ui.openQuickLinkForm(ui.customItems[0]);
		ui.fillQuickLinkForm({ name: "Handbook" });
		ui.showSettings();
		ui.openQuickLinkForm();
		expect(fields()).toEqual(["", ""]);
		const docs = { name: "Docs", text: "https://docs.example.com" };
		ui.fillQuickLinkForm(docs);
		ui.saveQuickLink();
		expect(ui.customItems).toEqual([
			WIKI,
			SCRIPT,
			expect.objectContaining(docs),
		]);
	});

	test("is dropped with the link it edits", async () => {
		edit("Team Wiki");
		ui.showSettings();
		ui.deleteCustomItem("wiki");
		await hideAndShow();
		expect(ui.focusedWidget).toBe("SEARCH");
	});
});

describe("two quick links with the same id in config.json", () => {
	const DOCS = { ...WIKI, name: "Docs", text: "https://docs.example.com" };
	const write = (config) => {
		emit("onHide");
		const now = JSON.parse(files.get(CONFIG));
		files.set(CONFIG, JSON.stringify({ ...now, ...config }));
		emit("onShow");
	};
	beforeEach(() => write({ customItems: [WIKI, DOCS] }));

	test("the first keeps it, the other gets one that stays the same", () => {
		const ids = ui.customItems.map(({ id }) => id);
		expect(ids[0]).toBe("wiki");
		expect(ids[1]).not.toBe("wiki");
		write({ searchEngine: "bing" });
		expect(ui.customItems.map(({ id }) => id)).toEqual(ids);
		ui.setSearchEngine("google"); // writes the file
		expect(JSON.parse(files.get(CONFIG)).customItems[1].id).toBe(ids[1]);
	});

	test("editing one leaves the other alone", () => {
		ui.openQuickLinkForm(ui.customItems[1]);
		ui.fillQuickLinkForm({ name: "Handbook" });
		ui.saveQuickLink();
		expect(ui.customItems.map(({ name }) => name)).toEqual([
			"Team Wiki",
			"Handbook",
		]);
		expect(ui.customItems[1].text).toBe(DOCS.text);
	});

	test("deleting one keeps the other, with its shortcut", () => {
		ui.deleteCustomItem(ui.customItems[1].id);
		expect(ui.customItems).toEqual([WIKI]);
		expect(ui.shortcuts.wiki).toBe("command+option+1");
	});

	describe("and an edit by hand while the form is open: nothing is lost", () => {
		/** Renames a link in the form and saves it after the edit; the links by name and address. */
		const save = (link, customItems) => {
			ui.openQuickLinkForm(ui.customItems[link]);
			ui.fillQuickLinkForm({ name: "Renamed" });
			write({ customItems });
			ui.saveQuickLink();
			const ids = ui.customItems.map(({ id }) => id);
			expect(new Set(ids).size).toBe(ids.length);
			return ui.customItems.map(({ name, text }) => [name, text]);
		};
		const wiki = [WIKI.name, WIKI.text];
		const docs = [DOCS.name, DOCS.text];

		for (const [what, customItems, expected] of [
			["the first deleted", [DOCS], [docs]],
			[
				"the first given another id",
				[{ ...WIKI, id: "new" }, DOCS],
				[wiki, docs],
			],
			["the two swapped", [DOCS, WIKI], [docs, wiki]],
		]) {
			test(what, () => {
				expect(save(0, customItems)).toEqual([
					...expected,
					["Renamed", WIKI.text],
				]);
				write({ customItems: [WIKI, DOCS] });
				expect(save(1, customItems)).toEqual([
					...expected,
					["Renamed", DOCS.text],
				]);
			});
		}

		test("the first deleted, and the address of one with the same name changed", () => {
			write({
				customItems: [WIKI, { ...WIKI, text: "https://b.example.com" }],
			});
			const changed = { ...WIKI, text: "https://c.example.com" };
			expect(save(0, [changed])).toEqual([
				[WIKI.name, changed.text],
				["Renamed", WIKI.text],
			]);
		});

		test("the form is about its own link, not the one that now has its id", () => {
			ui.openQuickLinkForm(ui.customItems[0]);
			ui.fillQuickLinkForm({ name: "Renamed" });
			write({ customItems: [DOCS, SCRIPT] });
			ui.openQuickLinkForm(ui.customItems[0]);
			expect(ui.quickLinkForm.name).toBe("Docs");
			write({ customItems: [WIKI, SCRIPT] });
			ui.deleteCustomItem("wiki");
			expect(ui.quickLinkForm.name).toBe("Docs");
		});
	});
});
