import { solNative } from "lib/SolNative";
import { autorun, makeAutoObservable, runInAction, toJS } from "mobx";
import { Clipboard, Platform } from "react-native";
import type { IRootStore } from "store";
import {
	getDisplayedEmoji,
	getVisibleEmojiFavorites,
	isEmojiSupported,
	normalizePersistedFrequentlyUsedEmojis,
	recordEmojiUse,
	serializeFrequentlyUsedEmojis,
} from "../lib/emojiCompatibility";
import { createEmojiIndex } from "../lib/emojiIndex";
import { searchEmojis } from "../lib/emojiSearch";
import { applyEmojiSkinTone } from "../lib/emojiSkinTones";
import { emojis as rawEmojis_ } from "../lib/emojis";
import { slackShortcodes } from "../lib/slackShortcodes";
import { extraSymbols } from "../lib/symbols";
import { readPersistedStore, writePersistedStore } from "./persisted-config";

export interface Emoji {
	emoji: string;
	description: string;
	category: string;
	aliases: string[];
	tags: string[];
	shortcodes: readonly string[]; // Fork: Slack's, the main one first; none for a symbol
	macos_version?: string;
}

type DisplayEmoji = Emoji & {
	baseEmoji: string;
	matchedShortcode?: string; // Fork: the one the search matched
};

type EnterModifiers = { meta?: boolean; alt?: boolean }; // Fork

// Validity uses the full catalog; only the supported subset is selectable.
const knownEmojis: Emoji[] = [
	...rawEmojis_.map((entry) => ({
		...entry,
		shortcodes: slackShortcodes[entry.emoji] ?? entry.aliases,
	})),
	...extraSymbols.map((entry) => ({ ...entry, shortcodes: [] })),
];
const validEmojiChars = new Set(knownEmojis.map((emoji) => emoji.emoji));
const currentMacOSVersion = Platform.Version;
const supportedEmojis = knownEmojis
	.filter((emoji) => isEmojiSupported(emoji, currentMacOSVersion))
	.map((emoji, id) => ({ ...emoji, baseEmoji: emoji.emoji, id }));
const supportedEmojiChars = new Set(supportedEmojis.map((emoji) => emoji.emoji));

const emojiIndex = createEmojiIndex(supportedEmojis);
// Once Sol has started, the index is built in steps of a few milliseconds, with room for other
// work in between. By timers: idle callbacks don't fire on macOS, where React Native takes the
// app to be in the background.
const BUILD_INDEX_AFTER_MS = 2000;
const BUILD_INDEX_PAUSE_MS = 50;
const BUILD_INDEX_STEP = 40;

function buildIndexInSteps() {
	if (emojiIndex.buildStep(BUILD_INDEX_STEP)) {
		setTimeout(buildIndexInSteps, BUILD_INDEX_PAUSE_MS);
	}
}

const shortcodesByEmoji = new Map(
	supportedEmojis.map(({ emoji, shortcodes }) => [emoji, shortcodes]),
);

export const EMOJI_ROW_SIZE = 7;

function groupEmojis(emojis: DisplayEmoji[]): Array<DisplayEmoji[]> {
	const emojisArray: Array<DisplayEmoji[]> = [];

	for (let i = 0; i < emojis.length; i += EMOJI_ROW_SIZE) {
		emojisArray.push(emojis.slice(i, i + EMOJI_ROW_SIZE));
	}

	return emojisArray;
}

export type EmojiStore = ReturnType<typeof createEmojiStore>;

