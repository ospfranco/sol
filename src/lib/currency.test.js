import { test } from "bun:test";
import assert from "node:assert/strict";
import {
	CURRENCY_RATES_TTL_MS,
	convertCurrency,
	isCurrencyRatesFresh,
	normalizeCurrencyRatesSnapshot,
	parseCurrencyQuery,
} from "./currency";

const usdBaseRates = {
	USD: 1,
	EUR: 0.92,
	GBP: 0.79,
	JPY: 149.5,
	IDR: 15500,
};

test("parses currency codes with and without an amount", () => {
	assert.deepEqual(parseCurrencyQuery("usd to eur"), {
		value: 1,
		from: "USD",
		to: "EUR",
	});
	assert.deepEqual(parseCurrencyQuery("100 usd to eur"), {
		value: 100,
		from: "USD",
		to: "EUR",
	});
	assert.deepEqual(parseCurrencyQuery(" 42.5 eur in jpy "), {
		value: 42.5,
		from: "EUR",
		to: "JPY",
	});
	assert.deepEqual(parseCurrencyQuery("1,000 usd to eur"), {
		value: 1000,
		from: "USD",
		to: "EUR",
	});
	assert.deepEqual(parseCurrencyQuery("100 USD TO EUR"), {
		value: 100,
		from: "USD",
		to: "EUR",
	});
});

test("parses currency names and symbols in either position", () => {
	assert.deepEqual(parseCurrencyQuery("100 dollars to euros"), {
		value: 100,
		from: "USD",
		to: "EUR",
	});
	assert.deepEqual(parseCurrencyQuery("$100 to eur"), {
		value: 100,
		from: "USD",
		to: "EUR",
	});
	assert.deepEqual(parseCurrencyQuery("100$ to eur"), {
		value: 100,
		from: "USD",
		to: "EUR",
	});
	assert.deepEqual(parseCurrencyQuery("eur 50 to £"), {
		value: 50,
		from: "EUR",
		to: "GBP",
	});
	assert.deepEqual(parseCurrencyQuery("¥5000 to usd"), {
		value: 5000,
		from: "JPY",
		to: "USD",
	});
	assert.deepEqual(parseCurrencyQuery("usd 100 to euros"), {
		value: 100,
		from: "USD",
		to: "EUR",
	});
});

test("ignores non-currency queries", () => {
	for (const query of [
		"100 pounds to kg",
		"5 km to mi",
		"usd",
		"usd eur",
		"100 to eur",
		"eur to usd to gbp",
		"hello world",
		"",
		"100 foo to eur",
		"100 usd to bar",
	]) {
		assert.equal(parseCurrencyQuery(query), null, query);
	}
});

test("converts between two non-USD currencies via the USD base", () => {
	const eurToJpy = convertCurrency(100, "EUR", "JPY", usdBaseRates);
	assert.equal(Math.round(eurToJpy * 100) / 100, 16250);
	assert.equal(convertCurrency(10, "USD", "USD", usdBaseRates), 10);
	assert.equal(convertCurrency(1, "USD", "IDR", usdBaseRates), 15500);
});

test("returns null when a rate is missing or invalid", () => {
	assert.equal(convertCurrency(10, "USD", "XXX", usdBaseRates), null);
	assert.equal(convertCurrency(10, "XXX", "USD", usdBaseRates), null);
	assert.equal(convertCurrency(10, "USD", "EUR", { USD: 1, EUR: 0 }), null);
	// __proto__ must not resolve as a rate
	assert.equal(convertCurrency(10, "USD", "__proto__", usdBaseRates), null);
});

test("normalizes snapshots from USD and non-USD bases", () => {
	const usdSnapshot = normalizeCurrencyRatesSnapshot({
		rates: { USD: 1, EUR: 0.92 },
		date: "2026-12-26",
		fetchedAt: 1000,
		source: "test",
	});
	assert.deepEqual(usdSnapshot?.rates, { USD: 1, EUR: 0.92 });

	const eurSnapshot = normalizeCurrencyRatesSnapshot({
		rates: { USD: 1.08, EUR: 1 },
		date: "2026-12-26",
		fetchedAt: 1000,
		source: "test",
	});
	assert.ok(eurSnapshot != null);
	assert.equal(eurSnapshot.rates.USD, 1);
	assert.ok(Math.abs(eurSnapshot.rates.EUR - 1 / 1.08) < 1e-9);

	for (const invalid of [
		null,
		undefined,
		{},
		{ rates: { EUR: 0.92 }, date: "2026-12-26", fetchedAt: 1, source: "x" },
		{ rates: { USD: "1" }, date: "2026-12-26", fetchedAt: 1, source: "x" },
		{ rates: { USD: 1 }, date: "2026-12-26", fetchedAt: "1", source: "x" },
		{ rates: { USD: 1 }, date: 5, fetchedAt: 1, source: "x" },
		{ rates: { USD: 1 }, date: "2026-12-26", fetchedAt: 1 },
	]) {
		assert.equal(normalizeCurrencyRatesSnapshot(invalid), null);
	}
});

test("freshness expires after the TTL", () => {
	const snapshot = {
		rates: usdBaseRates,
		date: "2026-12-26",
		fetchedAt: 1_000_000,
		source: "test",
	};
	assert.equal(isCurrencyRatesFresh(null), false);
	assert.equal(isCurrencyRatesFresh(snapshot, 1_000_000 + 1), true);
	assert.equal(
		isCurrencyRatesFresh(snapshot, 1_000_000 + CURRENCY_RATES_TTL_MS),
		false,
	);
});
