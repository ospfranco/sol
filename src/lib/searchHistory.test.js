import { describe, expect, test } from "bun:test";
import { lastSearches, MAX_SEARCHES } from "./searchHistory";

const searches = (count) => Array.from({ length: count }, (_, i) => `search ${i + 1}`);

describe("lastSearches", () => {
	test("keeps 500", () => {
		expect(MAX_SEARCHES).toBe(500);
	});

	test("leaves a history up to the limit as it is", () => {
		expect(lastSearches([])).toEqual([]);
		expect(lastSearches(["a", "b", "a"])).toEqual(["a", "b", "a"]);
		expect(lastSearches(searches(MAX_SEARCHES))).toEqual(searches(MAX_SEARCHES));
	});

	test("drops the oldest searches of a longer history, in the same order", () => {
		const kept = lastSearches(searches(MAX_SEARCHES + 3));
		expect(kept).toHaveLength(MAX_SEARCHES);
		expect(kept[0]).toBe("search 4");
		expect(kept.at(-1)).toBe(`search ${MAX_SEARCHES + 3}`);
	});

	test("reads anything but a list as an empty history", () => {
		for (const saved of [undefined, null, "a", 3, { 0: "a" }]) {
			expect(lastSearches(saved)).toEqual([]);
		}
	});
});
