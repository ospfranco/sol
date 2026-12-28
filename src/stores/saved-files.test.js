// What Sol does with config.json and state.json: loading, saving, and never losing what the user
// has in them.

import { beforeEach, describe, expect, test } from "bun:test";
import {
	applications,
	CONFIG,
	calls,
	callsOf,
	emit,
	files,
	STATE,
	settle,
	startSol,
	writes,
} from "./stores.harness";

const json = (path) => JSON.parse(files.get(path));
const save = (path, contents) => files.set(path, JSON.stringify(contents));
/** The copies Sol made of `config` or `state`, by their text. */
const copies = (name) =>
	[...files]
		.filter(([path]) => path.startsWith(`/config/${name}.backup-`))
		.map(([, text]) => text);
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
			isRunning: true,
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
	applications.length = 0;
	applications.push(SAFARI);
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
		const { ui, emoji } = await startSol();
		expect(inStore(ui, Object.keys(CONFIG_IN_USE))).toEqual(CONFIG_IN_USE);
		const { apps, emoji: savedEmoji, ...state } = STATE_IN_USE;
		expect(inStore(ui, Object.keys(state))).toEqual(state);
		expect(inStore(ui, ["apps"])).toEqual({ apps });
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
		expect(copies("config")).toEqual([]);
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

	test("once repaired, config.json loads with Reload Config and is saved again", async () => {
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

	test("Reload Config with a mistake in the file keeps the settings, and says so", async () => {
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
		shortcuts: { lock: null },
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
		// Whether apps run is not kept from the last time, so the scan may save state.json.
		expect(writes).not.toContain(CONFIG);
		writes.length = 0;
		emit("onShow");
		await settle();
		emit("onHide");
		emit("onShow");
		await settle();
		expect(writes).toEqual([]);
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

	test("a hand edit survives opening the panel, and Reload Config takes it", async () => {
		const { ui } = await startInUse();
		const edited = {
			...CONFIG_IN_USE,
			globalShortcut: "command",
			hasDismissedGettingStarted: false,
			customItems: [WIKI, { name: "By hand", text: "https://example.com" }],
		};
		save(CONFIG, edited);
		const text = files.get(CONFIG);
		emit("onShow");
		await settle();
		emit("onHide");
		ui.addToHistory("something else");
		expect(files.get(CONFIG)).toBe(text);

		calls.length = 0;
		await ui.reloadJsonConfig();
		expect(ui.globalShortcut).toBe("command");
		expect(ui.hasDismissedGettingStarted).toBe(false);
		expect(ui.customItems.map(({ name }) => name)).toEqual(["Wiki", "By hand"]);
		expect(ui.customItems[1].id).toBeTruthy();
		expect(callsOf("setGlobalShortcut")).toEqual([["command"]]);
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

	test("Reload Config without the file changes nothing", async () => {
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
