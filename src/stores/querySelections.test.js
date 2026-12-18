import { test } from "bun:test";
import assert from "node:assert/strict";
import {
	getQuerySelectionCount,
	normalizeLearnedQuery,
	recordQuerySelection,
} from "./ui.store.helpers";

test("records selections per normalized query", () => {
	const selections = {};
	recordQuerySelection(selections, "Ch ", "chrome");
	recordQuerySelection(selections, "ch", "chrome");
	recordQuerySelection(selections, "ch", "chess");

	assert.deepEqual(selections, { ch: { chrome: 2, chess: 1 } });
	assert.equal(getQuerySelectionCount(selections, "CH", "chrome"), 2);
	assert.equal(getQuerySelectionCount(selections, "ch", "chess"), 1);
});

test("only learns the exact query", () => {
	const selections = {};
	recordQuerySelection(selections, "chr", "chrome");
	assert.equal(getQuerySelectionCount(selections, "ch", "chrome"), 0);
	assert.equal(getQuerySelectionCount(selections, "chro", "chrome"), 0);
});

test("ignores empty and overly long queries", () => {
	const selections = {};
	recordQuerySelection(selections, "   ", "chrome");
	recordQuerySelection(selections, "x".repeat(33), "chrome");
	assert.deepEqual(selections, {});
	assert.equal(normalizeLearnedQuery(""), null);
	assert.equal(getQuerySelectionCount(selections, "", "chrome"), 0);
});
