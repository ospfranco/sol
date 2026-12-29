// What Sol does with config.json and state.json: loading, saving, and never losing what the user
// has in them.

import { beforeEach, describe, expect, test } from "bun:test";
import {
	applications,
	CONFIG,
	calls,
	callsOf,
	emit,
	failOnErrors,
	files,
	locked,
	loginItem,
	STATE,
	settle,
	startSol,
	takeErrors,
	writes,
} from "./stores.harness";

failOnErrors();

const json = (path) => JSON.parse(files.get(path));
const save = (path, contents) => files.set(path, JSON.stringify(contents));
/** The copies Sol made of `config` or `state`, by their text. */
const copies = (name) =>
	[...files]
		.filter(([path]) => path.startsWith(`/config/${name}.backup-`))
		.map(([, text]) => text);
/** The errors Sol logged, each once; the test expects them. */
const logged = () => [...new Set(takeErrors())].sort();
const toasts = () => callsOf("showToast").map(([text]) => text);

const DEFAULT_SHORTCUTS = {
	lock: "command+option+q",
	emoji_picker: "command+control+space",
};
const DEFAULT_CONFIG = {
	firstTranslationLanguage: "en",
	secondTranslationLanguage: "de",
	thirdTranslationLanguage: null,
	globalShortcut: "option",
	showWindowOn: "screenWithFrontmost",
	launchAtLogin: true,
	searchEngine: "google",
	emojiSkinTone: "default",
	customSearchUrl: "https://google.com/search?q=%s",
	shortcuts: DEFAULT_SHORTCUTS,
	showInAppBrowserBookMarks: true,
	hasDismissedGettingStarted: false,
	customItems: [],
	disabledItemIds: [],
};

const SAFARI = {
	name: "Safari",
	localizedName: "Safari",
	url: "file:///Applications/Safari.app/",
	isRunning: true,
};
const WIKI = {
	id: "wiki",
	name: "Wiki",
	icon: "Book",
	color: "#5e6ad2",
	text: "https://wiki.example.com",
	type: "CUSTOM",
};

/** Settings as a user has them, nothing at its default. */
const CONFIG_IN_USE = {
	firstTranslationLanguage: "nl",
	secondTranslationLanguage: "en",
	thirdTranslationLanguage: "fr",
	globalShortcut: "control",
	showWindowOn: "screenWithCursor",
	launchAtLogin: false,
	searchEngine: "custom",
	emojiSkinTone: "medium",
	customSearchUrl: "https://search.example.com/?q=%s",
	shortcuts: { lock: "command+shift+l", wiki: "command+option+w" },
	showInAppBrowserBookMarks: false,
	hasDismissedGettingStarted: true,
	customItems: [WIKI],
	disabledItemIds: ["airdrop"],
};
const STATE_IN_USE = {
	frequencies: { lock: 3, [SAFARI.url]: 12.5 },
	selectionTimestamps: { lock: 1000, [SAFARI.url]: 2000 },
	openingTimestamps: { lock: [500, 1000], [SAFARI.url]: [2000] },
	history: ["2+2", "wiki"],
	onboardingStep: "v1_completed",
	apps: [
		{
			id: SAFARI.url,
			type: "APPLICATION",
			url: "/Applications/Safari.app/",
			name: "Safari",
			localizedName: "Safari",
			isRunning: false, // whatever it is
			alias: "s",
		},
	],
	emoji: { frequentlyUsedEmojis: { "cp:1f600": 4 } },
};

/** The values of these keys in the UI store. */
const inStore = (ui, keys) =>
	JSON.parse(
		JSON.stringify(Object.fromEntries(keys.map((key) => [key, ui[key]]))),
	);

beforeEach(() => {
	files.clear();
	locked.clear();
	applications.length = 0;
	applications.push(SAFARI);
	loginItem.status = "notRegistered";
	loginItem.answer = null;
});

