// What Sol keeps between launches: the settings in config.json, which the user may edit by hand,
// and what Sol remembers by itself in state.json.

import { v5 as uuidv5 } from "uuid";
import {
	type EmojiSkinTone,
	emojiSkinToneOptions,
} from "../lib/emojiSkinTones";
import type { Item } from "../lib/item";
import { withoutDeletedLinks } from "../lib/quickLink";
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
	parseText,
	readText,
	writeJsonFile,
} from "./config";

/**
 * The value as Sol uses it, or undefined if it has the wrong type. It calls `drop` if it leaves out
 * an entry of the wrong type.
 */
type Parser<T> = (value: unknown, drop: () => void) => T | undefined;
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
	(value, drop) => {
		if (!Array.isArray(value)) return undefined;
		const entries = value.filter(isEntry);
		if (entries.length < value.length) drop();
		return entries;
	};
const recordOf =
	<T, Entry>(
		isEntry: (value: unknown) => value is Entry,
		read: (value: Record<string, Entry>) => T,
	): Parser<T> =>
	(value, drop) => {
		if (!isRecord(value)) return undefined;
		const all = Object.entries(value);
		const entries = all.filter((entry): entry is [string, Entry] =>
			isEntry(entry[1]),
		);
		if (entries.length < all.length) drop();
		return read(Object.fromEntries(entries));
	};

const isText = (value: unknown): value is string => typeof value === "string";
const isList = (value: unknown): value is any[] => Array.isArray(value);
/** What reads these numbers skips what isn't one. */
const isAnything = (_value: unknown): _value is any => true;
/** What the search reads from an item must be text; the rest can't stop Sol. */
const isItem = (value: unknown): value is Item =>
	isRecord(value) &&
	[value.name, value.localizedName, value.alias, value.text].every(
		(part) => part == null || isText(part),
	);
const items = listOf(isItem);

/**
 * Old quick links, and those added by hand, may have no id, or the one of a link before them. A new
 * one comes from what is in them, so it is the same at every load until Sol writes it.
 */
function withIds(links?: Item[]) {
	const ids = new Set(links?.map(({ id }) => id));
	const kept = new Set<string>();
	return links?.map((link) => {
		if (link.id && !kept.has(link.id)) {
			kept.add(link.id);
			return link;
		}
		let id = uuidv5(JSON.stringify(link), uuidv5.URL);
		while (ids.has(id)) id = uuidv5(id, uuidv5.URL); // the same link twice
		ids.add(id);
		return { ...link, id };
	});
}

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

/** A language to translate to; an empty one is the default. */
const language = (fallback: string) =>
	setting(fallback, (value, drop) =>
		value === "" ? fallback : text(value, drop),
	);

