// Characterization: the calculator, unit and timezone conversion, and
// copying a result, with what specs 1 (number formats) and 2 (copy only the result) changed.
// No test here depends on the machine's time zone: every conversion names both zones.

import { describe, expect, test } from "bun:test";
import { setupSol } from "../driver";

const sol = setupSol();

/** Replaces the query and returns the temporary result's texts (undefined: no result). */
async function result(query: string) {
	await sol().press("cmd+a");
	await sol().type(query);
	await sol().settled();
	return sol().textsOf("search-temporary-result");
}

describe("calculator", () => {
	test("an expression shows its value above the results, with the expression @smoke", async () => {
		await sol().type("2+2");
		await sol().expectElement("search-temporary-result", { text: "4" });
		expect(await sol().textsOf("search-temporary-result")).toEqual(["4", "2+2"]);
	});

	test("operators and functions", async () => {
		expect(await result("2^10")).toEqual(["1024", "2^10"]);
		expect(await result("10 / 3")).toEqual(["3.333333333333", "10 / 3"]);
		expect(await result("sqrt(16)")).toEqual(["4", "sqrt(16)"]);
		expect(await result("max(1, 2)")).toEqual(["2", "max(1, 2)"]);
		expect(await result("1/0")).toEqual(["Infinity", "1/0"]);
	});

	test("only arithmetic is read: a condition or a list has no result", async () => {
		expect(await result("if(1, 2, 3)")).toBeUndefined();
		expect(await result("max([1, 2])")).toBeUndefined();
	});

	test("decimal points and decimal commas that are unambiguous", async () => {
		expect(await result("1.5 + 1")).toEqual(["2.5", "1.5 + 1"]);
		expect(await result("1,5 + 1")).toEqual(["2,5", "1,5 + 1"]);
		expect(await result("1,5 * 2")).toEqual(["3", "1,5 * 2"]);
		expect(await result("1.234,5 + 1")).toEqual(["1235,5", "1.234,5 + 1"]);
	});

	test("thousands separators are read, and left out of the result", async () => {
		expect(await result("2,500 / 2")).toEqual(["1250", "2,500 / 2"]);
		expect(await result("1.000 * 3")).toEqual(["3000", "1.000 * 3"]);
		expect(await result("1,234.5 + 1")).toEqual(["1235.5", "1,234.5 + 1"]);
		expect(await result("1.000.000 / 4")).toEqual(["250000", "1.000.000 / 4"]);
	});

	test("a separator after more than three digits is the decimal one", async () => {
		expect(await result("1234,567 + 1,000")).toEqual(["2234,567", "1234,567 + 1,000"]);
	});
});

describe("unit and timezone conversion", () => {
	test("a unit conversion shows both sides, the result with two decimals", async () => {
		await sol().type("1 m to ft");
		await sol().expectElement("search-temporary-result", { text: "3.28" });
		expect(await sol().textsOf("search-temporary-result")).toEqual([
			"M",
			"1",
			"→",
			"FT",
			"3.28",
		]);
	});

	test("units of length, mass and temperature, with `to` and `in`", async () => {
		expect(await result("100 km in miles")).toEqual(["KM", "100", "→", "MI", "62.14"]);
		expect(await result("5 kg to lb")).toEqual(["KG", "5", "→", "LB", "11.02"]);
		expect(await result("100 c to f")).toEqual(["C", "100", "→", "F", "212"]);
		expect(await result("32 f to c")).toEqual(["F", "32", "→", "C", "0"]);
		expect(await result("1.5 m to ft")).toEqual(["M", "1.5", "→", "FT", "4.92"]);
		expect(await result("1 mm to m")).toEqual(["MM", "1", "→", "M", "0.001"]);
		expect(await result("1 ft to m")).toEqual(["FT", "1", "→", "M", "0.3048"]);
	});

	test("a decimal comma in a unit conversion is read, and used in the result", async () => {
		expect(await result("1,5 m to ft")).toEqual(["M", "1,5", "→", "FT", "4,92"]);
	});

	test("a time converts between two named zones, on the fixture's date", async () => {
		expect(await result("15:00 CET to JST")).toEqual([
			"CET",
			"Sat 19 Dec 15:00",
			"→",
			"JST",
			"Sat 19 Dec 23:00",
		]);
	});

	test("currencies are not converted; the query falls through to fuzzy search", async () => {
		expect(await result("10 usd to eur")).toBeUndefined();
	});
});

describe("copying a result", () => {
	test("Enter copies only the value, toasts and hides @smoke", async () => {
		await sol().type("2+2");
		await sol().expectElement("search-temporary-result", { text: "4" });
		await sol().press("enter");
		await sol().expectEffects([
			{ kind: "hide" },
			{ kind: "toast", variant: "success", text: "Copied to clipboard" },
		]);
		expect(await sol().clipboard()).toBe("4");
	});

	test("a unit conversion copies the converted value with its unit", async () => {
		await sol().type("1 m to ft");
		await sol().expectElement("search-temporary-result", { text: "3.28" });
		await sol().press("enter");
		await sol().expectEffects([{ kind: "toast", text: "Copied to clipboard" }]);
		expect(await sol().clipboard()).toBe("3.28 ft");
	});

	test("a timezone conversion copies the target time with its label", async () => {
		await sol().type("15:00 CET to JST");
		await sol().expectElement("search-temporary-result", { text: "Sat 19 Dec 23:00" });
		await sol().press("enter");
		await sol().expectEffects([{ kind: "toast", text: "Copied to clipboard" }]);
		expect(await sol().clipboard()).toBe("Sat 19 Dec 23:00 JST");
	});

	test("`ip` shows the address and copies only the address", async () => {
		await sol().type("ip");
		await sol().expectElement("search-temporary-result", { text: "192.0.2.1" });
		await sol().press("enter");
		await sol().expectEffects([{ kind: "toast", text: "Copied to clipboard" }]);
		expect(await sol().clipboard()).toBe("192.0.2.1");
	});
});