describe("loading", () => {
	test("without files, Sol starts with its defaults and the onboarding", async () => {
		const { ui } = await startSol();
		expect(inStore(ui, Object.keys(DEFAULT_CONFIG))).toEqual(DEFAULT_CONFIG);
		expect(ui.focusedWidget).toBe("ONBOARDING");
		expect(json(CONFIG)).toEqual(DEFAULT_CONFIG);
		expect(json(STATE).onboardingStep).toBe("v1_start");
		expect(toasts()).toEqual([]);
		expect(callsOf("setLaunchAtLogin")).toEqual([]); // from the next launch on
	});

	test("files in use load as they are", async () => {
		save(CONFIG, CONFIG_IN_USE);
		save(STATE, STATE_IN_USE);
		loginItem.status = "enabled";
		const { ui, emoji } = await startSol();
		expect(inStore(ui, Object.keys(CONFIG_IN_USE))).toEqual(CONFIG_IN_USE);
		const { apps, emoji: savedEmoji, ...state } = STATE_IN_USE;
		expect(inStore(ui, Object.keys(state))).toEqual(state);
		expect(inStore(ui, ["apps"])).toEqual({
			apps: [{ ...apps[0], isRunning: true }],
		});
		expect(emoji.frequentlyUsedEmojis).toEqual({ "😀": 4 });
		expect(ui.focusedWidget).toBe("SEARCH");
		expect(callsOf("setGlobalShortcut")).toEqual([["control"]]);
		expect(callsOf("setShowWindowOn")).toEqual([["screenWithCursor"]]);
		expect(callsOf("setLaunchAtLogin")).toEqual([[false]]);
		expect(callsOf("updateHotkeys")).toEqual([[CONFIG_IN_USE.shortcuts]]);
		expect(json(CONFIG)).toEqual(CONFIG_IN_USE);
		expect(json(STATE)).toEqual(STATE_IN_USE);
	});

	test("an old config.json that holds everything is split, and its old values are read", async () => {
		save(CONFIG, {
			globalShortcut: "command",
			showWindowOn: "screenWithCursor",
			launchAtLogin: false,
			note: "from a feature that is gone",
			customItems: [
				{ name: "No id yet", text: "https://example.com", type: "CUSTOM" },
			],
			shortcuts: {
				lock: "⌘+⌥+l",
				agenda: "cmd+shift+a", // a removed command
				emoji_picker: "",
			},
			frequencies: { lock: 400, sleep: 100, broken: null },
			history: Array.from({ length: 600 }, (_, i) => `search ${i}`),
			onboardingStep: "v1_skipped",
			emoji: { frequentlyUsedEmojis: { "😀": 2, "not an emoji": 1 } },
		});
		save(STATE, { frequencies: { lock: 200, sleep: 50, broken: null } });
		const old = files.get(CONFIG);
		const { ui, emoji } = await startSol();

		expect(ui.globalShortcut).toBe("command");
		expect(ui.searchEngine).toBe("google");
		expect(inStore(ui, ["shortcuts"]).shortcuts).toEqual({
			lock: "command+option+l",
			emoji_picker: "",
		});
		expect(ui.customItems[0]).toMatchObject({ name: "No id yet" });
		expect(ui.customItems[0].id).toBeTruthy();
		// state.json wins over what is left in config.json; counts are scaled to 100
		expect(ui.frequencies).toEqual({ lock: 100, sleep: 25, broken: null });
		expect(ui.history).toHaveLength(500);
		expect(ui.history.at(-1)).toBe("search 599");
		expect(ui.onboardingStep).toBe("v1_completed");
		expect(emoji.frequentlyUsedEmojis).toEqual({ "😀": 2 });

		const config = json(CONFIG);
		for (const key of ["frequencies", "history", "onboardingStep", "emoji"]) {
			expect(config).not.toHaveProperty(key);
			expect(json(STATE)).toHaveProperty(key);
		}
		expect(config.note).toBe("from a feature that is gone");
		expect(config.customItems[0].id).toBe(ui.customItems[0].id);
		expect(toasts()).toEqual([]);
		expect(copies("config")).toEqual([old]); // its frequencies are dropped
	});

	test("the hotkeys are registered before state.json is written", async () => {
		save(CONFIG, CONFIG_IN_USE);
		await startSol(); // the OS smoke waits for that file (e2e/driver/os.ts)
		const order = calls.map(([method, path]) => path ?? method);
		const written = order.indexOf(STATE);
		expect(written).toBeGreaterThan(-1);
		const registered = calls.findIndex(([name]) => name === "updateHotkeys");
		const main = calls.findIndex(([name]) => name === "setGlobalShortcut");
		expect(registered).toBeLessThan(written);
		expect(main).toBeLessThan(written);
	});

	test("a config without a global shortcut still gets a working one", async () => {
		save(CONFIG, { launchAtLogin: false });
		await startSol();
		expect(callsOf("setGlobalShortcut")).toEqual([["option"]]);
	});
});

