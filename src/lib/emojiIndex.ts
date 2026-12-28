import MiniSearch from "minisearch";
import {
	type EmojiEntry,
	prepareEmojis,
	type SearchableEmoji,
} from "./emojiSearch";

type IndexedEmoji = SearchableEmoji & { id: number; category: string };

/**
 * What searching the emoji needs. Building it takes too long to do at launch, so it is built
 * on first use, or before that in steps.
 */
export function createEmojiIndex(emojis: readonly IndexedEmoji[]) {
	const entries: EmojiEntry[] = [];
	const minisearch = new MiniSearch<IndexedEmoji>({
		fields: ["description", "category", "aliases", "tags"],
		searchOptions: {
			prefix: true,
			fuzzy: 0.2,
			boost: { description: 2, aliases: 1.5, tags: 1 },
		},
	});

	/** Adds the next `count` emoji; false once all are in. */
	const buildStep = (count: number) => {
		const next = emojis.slice(entries.length, entries.length + count);
		minisearch.addAll(next);
		entries.push(...prepareEmojis(next));
		return entries.length < emojis.length;
	};
	const finish = () => buildStep(emojis.length);

	return {
		buildStep,
		/** For `searchEmojis`. */
		entries(): readonly EmojiEntry[] {
			finish();
			return entries;
		},
		/** The ids of what MiniSearch finds, best first: also by category, and with typos. */
		search(query: string): number[] {
			finish();
			return minisearch.search(query).map(({ id }) => id);
		},
	};
}
