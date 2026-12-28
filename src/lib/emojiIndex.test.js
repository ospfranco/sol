import { describe, expect, test } from "bun:test";
import { createEmojiIndex } from "./emojiIndex";
import { prepareEmojis } from "./emojiSearch";
import { emojis } from "./emojis";

const catalog = emojis
	.slice(0, 200)
	.map((entry, id) => ({ ...entry, shortcodes: entry.aliases, id }));
const QUERIES = ["grin", "smileys", "hart", "face with", "zzzz"];

/** Everything the index gives, to compare. */
const contents = (index) => ({
	entries: index.entries(),
	found: QUERIES.map((query) => index.search(query)),
});

describe("createEmojiIndex", () => {
	test("has every emoji on first use", () => {
		const index = createEmojiIndex(catalog);
		expect(index.entries()).toEqual(prepareEmojis(catalog));
		expect(index.search("grinning").length).toBeGreaterThan(0);
	});

	test("a search on first use has every emoji too", () => {
		const last = catalog.at(-1);
		const found = createEmojiIndex(catalog).search(last.description);
		expect(found).toContain(last.id);
	});

	test("is the same when built in steps, or used halfway", () => {
		const atOnce = contents(createEmojiIndex(catalog));

		const inSteps = createEmojiIndex(catalog);
		let steps = 1;
		while (inSteps.buildStep(30)) steps++;
		expect(steps).toBe(7);
		expect(contents(inSteps)).toEqual(atOnce);

		const halfway = createEmojiIndex(catalog);
		halfway.buildStep(30);
		expect(contents(halfway)).toEqual(atOnce);
		expect(halfway.buildStep(30)).toBe(false);
	});
});
