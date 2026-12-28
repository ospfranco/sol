// What Sol keeps between launches: the settings in config.json, which the user may edit by hand,
// and what Sol remembers by itself in state.json.

import {
	type EmojiSkinTone,
	emojiSkinToneOptions,
} from "../lib/emojiSkinTones";
import type { Item } from "../lib/item";
import { withoutRemovedCommands } from "../lib/removedCommands";
import type { SearchEngine } from "../lib/searchEngines";
import { lastSearches } from "../lib/searchHistory";
import { readOpeningTimestamps, rescaleCounts } from "../lib/searchRanking";
import { defaultShortcuts, normalizeShortcutMap } from "../lib/shortcuts";
import { solNative } from "../lib/SolNative";
import {
	type Contents,
	type FileName,
	isRecord,
	keepCopy,
	readJsonFile,
	writeJsonFile,
} from "./config";

/** The value as Sol uses it, or undefined if it has the wrong type. */
type Parser<T> = (value: unknown) => T | undefined;
type Saved<T> = { file: FileName; fallback: T; parse: Parser<T> };

const text: Parser<string> = (value) =>
	typeof value === "string" ? value : undefined;
const flag: Parser<boolean> = (value) =>
	typeof value === "boolean" ? value : undefined;
const oneOf =
	<T extends string>(...options: T[]): Parser<T> =>
	(value) =>
		options.find((option) => option === value);
const listOf =
	<T>(isEntry: (value: unknown) => value is T): Parser<T[]> =>
	(value) =>
		Array.isArray(value) && value.every(isEntry) ? value : undefined;
const recordOf =
	<T>(read: (value: Record<string, any>) => T | undefined): Parser<T> =>
	(value) =>
		isRecord(value) ? read(value) : undefined;

const isText = (value: unknown): value is string => typeof value === "string";
/** What the search reads from an item must be text; the rest can't stop Sol. */
const isItem = (value: unknown): value is Item =>
	isRecord(value) &&
	[value.name, value.localizedName, value.alias, value.text].every(
		(part) => part == null || isText(part),
	);
const items = listOf(isItem);

const setting = <T>(fallback: T, parse: Parser<T>): Saved<T> => ({
	file: "config.json",
	fallback,
	parse,
});
const memory = <T>(fallback: T, parse: Parser<T>): Saved<T> => ({
	file: "state.json",
	fallback,
	parse,
});

/** Every saved value of the UI store: its file, its default and how it is read. */
const UI_VALUES = {
	firstTranslationLanguage: setting("en", text),
	secondTranslationLanguage: setting("de", text),
	thirdTranslationLanguage: setting<string | null>(null, text),
	globalShortcut: setting<"command" | "option" | "control">(
		"option",
		oneOf("command", "option", "control"),
	),
	showWindowOn: setting<"screenWithFrontmost" | "screenWithCursor">(
		"screenWithFrontmost",
		oneOf("screenWithFrontmost", "screenWithCursor"),
	),
	launchAtLogin: setting(true, flag),
	searchEngine: setting<SearchEngine>(
		"google",
		oneOf("google", "bing", "duckduckgo", "perplexity", "custom"),
	),
	emojiSkinTone: setting<EmojiSkinTone>(
		"default",
		oneOf(...emojiSkinToneOptions.map(({ value }) => value)),
	),
	customSearchUrl: setting("https://google.com/search?q=%s", text),
	shortcuts: setting<Record<string, string>>(
		defaultShortcuts,
		recordOf((shortcuts) =>
			Object.values(shortcuts).every(isText)
				? normalizeShortcutMap(withoutRemovedCommands(shortcuts))
				: undefined,
		),
	),
	showInAppBrowserBookMarks: setting(true, flag),
	hasDismissedGettingStarted: setting(false, flag),
	customItems: setting<Item[]>([], (value) =>
		// Old ones, and those added by hand, may have no id.
		items(value)?.map((item) =>
			item.id ? item : { ...item, id: Math.random().toString() },
		),
	),
	disabledItemIds: setting<string[]>([], listOf(isText)),

	frequencies: memory<Record<string, number>>({}, recordOf(rescaleCounts)),
	selectionTimestamps: memory<Record<string, number>>(
		{},
		recordOf((times) => times),
	),
	// The last 10 per item
	openingTimestamps: memory<Record<string, number[]>>(
		{},
		recordOf(readOpeningTimestamps),
	),
	history: memory<string[]>([], (value) => {
		const searches = listOf(isText)(value);
		return searches && lastSearches(searches);
	}),
	onboardingStep: memory<OnboardingStep>(
		"v1_start",
		oneOf(
			"v1_start",
			"v1_shortcut",
			"v1_quick_actions",
			"v1_skipped",
			"v1_completed",
		),
	),
	// The last known ones, so the search works before the first scan finishes
	apps: memory<Item[]>([], (value) =>
		items(value)?.map((app) => ({ ...app, isRunning: false })),
	),
};

