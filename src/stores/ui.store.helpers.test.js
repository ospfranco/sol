import { test } from "bun:test";
import assert from "node:assert/strict";
import { createCurrencyTemporaryResult } from "./ui.store.helpers";

const usdBaseRates = {
	USD: 1,
	EUR: 0.92,
	GBP: 0.79,
	JPY: 149.5,
	IDR: 15500,
};

test("builds comparison results with rate footer and stale marker", () => {
	const fresh = createCurrencyTemporaryResult(
		{ value: 100, from: "USD", to: "EUR" },
		{
			rates: usdBaseRates,
			date: "2026-12-26",
			fetchedAt: Date.now(),
			source: "test",
		},
	);
	assert.deepEqual(fresh, {
		kind: "comparison",
		left: { label: "USD", value: "100" },
		right: { label: "EUR", value: "92" },
		footer: "1 USD = 0.92 EUR · test · 2026-12-26",
	});

	const stale = createCurrencyTemporaryResult(
		{ value: 1, from: "USD", to: "IDR" },
		{
			rates: usdBaseRates,
			date: "2026-12-20",
			fetchedAt: 0,
			source: "test",
		},
	);
	assert.equal(stale.kind, "comparison");
	assert.equal(stale.right.value, "15500");
	assert.ok(stale.footer.endsWith(" · stale"));
	assert.equal(stale.left.label, "USD");
});

test("missing pair yields an unavailable text result", () => {
	const result = createCurrencyTemporaryResult(
		{ value: 10, from: "USD", to: "XXX" },
		{
			rates: usdBaseRates,
			date: "2026-12-26",
			fetchedAt: Date.now(),
			source: "test",
		},
	);
	assert.equal(result.kind, "text");
	assert.equal(result.secondary, "No USD/XXX exchange rate available");
});