describe("a file that can't be read", () => {
	const BROKEN = '{ "searchEngine": "bing", "customItems": [ oops';

	for (const [what, text] of [
		["broken JSON", BROKEN],
		["an empty file", ""],
		["JSON that isn't an object", "[]"],
	]) {
		test(`config.json, ${what}: it stays, with a copy next to it, and Sol says so`, async () => {
			files.set(CONFIG, text);
			save(STATE, STATE_IN_USE);
			const { ui } = await startSol();
			expect(ui.searchEngine).toBe("google");
			expect(ui.focusedWidget).toBe("SEARCH");
			expect(ui.history).toEqual(STATE_IN_USE.history);
			expect(files.get(CONFIG)).toBe(text);
			expect(copies("config")).toEqual([text]);
			expect(toasts()).toEqual([expect.stringContaining("config.json")]);

			// Not later either, and what belongs in the other file is saved.
			emit("onShow");
			ui.setSearchEngine("duckduckgo");
			ui.addToHistory("new");
			await settle();
			expect(files.get(CONFIG)).toBe(text);
			expect(json(STATE).history).toContain("new");
		});
	}

	test("without a state.json either, a broken config.json is no first launch", async () => {
		files.set(CONFIG, BROKEN);
		const { ui } = await startSol();
		expect(ui.focusedWidget).toBe("SEARCH");
		expect(files.get(CONFIG)).toBe(BROKEN);
		expect(callsOf("setGlobalShortcut")).toEqual([["option"]]);
		// Nobody asked for that: the setting is in the file.
		expect(callsOf("setLaunchAtLogin")).toEqual([]);
	});

	test("the same broken file gets one copy, however often Sol starts", async () => {
		files.set(CONFIG, BROKEN);
		await startSol();
		await startSol();
		expect(copies("config")).toEqual([BROKEN]);
		files.set(CONFIG, `${BROKEN}!`);
		await startSol();
		expect(copies("config").sort()).toEqual([BROKEN, `${BROKEN}!`].sort());
	});

	test("once repaired, config.json loads with Reload config and is saved again", async () => {
		files.set(CONFIG, BROKEN);
		const { ui } = await startSol();
		save(CONFIG, CONFIG_IN_USE);
		await ui.reloadJsonConfig();
		expect(inStore(ui, Object.keys(CONFIG_IN_USE))).toEqual(CONFIG_IN_USE);
		ui.setSearchEngine("bing");
		expect(json(CONFIG)).toEqual({ ...CONFIG_IN_USE, searchEngine: "bing" });
	});

	test("repaired but not reloaded, it only gets what was changed in Sol", async () => {
		files.set(CONFIG, BROKEN);
		const { ui } = await startSol();
		save(CONFIG, CONFIG_IN_USE);
		ui.setFirstTranslationLanguage("it");
		expect(json(CONFIG)).toEqual({
			...CONFIG_IN_USE,
			firstTranslationLanguage: "it",
		});
	});

	test("Reload config with a mistake in the file keeps the settings, and says so", async () => {
		save(CONFIG, CONFIG_IN_USE);
		save(STATE, STATE_IN_USE);
		const { ui } = await startSol();
		files.set(CONFIG, BROKEN);
		await ui.reloadJsonConfig();
		expect(inStore(ui, Object.keys(CONFIG_IN_USE))).toEqual(CONFIG_IN_USE);
		expect(files.get(CONFIG)).toBe(BROKEN);
		expect(toasts()).toEqual([expect.stringContaining("config.json")]);
	});

	test("state.json is copied, then saved again", async () => {
		save(CONFIG, CONFIG_IN_USE);
		files.set(STATE, "{ half");
		const { ui, emoji } = await startSol();
		expect(inStore(ui, Object.keys(CONFIG_IN_USE))).toEqual(CONFIG_IN_USE);
		expect(copies("state")).toEqual(["{ half"]);
		expect(toasts()).toEqual([expect.stringContaining("state.json")]);
		ui.addToHistory("again");
		emoji.frequentlyUsedEmojis = { "😀": 1 };
		await settle();
		expect(json(STATE)).toMatchObject({
			history: ["again"],
			emoji: { frequentlyUsedEmojis: { "cp:1f600": 1 } },
		});
	});

	test("state.json that breaks while Sol runs is written again with all Sol knows", async () => {
		save(CONFIG, CONFIG_IN_USE);
		save(STATE, STATE_IN_USE);
		const { ui } = await startSol();
		files.set(STATE, "{ half");
		ui.addToHistory("new");
		expect(copies("state")).toEqual(["{ half"]);
		expect(json(STATE)).toEqual({
			...STATE_IN_USE,
			history: [...STATE_IN_USE.history, "new"],
		});
	});

	test("one that can't even be copied is left alone", async () => {
		files.set(CONFIG, null);
		files.set(STATE, null);
		const { ui } = await startSol();
		ui.addToHistory("new");
		ui.setSearchEngine("bing");
		await settle();
		expect(files.get(CONFIG)).toBeNull();
		expect(files.get(STATE)).toBeNull();
		expect(writes).toEqual([]);
		expect(toasts()).toHaveLength(1);
		expect(toasts()[0]).toContain("config.json");
		expect(toasts()[0]).toContain("state.json");
		expect(logged()).toEqual([
			"Failed to copy config.json",
			"Failed to copy state.json",
		]);
	});
});

describe("a value of the wrong type", () => {
	const wrong = {
		firstTranslationLanguage: 1,
		thirdTranslationLanguage: false,
		globalShortcut: "shift",
		showWindowOn: "nowhere",
		launchAtLogin: "yes",
		searchEngine: "altavista",
		emojiSkinTone: 3,
		customSearchUrl: {},
		shortcuts: ["command+l"],
		showInAppBrowserBookMarks: 0,
		hasDismissedGettingStarted: "no",
		customItems: {},
		disabledItemIds: [1],
	};
	for (const [key, value] of Object.entries(wrong)) {
		test(`${key}: only that one gets its default, and the old file is kept`, async () => {
			save(CONFIG, { ...CONFIG_IN_USE, [key]: value });
			save(STATE, STATE_IN_USE);
			const original = files.get(CONFIG);
			const { ui } = await startSol();
			const expected = { ...CONFIG_IN_USE, [key]: DEFAULT_CONFIG[key] };
			expect(inStore(ui, Object.keys(expected))).toEqual(expected);
			expect(inStore(ui, ["history"]).history).toEqual(STATE_IN_USE.history);
			expect(copies("config")).toEqual([original]);
			expect(toasts()).toEqual([expect.stringContaining(key)]);
			expect(callsOf("setGlobalShortcut")).toEqual([[expected.globalShortcut]]);
			// Saving works for the rest of the session.
			ui.setSecondTranslationLanguage("es");
			ui.addToHistory("new");
			expect(json(CONFIG)).toEqual({
				...expected,
				secondTranslationLanguage: "es",
			});
			expect(json(STATE).history).toContain("new");
		});
	}

	const wrongState = {
		frequencies: [],
		selectionTimestamps: "x",
		openingTimestamps: 3,
		history: [1],
		onboardingStep: 5,
		apps: [null],
		emoji: { frequentlyUsedEmojis: 5 },
	};
	for (const [key, value] of Object.entries(wrongState)) {
		test(`${key} in state.json: likewise`, async () => {
			save(CONFIG, CONFIG_IN_USE);
			save(STATE, { ...STATE_IN_USE, [key]: value });
			const original = files.get(STATE);
			const { ui } = await startSol();
			expect(inStore(ui, Object.keys(CONFIG_IN_USE))).toEqual(CONFIG_IN_USE);
			expect(copies("state")).toEqual([original]);
			expect(toasts()).toEqual([expect.stringContaining(key)]);
			ui.addToHistory("new");
			await settle();
			expect(json(STATE).history).toContain("new");
			const { [key]: _, history, ...others } = STATE_IN_USE;
			expect(json(STATE)).toMatchObject(others);
		});
	}

	const MORE = { ...WIKI, id: "more", name: "More" };
	for (const [key, value, kept] of [
		[
			"shortcuts",
			{ lock: null, wiki: "command+option+w" },
			{ wiki: "command+option+w" },
		],
		["customItems", [WIKI, null, { ...WIKI, name: 7 }, MORE], [WIKI, MORE]],
		["disabledItemIds", ["airdrop", 1], ["airdrop"]],
	]) {
		test(`one wrong entry in ${key}: only that one is left out, and the old file is kept`, async () => {
			save(CONFIG, { ...CONFIG_IN_USE, [key]: value });
			save(STATE, STATE_IN_USE);
			const original = files.get(CONFIG);
			const { ui } = await startSol();
			expect(inStore(ui, [key])).toEqual({ [key]: kept });
			expect(copies("config")).toEqual([original]);
			expect(toasts()).toEqual([expect.stringContaining(key)]);
			expect(json(CONFIG)).toEqual({ ...CONFIG_IN_USE, [key]: kept });
		});
	}

	test("one wrong entry in the history or the openings: likewise", async () => {
		save(CONFIG, CONFIG_IN_USE);
		save(STATE, {
			...STATE_IN_USE,
			history: ["2+2", 1, "wiki"],
			openingTimestamps: { ...STATE_IN_USE.openingTimestamps, sleep: "x" },
		});
		const original = files.get(STATE);
		await startSol();
		expect(json(STATE)).toEqual({ ...STATE_IN_USE });
		expect(copies("state")).toEqual([original]);
	});

	test("a quick link with a name that isn't text doesn't stop the search", async () => {
		save(CONFIG, { ...CONFIG_IN_USE, customItems: [{ ...WIKI, name: 7 }] });
		const { ui } = await startSol();
		ui.setQuery("lock");
		expect(ui.searchItems[0].id).toBe("lock");
	});

	test("null means not set, as before: the default, without a copy", async () => {
		save(CONFIG, { ...CONFIG_IN_USE, customSearchUrl: null, shortcuts: null });
		save(STATE, STATE_IN_USE);
		const { ui } = await startSol();
		expect(ui.customSearchUrl).toBe(DEFAULT_CONFIG.customSearchUrl);
		expect(ui.shortcuts).toEqual(DEFAULT_SHORTCUTS);
		expect(toasts()).toEqual([]);
	});
});