type UIKey = keyof typeof UI_VALUES;
export type SavedUI = {
	[Key in UIKey]: (typeof UI_VALUES)[Key] extends Saved<infer T> ? T : never;
};
type SavedEmoji = { frequentlyUsedEmojis?: Contents };

/** All of them: the UI store's, and the emoji store's own. */
const VALUES: Record<UIKey | "emoji", Saved<unknown>> = {
	...UI_VALUES,
	emoji: memory<SavedEmoji>(
		{},
		recordOf((emoji) =>
			emoji.frequentlyUsedEmojis == null || isRecord(emoji.frequentlyUsedEmojis)
				? emoji
				: undefined,
		),
	),
};
type Key = keyof typeof VALUES;

const FILES: FileName[] = ["state.json", "config.json"];
const keysOf = (file: FileName) =>
	(Object.keys(VALUES) as Key[]).filter((key) => VALUES[key].file === file);
/** The UI store's keys, by the file they are in. */
export const UI_KEYS = FILES.map((file) => ({
	file,
	keys: keysOf(file).filter((key): key is UIKey => key !== "emoji"),
}));

export const savedDefaults = Object.fromEntries(
	Object.entries(UI_VALUES).map(([key, { fallback }]) => [key, fallback]),
) as SavedUI;

/**
 * Each value as JSON, as Sol last read or wrote it; only what differs from this is written. For a
 * config.json that can't be read, what Sol uses instead: that must never end up in the file.
 */
const known = new Map<Key, string>();
let loaded = false;
/** What the user has been told since the last load, to say it once and not at every save. */
const told = new Set<string>();

function tell(problems: string[]) {
	const news = problems.filter((problem) => !told.has(problem));
	if (news.length === 0) return;
	for (const problem of news) told.add(problem);
	solNative.showToast(news.join("\n"), "error", 10);
}

/**
 * Reads a file that Sol may write next. One that can't be read is copied first. It stays
 * `unreadable`, which means hands off, if there is no copy, and config.json always: that one is the
 * user's to repair.
 */
function openFile(file: FileName, problems: string[]) {
	const contents = readJsonFile(file);
	if (contents !== "unreadable") return contents;

	const copy = keepCopy(file);
	if (file === "state.json" && copy) {
		problems.push(
			`${file} can't be read. Sol starts a new one; the old one is now ${copy}.`,
		);
		return "missing";
	}
	problems.push(
		`${file} can't be read, so Sol saves nothing in it until it is repaired.`,
		...(copy ? [`There is a copy in ${copy}.`] : []),
	);
	return contents;
}

