// Fork: how the main list finds and orders its items (docs/fork/specs/04-frecency-fuzzy-ranking.md).
// Pure: the caller passes the items, the usage data and the time.
//
// Strong matches (exact, prefix, word start, initials) come before loose ones (letters in
// order). Within each group: frecency, then the kind of match, then the alphabet.

import type { Item } from "./item";

export type SearchableItem = Pick<
	Item,
	"id" | "name" | "localizedName" | "alias"
>;

/** What is persisted about openings, by item id. */
export interface UsageData {
	/** Openings in total, scaled down at times (rescaleCounts). Very old data has item names as keys. */
	frequencies: Record<string, number>;
	/** The last opening. */
	selectionTimestamps: Record<string, number>;
	/** The last 10 openings, oldest first. Absent for an item not opened since spec 4. */
	openingTimestamps: Record<string, number[]>;
}

export interface Usage {
	count: number;
	/** Timestamps of the last openings, oldest first; empty when never opened. */
	openings: number[];
}

interface SearchField {
	/** Lower-case, without accents; symbols included. */
	plain: string;
	/** The words with one space in between. */
	text: string;
	words: string[];
	/** The words without spaces. */
	letters: string;
	initials: string;
}

/** An item with what the matching needs, prepared once per list instead of per keystroke. */
export interface SearchEntry<T> {
	item: T;
	fields: SearchField[];
	/** Position in the alphabetical list. */
	order: number;
}

const DAY = 24 * 60 * 60 * 1000;
const KEPT_OPENINGS = 10;
const MAX_COUNT = 100;

/** An opening's score by its age in days, at most. */
const AGE_SCORES = [
	[4, 100],
	[14, 70],
	[31, 50],
	[90, 30],
] as const;
const OLDER_SCORE = 10;

// How well an item matches: lower is better. A loose match adds the length of the text its
// letters are spread over.
const EXACT = 0;
const PREFIX = 1;
const WORD_START = 2;
const INITIALS = 3;
const LOOSE = 4;
const NO_MATCH = Number.POSITIVE_INFINITY;

const isNumber = (value: unknown): value is number =>
	typeof value === "number" && Number.isFinite(value);