/** Every saved value of the UI store: its file, its default and how it is read. */
const UI_VALUES = {
	firstTranslationLanguage: language("en"),
	secondTranslationLanguage: language("de"),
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
		recordOf(isText, (shortcuts) =>
			normalizeShortcutMap(withoutRemovedCommands(shortcuts)),
		),
	),
	showInAppBrowserBookMarks: setting(true, flag),
	hasDismissedGettingStarted: setting(false, flag),
	customItems: setting<Item[]>([], (value, drop) =>
		withIds(items(value, drop)),
	),
	disabledItemIds: setting<string[]>([], listOf(isText)),

	frequencies: memory<Record<string, number>>(
		{},
		recordOf(isAnything, rescaleCounts),
	),
	selectionTimestamps: memory<Record<string, number>>(
		{},
		recordOf(isAnything, (times) => times),
	),
	// The last 10 per item
	openingTimestamps: memory<Record<string, number[]>>(
		{},
		recordOf(isList, readOpeningTimestamps),
	),
	history: memory<string[]>([], (value, drop) => {
		const searches = listOf(isText)(value, drop);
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
	// The choice macOS last carried out, so Sol asks once and not again when the user switches it off
	// in System Settings; null: none yet, or the last try failed
	appliedLaunchAtLogin: memory<boolean | null>(null, flag),
	// The last known ones, so the search works before the first scan finishes
	apps: memory<Item[]>([], (value, drop) =>
		items(value, drop)?.map((app) => ({ ...app, isRunning: false })),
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
	emoji: memory<SavedEmoji>({}, (emoji) =>
		isRecord(emoji) &&
		(emoji.frequentlyUsedEmojis == null || isRecord(emoji.frequentlyUsedEmojis))
			? emoji
			: undefined,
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

// What Sol compares with to see who changed what. By file, its text as Sol last read or wrote it;
// none if it holds edits by hand that Sol hasn't loaded.
const lastText = new Map<FileName, string>();
// By key, as JSON: the value in the file then,
const inFile = new Map<Key, string>();
// the value Sol started from: what it loaded or last saved,
const started = new Map<Key, string>();
// and the value Sol has now.
const latest = new Map<Key, string>();
/** The emoji store's part of the last load; null if there was nothing to take over. */
let loadedEmoji: SavedEmoji | null = null;

let isLoaded = false;
/** After a load because Sol opened: nothing is written until something changes in Sol. */
let waitsForChange = false;

/** What the user has been told, to say it once and not at every save. */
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
	const text = readText(file);
	const contents = parseText(text);
	if (contents !== "unreadable") return { text, contents };

	const copy = keepCopy(file);
	if (file === "state.json" && copy) {
		problems.push(
			`${file} can't be read. Sol starts a new one; the old one is now ${copy}.`,
		);
		return { text, contents: "missing" as const };
	}
	problems.push(
		`${file} can't be read, so Sol saves nothing in it until it is repaired.${
			copy ? `\nThere is a copy in ${copy}.` : ""
		}`,
	);
	return { text, contents };
}

const cantWrite = (file: FileName) =>
	`${file} can't be written, so Sol's changes aren't saved.`;

function write(file: FileName, contents: Contents) {
	const text = writeJsonFile(file, contents);
	if (text === null) return false;
	lastText.set(file, text);
	told.delete(cantWrite(file)); // that's over
	return true;
}

/** Whether a file is not as Sol last read or wrote it. */
export const filesChanged = () =>
	FILES.some((file) => readText(file) !== lastText.get(file));

/**
 * Sol once kept everything in config.json: what belongs in state.json moves there. What state.json
 * has wins; if that drops another value, only after a copy of config.json.
 */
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
	const newer = isRecord(state) ? state : {};
	const all = { ...moved, ...newer };
	const isDropping = old.some(
		(key) =>
			key in newer && JSON.stringify(newer[key]) !== JSON.stringify(moved[key]),
	);
	if (isDropping && !keepCopy("config.json")) return { config, state: all };
	if (!write("state.json", all)) return { config, state: all };
	write("config.json", settings);
	return { config: settings, state: all };
}

/**
 * Reads both files. A value that isn't set gets its default, and so does one of the wrong type,
 * after a copy of the file. What a file that isn't there or can't be read would hold comes from
 * `current`; without it, at launch, those are the defaults too. `isAsked`: tell the user about
 * every problem, also those already told. Not asked: Sol opened, which by itself writes nothing
 * but such a move.
 */
export function loadSaved(current?: SavedUI, isAsked = true) {
	isLoaded = true;
	waitsForChange = !isAsked;
	if (isAsked) told.clear();
	loadedEmoji = current ? null : {};
	if (!current) {
		started.clear();
		latest.clear();
	}
	const problems: string[] = [];
	const files = { "config.json": openFile("config.json", problems) } as Record<
		FileName,
		ReturnType<typeof openFile>
	>;
	files["state.json"] = openFile("state.json", problems);
	for (const file of FILES) lastText.set(file, files[file].text);
	const { config, state } = moveOldState(
		files["config.json"].contents,
		files["state.json"].contents,
	);
	const values: Record<string, unknown> = { ...(current ?? savedDefaults) };

	for (const file of FILES) {
		const contents = file === "config.json" ? config : state;
		for (const key of keysOf(file)) inFile.delete(key);
		if (!isRecord(contents)) continue;

		const wrong: Key[] = [];
		const incomplete: Key[] = [];
		for (const key of keysOf(file)) {
			const { fallback, parse } = VALUES[key];
			const value = contents[key];
			const parsed =
				value == null
					? fallback
					: parse(value, () => {
							if (!incomplete.includes(key)) incomplete.push(key);
						});
			if (parsed === undefined) wrong.push(key);
			values[key] = parsed === undefined ? fallback : parsed;
			started.delete(key); // the first save tells
			if (value !== undefined) inFile.set(key, JSON.stringify(value));
		}
		if (file === "state.json") loadedEmoji = values.emoji as SavedEmoji;

		const lost = [...wrong, ...incomplete];
		// Only with the whole list of links is one that isn't in it deleted.
		if (Array.isArray(contents.customItems) && !lost.includes("customItems")) {
			values.shortcuts = withoutDeletedLinks(
				values.shortcuts as SavedUI["shortcuts"],
				values.customItems as Item[],
			);
		}
		if (lost.length === 0) {
			for (const problem of told) {
				if (problem.startsWith(file)) told.delete(problem); // that's over
			}
			continue;
		}
		const copy = keepCopy(file);
		problems.push(
			[
				...(wrong.length > 0
					? [
							`${file}: Sol can't use what it has for ${wrong.join(", ")}, and uses the default.`,
						]
					: []),
				...(incomplete.length > 0
					? [
							`${file}: Sol leaves out the entries it can't use in ${incomplete.join(", ")}.`,
						]
					: []),
				...(copy ? [`The file as it was is in ${copy}.`] : []),
			].join("\n"),
		);
		// Without a copy they stay in the file, as something `save` hasn't seen.
		if (!copy) for (const key of lost) inFile.delete(key);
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

/** What the last load found for the emoji store; null if it must keep what it has. */
export const savedEmoji = () => loadedEmoji;

/**
 * Writes what changed in Sol, given as JSON by key. The rest of the file stays as it is on disk. If
 * a value was changed there too, Sol's is saved, after a copy of the file.
 */
export function save(file: FileName, json: Partial<Record<Key, string>>) {
	// Before that, defaults would replace what is in the files.
	if (!isLoaded) throw new Error(`${file} must be loaded before it is saved`);

	const mine = Object.entries(json) as [Key, string][];
	for (const [key, value] of mine) {
		latest.set(key, value);
		if (!started.has(key)) started.set(key, value);
	}
	if (mine.every(([key, value]) => value === inFile.get(key))) return;
	if (
		waitsForChange &&
		mine.every(([key, value]) => value === started.get(key))
	) {
		return;
	}

	const problems: string[] = [];
	const { text, contents } = openFile(file, problems);
	if (contents !== "unreadable") {
		const isMissing = contents === "missing";
		const values: Contents = isMissing ? {} : { ...contents };
		const { changes, clash } = isMissing
			? { changes: [...latest].filter(([key]) => VALUES[key].file === file) }
			: changesFor(file, values, mine, problems);
		for (const [key, value] of changes) values[key] = JSON.parse(value);

		const isAsLoaded = text === lastText.get(file);
		if (changes.length > 0) {
			if (write(file, values)) {
				for (const [key, value] of changes) {
					inFile.set(key, value);
					started.set(key, value);
				}
				// It also has what was changed by hand: the next time Sol opens, it loads that.
				if (!isAsLoaded && !isMissing) lastText.delete(file);
				if (clash) problems.push(clash);
			} else {
				problems.push(cantWrite(file));
			}
		}
	}
	tell(problems);
}

/**
 * Which of Sol's values must go into the file, which now holds `values`, and what to tell once they
 * are in it.
 */
function changesFor(
	file: FileName,
	values: Contents,
	mine: [Key, string][],
	problems: string[],
): { changes: [Key, string][]; clash?: string } {
	const changes: [Key, string][] = [];
	const clashes: [Key, string][] = [];
	for (const [key, value] of mine) {
		const now =
			values[key] === undefined ? undefined : JSON.stringify(values[key]);
		if (value === inFile.get(key) || value === now) continue;
		if (now === undefined || now === inFile.get(key)) {
			changes.push([key, value]);
		} else if (value !== started.get(key)) {
			clashes.push([key, value]);
		} // else only the file changed
	}
	if (clashes.length === 0) return { changes };

	const names = clashes.map(([key]) => key).join(", ");
	const copy = keepCopy(file);
	if (!copy) {
		problems.push(
			`${file} was changed outside Sol and can't be copied, so Sol didn't save ${names}.`,
		);
		return { changes };
	}
	return {
		changes: [...changes, ...clashes],
		clash: `${file} was changed outside Sol, and so was ${names} in Sol. Sol's is saved; the file as it was is in ${copy}.`,
	};
}