export const createEmojiStore = (root: IRootStore) => {
	const persist = () => {
		const frequentlyUsedEmojis = serializeFrequentlyUsedEmojis(
			toJS(store.frequentlyUsedEmojis),
			validEmojiChars,
		);

		writePersistedStore("emoji", { frequentlyUsedEmojis });
	};

	const hydrate = async () => {
		const persistedState = await readPersistedStore<{
			frequentlyUsedEmojis?: Record<string, unknown>;
		}>("emoji");

		if (!persistedState) {
			return;
		}

		runInAction(() => {
			store.frequentlyUsedEmojis = normalizePersistedFrequentlyUsedEmojis(
				persistedState.frequentlyUsedEmojis,
				validEmojiChars,
				supportedEmojiChars,
				EMOJI_ROW_SIZE,
			);
		});
	};

	const store = makeAutoObservable({
		//    ____  _                              _     _
		//   / __ \| |                            | |   | |
		//  | |  | | |__  ___  ___ _ ____   ____ _| |__ | | ___  ___
		//  | |  | | '_ \/ __|/ _ \ '__\ \ / / _` | '_ \| |/ _ \/ __|
		//  | |__| | |_) \__ \  __/ |   \ V / (_| | |_) | |  __/\__ \
		//   \____/|_.__/|___/\___|_|    \_/ \__,_|_.__/|_|\___||___/
		frequentlyUsedEmojis: {} as Record<string, number>,
		hydrate, // Fork: the e2e reset re-reads state.json (src/testing/)
		//    _____                            _           _
		//   / ____|                          | |         | |
		//  | |     ___  _ __ ___  _ __  _   _| |_ ___  __| |
		//  | |    / _ \| '_ ` _ \| '_ \| | | | __/ _ \/ _` |
		//  | |___| (_) | | | | | | |_) | |_| | ||  __/ (_| |
		//   \_____\___/|_| |_| |_| .__/ \__,_|\__\___|\__,_|
		//                        | |
		//                        |_|
		get visibleFavorites(): Array<[string, number]> {
			return getVisibleEmojiFavorites(
				store.frequentlyUsedEmojis,
				supportedEmojiChars,
				EMOJI_ROW_SIZE,
			);
		},
		get preferredEmojis(): DisplayEmoji[] {
			const tone = root.ui.emojiSkinTone;
			if (tone === "default") {
				return supportedEmojis;
			}

			return supportedEmojis.map((entry) => {
				const emoji = applyEmojiSkinTone(entry.emoji, tone, currentMacOSVersion);
				return emoji === entry.emoji ? entry : { ...entry, emoji };
			});
		},
		// Fork: what the query finds by shortcode or keyword, best first (lib/emojiSearch)
		get matches(): DisplayEmoji[] {
			const { preferredEmojis } = store;
			return searchEmojis(emojiIndex.entries(), root.ui.query, {
				...store.frequentlyUsedEmojis,
			}).map(({ index, shortcode }) => ({
				...preferredEmojis[index],
				matchedShortcode: shortcode ?? undefined,
			}));
		},
		// Fork: the main search's rows in emoji mode
		get suggestions(): DisplayEmoji[] {
			return store.matches.filter(({ matchedShortcode }) => matchedShortcode);
		},
		get emojis(): DisplayEmoji[][] {
			const query = root.ui.query;
			const preferredEmojis = store.preferredEmojis;
			let searchResults: DisplayEmoji[][];
			if (query) {
				// Fork: the better matches first, then what only MiniSearch finds (categories, typos)
				const { matches } = store;
				const found = new Set(matches.map(({ baseEmoji }) => baseEmoji));
				const others = emojiIndex
					.search(query)
					.map((id) => preferredEmojis[id])
					.filter(({ baseEmoji }) => !found.has(baseEmoji));
				searchResults = groupEmojis([...matches, ...others]);
			} else {
				searchResults = groupEmojis(preferredEmojis);
			}

			const favorites = store.visibleFavorites;
			if (!query && favorites.length) {
				const tone = root.ui.emojiSkinTone;
				const mappedFavorites: DisplayEmoji[] = favorites.map(([baseEmoji]) => ({
					baseEmoji,
					emoji: applyEmojiSkinTone(baseEmoji, tone, currentMacOSVersion),
					description: "",
					category: "",
					aliases: [],
					tags: [],
					shortcodes: shortcodesByEmoji.get(baseEmoji) ?? [],
				}));

				for (let i = mappedFavorites.length; i < EMOJI_ROW_SIZE; i++) {
					mappedFavorites.push({
						baseEmoji: "",
						emoji: "",
						description: "",
						category: "",
						aliases: [],
						tags: [],
						shortcodes: [],
					});
				}

				return [mappedFavorites, ...searchResults];
			}

			return searchResults;
		},
		insert(index: number, modifiers: EnterModifiers = {}) {
			store.run(
				getDisplayedEmoji(store.emojis, index, EMOJI_ROW_SIZE),
				modifiers,
			);
		},
		// Fork: apart from `insert`, for the main search's emoji
		insertEmoji(emoji: DisplayEmoji) {
			const emojiChar = emoji.emoji;
			recordEmojiUse(
				store.frequentlyUsedEmojis,
				emoji.baseEmoji,
				store.visibleFavorites,
				EMOJI_ROW_SIZE,
			);

			solNative.insertToFrontmostApp(emojiChar);
		},
		// Fork: Enter on an emoji pastes it, ⌘Enter copies it, ⌥Enter copies its shortcode
		run(emoji: DisplayEmoji | undefined, { meta, alt }: EnterModifiers) {
			if (!emoji) {
				return;
			}

			if (!meta && !alt) {
				store.insertEmoji(emoji);
				return;
			}

			const shortcode = emoji.matchedShortcode ?? emoji.shortcodes[0];
			if (!meta && !shortcode) {
				solNative.showToast(`${emoji.emoji} has no shortcode`, "error");
				return;
			}

			Clipboard.setString(meta ? emoji.emoji : `:${shortcode}:`);
			solNative.showToast("Copied", "success");
			solNative.hideWindow();
		},
	});

	hydrate().then(() => {
		autorun(persist);
		setTimeout(buildIndexInSteps, BUILD_INDEX_AFTER_MS);
	});

	return store;
};