/** Sol once kept everything in config.json: what belongs in state.json moves there. */
function moveOldState(
	config: Contents | "missing" | "unreadable",
	state: Contents | "missing" | "unreadable",
) {
	const old = isRecord(config)
		? keysOf("state.json").filter((key) => key in config)
		: [];
	if (!isRecord(config) || state === "unreadable" || old.length === 0) {
		return { config, state };
	}

	const settings = { ...config };
	const moved: Contents = {};
	for (const key of old) {
		moved[key] = config[key];
		delete settings[key];
	}
	const all = { ...moved, ...(isRecord(state) ? state : {}) };
	if (!writeJsonFile("state.json", all)) return { config, state: all };
	writeJsonFile("config.json", settings);
	return { config: settings, state: all };
}

/**
 * Reads both files. A value that isn't set gets its default, and so does one of the wrong type,
 * after a copy of the file. What a file that isn't there or can't be read would hold comes from
 * `current`; without it, at launch, those are the defaults too.
 */
export function loadSaved(current?: SavedUI) {
	loaded = true;
	told.clear();
	if (!current) known.clear();
	const problems: string[] = [];
	const { config, state } = moveOldState(
		openFile("config.json", problems),
		openFile("state.json", problems),
	);
	const values: Record<string, unknown> = { ...(current ?? savedDefaults) };

	for (const file of FILES) {
		const contents = file === "config.json" ? config : state;
		if (!isRecord(contents)) {
			for (const key of keysOf(file)) {
				if (key === "emoji") continue; // its store has it
				if (contents === "missing") known.delete(key);
				else known.set(key, JSON.stringify(values[key]));
			}
			continue;
		}

		const wrong: Key[] = [];
		for (const key of keysOf(file)) {
			const { fallback, parse } = VALUES[key];
			const value = contents[key];
			const parsed = value == null ? fallback : parse(value);
			if (parsed === undefined) wrong.push(key);
			values[key] = parsed === undefined ? fallback : parsed;
			if (value === undefined) known.delete(key);
			else known.set(key, JSON.stringify(value));
		}
		if (wrong.length > 0) {
			const copy = keepCopy(file);
			problems.push(
				`${file}: Sol can't use what it has for ${wrong.join(", ")}, and uses the default.`,
				...(copy ? [`The file as it was is in ${copy}.`] : []),
			);
			// Without a copy the value stays in the file until it is changed in Sol.
			if (!copy) {
				for (const key of wrong) known.set(key, JSON.stringify(values[key]));
			}
		}
	}
	tell(problems);

	delete values.emoji; // savedEmoji
	const has = (contents: typeof config, file: FileName) =>
		isRecord(contents) &&
		keysOf(file).some((key) => contents[key] !== undefined);
	const isConfigReadable = config !== "unreadable";
	const hasSettings = !isConfigReadable || has(config, "config.json");
	return {
		values: values as SavedUI,
		isConfigReadable,
		hasSettings,
		isFirstLaunch: !hasSettings && !has(state, "state.json"),
	};
}

/** What the last load found for the emoji store. */
export function savedEmoji(): SavedEmoji {
	const value = JSON.parse(known.get("emoji") ?? "{}");
	return (VALUES.emoji.parse(value) as SavedEmoji | undefined) ?? {};
}

/**
 * Writes what differs from what Sol last read or wrote, given as JSON by key. The rest of the file
 * stays as it is on disk, so edits by hand survive.
 */
export function save(file: FileName, json: Partial<Record<Key, string>>) {
	// Before that, everything would look changed, and defaults would replace what is in the files.
	if (!loaded) throw new Error(`${file} must be loaded before it is saved`);

	const keys = Object.keys(json) as Key[];
	const changed = keys.filter((key) => json[key] !== known.get(key));
	if (changed.length === 0) return;

	const problems: string[] = [];
	const contents = openFile(file, problems);
	tell(problems);
	if (contents === "unreadable") return;

	const values: Contents = contents === "missing" ? {} : { ...contents };
	const all = contents === "missing" ? keysOf(file) : changed;
	for (const key of all) {
		const value = json[key] ?? known.get(key);
		if (value !== undefined) values[key] = JSON.parse(value);
	}
	if (!writeJsonFile(file, values)) return;
	for (const key of changed) known.set(key, json[key] as string);
}