describe("saving", () => {
	/** Sol with everything saved; from here on `writes` holds only new ones. */
	async function startInUse() {
		save(CONFIG, CONFIG_IN_USE);
		save(STATE, STATE_IN_USE);
		const root = await startSol();
		writes.length = 0;
		return root;
	}

	test("starting on files in use and opening the panel write nothing", async () => {
		save(CONFIG, CONFIG_IN_USE);
		save(STATE, STATE_IN_USE);
		await startSol();
		emit("onShow");
		await settle();
		emit("onHide");
		emit("onShow");
		await settle();
		expect(writes).toEqual([]);
	});

	test("an app that starts or quits shows, with the same list and nothing written", async () => {
		const { ui } = await startInUse();
		const { apps, searchEntries } = ui;
		expect(apps[0].isRunning).toBe(true);
		applications[0] = { ...SAFARI, isRunning: false };
		emit("onShow");
		await settle();
		expect(apps[0].isRunning).toBe(false);
		expect(ui.apps).toBe(apps);
		expect(searchEntries[0]).toBeDefined();
		expect(writes).toEqual([]);
	});

	test("the same apps in another order are no change; one more, one less or another name is", async () => {
		const NOTES = {
			name: "Notes",
			localizedName: "Notes",
			url: "file:///System/Applications/Notes.app/",
			isRunning: false,
		};
		applications.push(NOTES);
		const { ui } = await startInUse();
		const names = () => ui.apps.map((app) => app.localizedName).sort();
		const show = async () => {
			writes.length = 0;
			emit("onShow");
			await settle();
		};
		expect(names()).toEqual(["Notes", "Safari"]);
		applications.reverse();
		await show();
		expect(writes).toEqual([]);

		applications[0] = { ...NOTES, localizedName: "Notities" };
		await show();
		expect(names()).toEqual(["Notities", "Safari"]);
		expect(writes).toEqual([STATE]);

		applications[0] = { ...NOTES, url: "file:///Applications/Notes.app/" };
		await show();
		expect(ui.apps.map(({ id }) => id)).toContain(
			"file:///Applications/Notes.app/",
		);
		applications.shift();
		await show();
		expect(names()).toEqual(["Safari"]);
		expect(json(STATE).apps.map(({ name }) => name)).toEqual(["Safari"]);
	});

	test("each file is written only when something in it changed", async () => {
		const { ui, emoji } = await startInUse();
		ui.addToHistory("new");
		expect(writes).toEqual([STATE]);
		ui.setSearchEngine("bing");
		expect(writes).toEqual([STATE, CONFIG]);
		ui.setSearchEngine("bing");
		ui.setQuery("saf");
		expect(writes).toEqual([STATE, CONFIG]);
		emoji.frequentlyUsedEmojis["😀"] = 5;
		expect(writes).toEqual([STATE, CONFIG, STATE]);
	});

	const BY_HAND = { ...WIKI, id: "hand", name: "By hand" };
	const NEW = { ...WIKI, id: "new", name: "New" };
	const EDITED = {
		...CONFIG_IN_USE,
		globalShortcut: "command",
		customItems: [WIKI, BY_HAND],
		shortcuts: { ...CONFIG_IN_USE.shortcuts, hand: "command+option+h" },
	};

	test("opening Sol loads a hand edit and writes nothing; the next change keeps it", async () => {
		const root = await startInUse();
		const { ui } = root;
		calls.length = 0;
		save(CONFIG, EDITED);
		emit("onShow");
		ui.setQuery("typed at once");
		await settle();
		expect(inStore(ui, Object.keys(EDITED))).toEqual(EDITED);
		expect(ui.query).toBe("typed at once");
		expect(callsOf("setGlobalShortcut")).toEqual([["command"]]);
		expect(callsOf("updateHotkeys")).toEqual([[EDITED.shortcuts]]);
		expect(writes).toEqual([]);

		ui.createCustomItem(NEW);
		root.shortcuts.setShortcut("new", "command+option+n");
		expect(json(CONFIG)).toEqual({
			...EDITED,
			customItems: [WIKI, BY_HAND, NEW],
			shortcuts: { ...EDITED.shortcuts, new: "command+option+n" },
		});
		expect(copies("config")).toEqual([]);
		expect(toasts()).toEqual([]);
	});

	test("opening Sol leaves a file as the user wrote it, also if Sol would complete it", async () => {
		const { ui } = await startInUse();
		save(CONFIG, {
			customItems: [{ name: "No id", text: "https://example.com" }, 5],
		});
		const text = files.get(CONFIG);
		emit("onShow");
		await settle();
		expect(files.get(CONFIG)).toBe(text);
		expect(writes).toEqual([]);
		ui.setSearchEngine("bing");
		expect(json(CONFIG)).toMatchObject({
			firstTranslationLanguage: "en",
			searchEngine: "bing",
			customItems: [{ id: ui.customItems[0].id, name: "No id" }],
		});
		expect(copies("config")).toEqual([text]);
	});

	test("opening Sol loads what changed in state.json too, emoji included", async () => {
		const { ui, emoji } = await startInUse();
		const edited = {
			...STATE_IN_USE,
			history: ["by hand"],
			emoji: { frequentlyUsedEmojis: { "cp:1f600": 9 } },
		};
		save(STATE, edited);
		emit("onShow");
		await settle();
		expect(emoji.frequentlyUsedEmojis).toEqual({ "😀": 9 });
		ui.addToHistory("new");
		expect(json(STATE)).toMatchObject({
			history: ["by hand", "new"],
			emoji: edited.emoji,
		});
	});

	test("a file that breaks while Sol runs is told once, however often Sol opens", async () => {
		const { ui } = await startInUse();
		const broken = "{ oops";
		files.set(CONFIG, broken);
		for (let i = 0; i < 3; i++) {
			emit("onShow");
			ui.addToHistory(`search ${i}`);
			ui.setSearchEngine(i % 2 ? "bing" : "google");
			emit("onHide");
			await settle();
		}
		expect(toasts()).toEqual([expect.stringContaining("config.json")]);
		expect(files.get(CONFIG)).toBe(broken);
		expect(copies("config")).toEqual([broken]);

		save(CONFIG, EDITED);
		emit("onShow");
		await settle();
		expect(inStore(ui, Object.keys(EDITED))).toEqual(EDITED);
	});

	test("the same setting changed by hand and in Sol while it is open: Sol's is saved, with a copy", async () => {
		const { ui } = await startInUse();
		emit("onShow");
		save(CONFIG, EDITED);
		const edited = files.get(CONFIG);
		ui.createCustomItem(NEW);
		expect(json(CONFIG)).toEqual({ ...EDITED, customItems: [WIKI, NEW] });
		expect(copies("config")).toEqual([edited]);
		expect(toasts()).toEqual([expect.stringContaining("customItems")]);

		// What was only changed by hand loads the next time.
		emit("onHide");
		emit("onShow");
		await settle();
		expect(ui.globalShortcut).toBe("command");
		expect(inStore(ui, ["shortcuts"]).shortcuts).toEqual(EDITED.shortcuts);
	});

	test("without a copy, a setting changed by hand isn't replaced", async () => {
		const { ui } = await startInUse();
		save(CONFIG, EDITED);
		const { solNative } = await import("../lib/SolNative");
		const { keepCopy } = solNative;
		solNative.keepCopy = () => null;
		try {
			ui.createCustomItem(NEW);
		} finally {
			solNative.keepCopy = keepCopy;
		}
		expect(json(CONFIG)).toEqual(EDITED);
		expect(toasts()).toEqual([expect.stringContaining("customItems")]);
		expect(logged()).toEqual(["Failed to copy config.json"]);
	});

	for (const [what, breakIt, comeBack, errors] of [
		["broken", () => files.set(CONFIG, "{ oops"), () => {}, []],
		[
			"missing, and can't be written,",
			() => locked.add(CONFIG),
			() => locked.clear(),
			["Failed to write config.json"],
		],
	]) {
		const start = async () => {
			breakIt();
			save(STATE, STATE_IN_USE);
			const root = await startSol();
			expect(toasts()).toEqual([expect.stringContaining("config.json")]);
			expect(logged()).toEqual(errors);
			save(CONFIG, EDITED);
			comeBack();
			return root;
		};

		test(`config.json that was ${what} at launch loads when Sol opens`, async () => {
			const { ui } = await start();
			emit("onShow");
			await settle();
			expect(inStore(ui, Object.keys(EDITED))).toEqual(EDITED);
			ui.createCustomItem(NEW);
			expect(json(CONFIG)).toEqual({
				...EDITED,
				customItems: [WIKI, BY_HAND, NEW],
			});
		});

		test(`config.json that was ${what} at launch gets no defaults from a change in an open Sol`, async () => {
			const { ui } = await start();
			const original = files.get(CONFIG);
			ui.createCustomItem(NEW);
			expect(json(CONFIG)).toEqual({ ...EDITED, customItems: [NEW] });
			expect(copies("config")).toContain(original);
			expect(toasts()).toHaveLength(2);
		});
	}

	test("a file that can't be written is told once", async () => {
		const { ui } = await startInUse();
		locked.add(CONFIG);
		ui.setSearchEngine("bing");
		ui.setSearchEngine("google");
		expect(toasts()).toEqual([expect.stringContaining("config.json")]);
		expect(logged()).toEqual(["Failed to write config.json"]);
		locked.clear();
		ui.setFirstTranslationLanguage("it");
		expect(json(CONFIG)).toMatchObject({
			searchEngine: "google",
			firstTranslationLanguage: "it",
		});
	});

	test("an error while saving is logged, and the next save works", async () => {
		const { ui } = await startInUse();
		const { solNative } = await import("../lib/SolNative");
		const { writeFile } = solNative;
		solNative.writeFile = () => {
			throw new Error("disk on fire");
		};
		try {
			ui.setSearchEngine("bing");
		} finally {
			solNative.writeFile = writeFile;
		}
		expect(logged()).toEqual([
			"Could not save the settings Error: disk on fire",
		]);
		ui.setFirstTranslationLanguage("it");
		expect(json(CONFIG)).toMatchObject({
			searchEngine: "bing",
			firstTranslationLanguage: "it",
		});
	});

	test("a file that can't be written again after a save that worked is told again", async () => {
		const { ui } = await startInUse();
		const cantWrite = expect.stringContaining("config.json can't be written");
		locked.add(CONFIG);
		ui.setSearchEngine("bing");
		locked.clear();
		ui.setSearchEngine("google");
		expect(toasts()).toEqual([cantWrite]);
		locked.add(CONFIG);
		ui.setSearchEngine("bing");
		expect(toasts()).toEqual([cantWrite, cantWrite]);
		expect(logged()).toEqual(["Failed to write config.json"]);
	});

	test("a clash says Sol's value is saved only once it is", async () => {
		const root = await startInUse();
		const { ui } = root;
		emit("onShow");
		save(CONFIG, EDITED);
		const edited = files.get(CONFIG);
		locked.add(CONFIG);
		ui.createCustomItem(NEW);
		expect(files.get(CONFIG)).toBe(edited);
		expect(toasts()).toEqual([
			"config.json can't be written, so Sol's changes aren't saved.",
		]);
		expect(logged()).toEqual(["Failed to write config.json"]);

		locked.clear();
		ui.setSearchEngine("bing");
		root.shortcuts.removeShortcut("lock");
		expect(json(CONFIG).searchEngine).toBe("bing");
		expect(json(CONFIG).customItems).toEqual([WIKI, NEW]);
		expect(toasts().slice(1).join()).toContain("Sol's is saved");
		expect(copies("config")).toContain(edited);
	});

	test("a global item shortcut loads files that changed while Sol was hidden", async () => {
		const { ui } = await startInUse();
		save(STATE, { ...STATE_IN_USE, history: ["by hand"] });
		save(CONFIG, EDITED);
		emit("hotkey", { id: "lock" });
		await settle();
		expect(inStore(ui, Object.keys(EDITED))).toEqual(EDITED);
		expect(inStore(ui, ["history"]).history).toEqual(["by hand"]);
		expect(json(STATE).history).toEqual(["by hand"]);
		expect(json(STATE).frequencies.lock).toBeGreaterThan(0);
		expect(copies("state")).toEqual([]);
		expect(toasts()).toEqual([]);
	});

	describe("an old config.json put back, from before state.json", () => {
		const OLD = {
			...CONFIG_IN_USE,
			history: ["old"],
			frequencies: { lock: 9 },
		};

		test("a copy is kept before its old values make way for those in state.json", async () => {
			const { ui } = await startInUse();
			save(CONFIG, OLD);
			const old = files.get(CONFIG);
			emit("onShow");
			await settle();
			expect(copies("config")).toEqual([old]);
			expect(json(CONFIG)).toEqual(CONFIG_IN_USE);
			expect(inStore(ui, ["history"]).history).toEqual(STATE_IN_USE.history);
		});

		test("without a copy it stays as it is", async () => {
			const { ui } = await startInUse();
			save(CONFIG, OLD);
			const old = files.get(CONFIG);
			const { solNative } = await import("../lib/SolNative");
			const { keepCopy } = solNative;
			solNative.keepCopy = () => null;
			try {
				emit("onShow");
				await settle();
			} finally {
				solNative.keepCopy = keepCopy;
			}
			expect(files.get(CONFIG)).toBe(old);
			expect(inStore(ui, ["history"]).history).toEqual(STATE_IN_USE.history);
			expect(logged()).toEqual(["Failed to copy config.json"]);
		});
	});

	test("a wrong emoji value that can't be copied stays in the file", async () => {
		save(CONFIG, CONFIG_IN_USE);
		const emoji = { frequentlyUsedEmojis: 5 };
		save(STATE, { ...STATE_IN_USE, emoji });
		const { solNative } = await import("../lib/SolNative");
		const { keepCopy } = solNative;
		solNative.keepCopy = () => null;
		try {
			const { ui } = await startSol();
			ui.addToHistory("new");
			expect(json(STATE).history).toContain("new");
			expect(json(STATE).emoji).toEqual(emoji);
			expect(logged()).toEqual(["Failed to copy state.json"]);
		} finally {
			solNative.keepCopy = keepCopy;
		}
	});

	test("Reload config takes a hand edit while Sol is open", async () => {
		const { ui } = await startInUse();
		emit("onShow");
		save(CONFIG, EDITED);
		ui.reloadJsonConfig();
		expect(inStore(ui, Object.keys(EDITED))).toEqual(EDITED);
	});

	test("a change in Sol leaves the other hand edits alone", async () => {
		const { ui } = await startInUse();
		save(CONFIG, { ...CONFIG_IN_USE, searchEngine: "bing", mine: 1 });
		ui.setFirstTranslationLanguage("it");
		expect(json(CONFIG)).toEqual({
			...CONFIG_IN_USE,
			searchEngine: "bing",
			mine: 1,
			firstTranslationLanguage: "it",
		});
	});

	test("Reload config without the file changes nothing", async () => {
		const { ui } = await startInUse();
		files.delete(CONFIG);
		await ui.reloadJsonConfig();
		expect(inStore(ui, Object.keys(CONFIG_IN_USE))).toEqual(CONFIG_IN_USE);
	});

	test("a file deleted while Sol runs comes back complete with the next change", async () => {
		const { ui } = await startInUse();
		files.delete(CONFIG);
		files.delete(STATE);
		ui.setSearchEngine("bing");
		ui.addToHistory("new");
		expect(json(CONFIG)).toEqual({ ...CONFIG_IN_USE, searchEngine: "bing" });
		expect(json(STATE)).toEqual({
			...STATE_IN_USE,
			history: [...STATE_IN_USE.history, "new"],
		});
	});
});