// Left out without splitting a word: accents (after NFD), apostrophes, invisible marks and
// emoji variation selectors.
const IGNORED =
	/[\u0300-\u036f\ufe00-\ufe0f'‘’ʻʼ\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
// Letters and digits, in any script; everything else separates words. `+` and `#` stay with the
// word before them, also when more follows (C++, C#, C++20).
const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*[+#]*/gu;

function toField(value: string): SearchField {
	const plain = value
		.toLowerCase()
		.normalize("NFD")
		.replace(IGNORED, "")
		.replace(/\s+/g, " ")
		.trim();
	const words: string[] = plain.match(WORD) ?? [];
	return {
		plain,
		text: words.join(" "),
		words,
		letters: words.join(""),
		initials: words.map((word) => [...word][0]).join(""),
	};
}

/** Apps get their initials as alias (`updateApps`), which would make those an exact match. */
function isOwnInitials(alias: SearchField, name: string) {
	const initials = name.split(" ").map((word) => word.charAt(0));
	return alias.letters === toField(initials.join("")).letters;
}

function toFields({ name, localizedName, alias }: SearchableItem) {
	const fields: SearchField[] = [];
	if (name) fields.push(toField(name));
	if (localizedName && localizedName !== name) {
		fields.push(toField(localizedName));
	}
	if (alias) {
		const field = toField(alias);
		if (!isOwnInitials(field, name ?? "")) fields.push(field);
	}
	return fields;
}

export function prepareItems<T extends SearchableItem>(
	items: readonly T[],
): SearchEntry<T>[] {
	// By the plain text: localeCompare takes most of the time here on Hermes.
	return items
		.map((item) => ({ item, fields: toFields(item), order: 0 }))
		.sort((left, right) => {
			const a = left.fields[0]?.text ?? "";
			const b = right.fields[0]?.text ?? "";
			return a < b ? -1 : a > b ? 1 : 0;
		})
		.map((entry, order) => ({ ...entry, order }));
}

/** The length of the shortest part of `text` that has the letters in order. */
function shortestSpan(text: string, letters: string) {
	if (text.includes(letters)) return letters.length;

	const [first, ...rest] = letters; // whole characters, also outside the BMP
	let shortest = NO_MATCH;
	let start = text.indexOf(first);
	while (start !== -1) {
		let end = start;
		for (const letter of rest) {
			end = text.indexOf(letter, end + 1);
			if (end === -1) break;
		}
		if (end === -1) break; // then not from a later start either
		shortest = Math.min(shortest, end - start + 1);
		start = text.indexOf(first, start + 1);
	}
	return shortest;
}

/** For a query without letters or digits (an emoji, say): the name has it as typed. */
function matchSymbols({ plain }: SearchField, symbols: string) {
	if (plain === symbols) return EXACT;
	if (plain.startsWith(symbols)) return PREFIX;
	if (plain.includes(` ${symbols}`)) return WORD_START;
	return plain.includes(symbols) ? LOOSE + symbols.length : NO_MATCH;
}

function matchField(field: SearchField, query: SearchField) {
	if (query.words.length === 0) return matchSymbols(field, query.plain);

	if (field.text === query.text) return EXACT;
	if (field.text.startsWith(query.text)) return PREFIX;
	if (query.words.length === 1) {
		// "wifi" for "Wi-Fi"
		if (field.letters === query.text) return EXACT;
		if (field.letters.startsWith(query.text)) return PREFIX;
	}
	if (
		query.words.every((start) =>
			field.words.some((word) => word.startsWith(start)),
		)
	) {
		return WORD_START;
	}
	if (
		query.words.length === 1 &&
		query.text.length > 1 &&
		field.initials.startsWith(query.text)
	) {
		return INITIALS;
	}
	return LOOSE + shortestSpan(field.letters, query.letters);
}

/**
 * An item's usage. Openings from before their times were kept (spec 4) all count as made at the
 * last one.
 */
export function getUsage(
	{ id, name }: Pick<Item, "id" | "name">,
	{ frequencies, selectionTimestamps, openingTimestamps }: UsageData,
): Usage {
	const kept = openingTimestamps[id];
	const last = selectionTimestamps[id];
	const hasKept = Array.isArray(kept) && kept.length > 0;

	// Never fewer than the openings known by their time: scaling makes counts smaller, and used
	// to round them down, to 0 at worst.
	const known = hasKept ? kept.length : isNumber(last) ? 1 : 0;
	const stored = [frequencies[id], frequencies[name]].find(isNumber) ?? 0;
	const count = Math.max(stored, known);

	if (hasKept) return { count, openings: kept };
	return {
		count,
		openings: Array(Math.min(Math.ceil(count), KEPT_OPENINGS)).fill(
			isNumber(last) ? last : 0, // unknown: long ago
		),
	};
}

export function addOpening({ count, openings }: Usage, now: number): Usage {
	return {
		count: count + 1,
		openings: [...openings, now].slice(-KEPT_OPENINGS),
	};
}

/** How often and how recently an item was opened; 0 when never. */
export function getFrecency({ count, openings }: Usage, now: number) {
	if (openings.length === 0) return 0;

	let total = 0;
	for (const opening of openings) {
		const days = (now - opening) / DAY;
		total += AGE_SCORES.find(([limit]) => days <= limit)?.[1] ?? OLDER_SCORE;
	}
	return (count * total) / openings.length;
}

/** The items the query finds, best first; all of them, most used first, without a query. */
export function rankItems<T extends SearchableItem>(
	entries: readonly SearchEntry<T>[],
	rawQuery: string,
	usage: UsageData,
	now: number,
): T[] {
	const query = toField(rawQuery);
	if (rawQuery && !query.plain) return []; // only spaces

	const ranked: { entry: SearchEntry<T>; match: number; frecency: number }[] =
		[];
	for (const entry of entries) {
		let match = rawQuery ? NO_MATCH : EXACT;
		if (rawQuery) {
			for (const field of entry.fields) {
				match = Math.min(match, matchField(field, query));
			}
		}
		if (match === NO_MATCH) continue;
		const frecency = getFrecency(getUsage(entry.item, usage), now);
		ranked.push({ entry, match, frecency });
	}

	return ranked
		.sort(
			(left, right) =>
				Number(left.match >= LOOSE) - Number(right.match >= LOOSE) ||
				right.frecency - left.frecency ||
				left.match - right.match ||
				left.entry.order - right.entry.order,
		)
		.map(({ entry }) => entry.item);
}

/**
 * Persisted counts, scaled down to at most 100. Not rounded: this runs at every launch, and
 * rounding down each time would keep a small count from ever growing.
 */
export function rescaleCounts(counts: Record<string, number>) {
	const max = Math.max(...Object.values(counts).filter(isNumber));
	if (max <= MAX_COUNT) return counts;

	return Object.fromEntries(
		Object.entries(counts).map(([key, count]) => [
			key,
			isNumber(count) ? (count / max) * MAX_COUNT : count,
		]),
	);
}

/** Persisted `openingTimestamps`, without what isn't a list of times. */
export function readOpeningTimestamps(
	value: unknown,
): UsageData["openingTimestamps"] {
	if (value == null || typeof value !== "object") return {};

	const result: UsageData["openingTimestamps"] = {};
	for (const [id, openings] of Object.entries(value)) {
		if (!Array.isArray(openings)) continue;
		const kept = openings.filter(isNumber).slice(-KEPT_OPENINGS);
		if (kept.length > 0) result[id] = kept;
	}
	return result;
}