describe("launch at login", () => {
	const ON = { ...CONFIG_IN_USE, launchAtLogin: true };
	const switched = () => callsOf("setLaunchAtLogin").flat();
	/** Opens Settings, which reads the status; whether the switch is on. */
	const shown = async (ui) => {
		await ui.getLaunchAtLoginStatus();
		return ui.opensAtLogin;
	};

	test("a first launch changes nothing; the next one switches it on", async () => {
		const { ui } = await startSol();
		expect(await shown(ui)).toBe(false);
		expect(switched()).toEqual([]);
		expect(json(CONFIG).launchAtLogin).toBe(true);

		const next = await startSol();
		expect(switched()).toEqual([true]);
		expect(await shown(next.ui)).toBe(true);
	});

	for (const [launchAtLogin, status, asked] of [
		[true, "enabled", []],
		[true, "requiresApproval", []], // switched off in System Settings
		[true, "notRegistered", [true]], // missing
		[true, "notFound", [true]],
		[false, "enabled", [false]],
		[false, "requiresApproval", [false]],
		[false, "notRegistered", []],
		[false, "notFound", []],
	]) {
		test(`a launch with the choice ${launchAtLogin} and the status ${status} asks macOS ${JSON.stringify(asked)}`, async () => {
			save(CONFIG, { ...CONFIG_IN_USE, launchAtLogin });
			loginItem.status = status;
			const { ui } = await startSol();
			expect(switched()).toEqual(asked);
			expect(ui.opensAtLogin).toBe(loginItem.status === "enabled");
			expect(json(CONFIG).launchAtLogin).toBe(launchAtLogin);
			expect(toasts()).toEqual([]);
		});
	}

	test("a refusal at launch gives no toast; the choice stays and the switch is off", async () => {
		save(CONFIG, ON);
		loginItem.answer = { status: "notRegistered", error: "Not permitted" };
		for (let i = 0; i < 2; i++) {
			const { ui } = await startSol();
			expect(switched()).toEqual([true]);
			expect(ui.opensAtLogin).toBe(false);
			expect(toasts()).toEqual([]);
			expect(json(CONFIG).launchAtLogin).toBe(true);
		}
	});

	test("the switch always asks macOS, which may still want approval: Sol says so", async () => {
		save(CONFIG, ON);
		loginItem.status = "requiresApproval";
		loginItem.answer = { status: "requiresApproval", error: "Not permitted" };
		const { ui } = await startSol();
		ui.setLaunchAtLogin(true);
		await settle();
		expect(switched()).toEqual([true]);
		expect(toasts()).toEqual([expect.stringContaining("System Settings")]);

		loginItem.answer = null;
		ui.setLaunchAtLogin(false);
		await settle();
		expect(switched()).toEqual([true, false]);
		expect(toasts()).toHaveLength(1);
	});

	test("macOS refuses the switch: Sol says why and keeps the choice", async () => {
		save(CONFIG, CONFIG_IN_USE);
		const { ui } = await startSol();
		loginItem.answer = { status: "notRegistered", error: "Not permitted" };
		ui.setLaunchAtLogin(true);
		await settle();
		expect(ui.opensAtLogin).toBe(false);
		expect(toasts()).toEqual([expect.stringContaining("Not permitted")]);
		expect(json(CONFIG).launchAtLogin).toBe(true);
	});

	for (const [status, error] of [
		["requiresApproval", "Not permitted"],
		["requiresApproval", null],
		["enabled", "Not permitted"],
		["notRegistered", "Not permitted"],
	]) {
		for (const how of ["the switch", "an edit of config.json"]) {
			test(`${how} to off that macOS refuses gives a toast (${status}, ${error})`, async () => {
				save(CONFIG, ON);
				loginItem.status = "requiresApproval";
				const { ui } = await startSol();
				loginItem.answer = { status, error };
				if (how === "the switch") ui.setLaunchAtLogin(false);
				else {
					save(CONFIG, { ...ON, launchAtLogin: false });
					emit("onShow");
				}
				await settle();
				expect(switched()).toEqual([false]);
				expect(toasts()).toEqual([
					expect.stringMatching(
						error ? /switch off.*: Not permitted$/ : /switch off/,
					),
				]);
			});
		}
	}

	test("the switch pressed while a launch still asks for the status wins", async () => {
		save(CONFIG, ON);
		const { ui } = await startSol();
		loginItem.status = "notRegistered";
		ui.hydrate();
		ui.setLaunchAtLogin(false);
		await settle();
		expect(switched()).toEqual([true, false]);
	});

	describe("an edit of config.json", () => {
		const edit = async (config) => {
			save(CONFIG, config);
			emit("onShow");
			await settle();
		};

		test("of the choice is carried out", async () => {
			save(CONFIG, ON);
			await startSol();
			await edit({ ...ON, launchAtLogin: false });
			expect(switched()).toEqual([true, false]);
			expect(loginItem.status).toBe("notRegistered");
		});

		test("of the choice that macOS refuses gives a toast", async () => {
			save(CONFIG, CONFIG_IN_USE);
			await startSol();
			loginItem.answer = { status: "notRegistered", error: "Not permitted" };
			await edit(ON);
			expect(switched()).toEqual([true]);
			expect(toasts()).toEqual([expect.stringContaining("Not permitted")]);
		});

		test("of something else leaves the login item alone, as does Reload config", async () => {
			save(CONFIG, ON);
			const { ui } = await startSol();
			loginItem.status = "notRegistered";
			await edit({ ...ON, searchEngine: "bing" });
			ui.reloadJsonConfig();
			await settle();
			expect(ui.searchEngine).toBe("bing");
			expect(switched()).toEqual([true]); // the launch
		});
	});
});

describe("shortcuts of quick links that are deleted", () => {
	const UUID = "3f0c6b1e-8a52-4c1d-9e0f-1a2b3c4d5e6f";
	const NEW_ID = `${Date.now().toString(36)}-k3j9x0q2abc`;
	const KEPT = {
		lock: "command+1",
		emoji_picker: "",
		[SAFARI.url]: "command+2",
		"file:///Applications/Gone.app/": "command+3",
		"script-gone.sh": "command+4",
		"chrome:0a000000-0000-4000-8000-000000000001": "command+5",
		Docs_chrome_3: "command+6",
		"my-wiki": "command+7",
		0.7234501928374651: "command+0", // as Sol once made them for quick links
		"meetings-standup": "command+8", // reads as a time, but not one Sol made ids at
	};
	const config = (values) =>
		save(CONFIG, {
			...CONFIG_IN_USE,
			shortcuts: { ...KEPT, [UUID]: "command+8", [NEW_ID]: "command+9" },
			...values,
		});

	test("go at launch; those of anything else stay", async () => {
		config();
		const { ui } = await startSol();
		expect(inStore(ui, ["shortcuts"]).shortcuts).toEqual(KEPT);
		expect(json(CONFIG).shortcuts).toEqual(KEPT);
		expect(callsOf("updateHotkeys").at(-1)).toEqual([KEPT]);
	});

	test("stay while their link is there", async () => {
		const customItems = [UUID, NEW_ID].map((id) => ({ ...WIKI, id }));
		config({ customItems });
		const { ui } = await startSol();
		expect(ui.shortcuts).toHaveProperty([UUID], "command+8");
		expect(ui.shortcuts).toHaveProperty([NEW_ID], "command+9");
	});

	for (const [what, customItems] of [
		["one link can't be read", [WIKI, { ...WIKI, id: UUID, name: 7 }]],
		["the list isn't one", { links: [] }],
		["there is no list", undefined],
	]) {
		test(`stay if ${what}`, async () => {
			config({ customItems });
			const { ui } = await startSol();
			expect(ui.shortcuts).toHaveProperty([UUID], "command+8");
			expect(json(CONFIG).shortcuts).toHaveProperty([UUID], "command+8");
		});
	}

	describe("with the link open in the form", () => {
		const LINK = { ...WIKI, id: UUID };
		const TWIN = { ...LINK, name: "Twin" };
		/** Renames the first of the links in the form, saves it after an edit by hand, and launches. */
		const saveAfterEdit = async (customItems, edited) => {
			const shortcuts = { [UUID]: "command+8" };
			save(CONFIG, { ...CONFIG_IN_USE, shortcuts, customItems });
			const { ui } = await startSol();
			ui.openQuickLinkForm(ui.customItems[0]);
			ui.fillQuickLinkForm({ name: "Renamed" });
			emit("onHide");
			save(CONFIG, { ...json(CONFIG), customItems: edited });
			emit("onShow");
			ui.saveQuickLink();
			const next = await startSol();
			expect(inStore(next.ui, ["shortcuts"]).shortcuts).toEqual(shortcuts);
			return next.ui.customItems.find(({ id }) => id === UUID).name;
		};

		test("stay with it when an edit by hand took it away and the form brings it back", async () => {
			expect(await saveAfterEdit([LINK], [])).toBe("Renamed");
		});

		test("stay with it when that edit changed it and the form adds a copy", async () => {
			const changed = { ...LINK, alias: "tw" };
			expect(await saveAfterEdit([LINK], [changed])).toBe(LINK.name);
		});

		test("stay with the id when another link has that now", async () => {
			expect(await saveAfterEdit([LINK, TWIN], [TWIN])).toBe("Twin");
		});

		test("go when the link is deleted in Sol, also of two with the same id", async () => {
			config({ customItems: [LINK, TWIN] });
			const { ui } = await startSol();
			ui.openQuickLinkForm(ui.customItems[0]);
			ui.deleteCustomItem(UUID);
			expect(ui.quickLinkForm).toBeNull();
			const next = await startSol();
			expect(next.ui.customItems.map(({ name }) => name)).toEqual(["Twin"]);
			expect(inStore(next.ui, ["shortcuts"]).shortcuts).toEqual(KEPT);
		});
	});

	test("stay in a config.json that can't be read", async () => {
		config();
		const broken = files.get(CONFIG).slice(0, -5);
		files.set(CONFIG, broken);
		await startSol();
		expect(files.get(CONFIG)).toBe(broken);
	});
});
