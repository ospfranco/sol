import { describe, expect, test } from "bun:test";
import { evaluateExpression } from "../lib/calculator";
import {
	createTextTemporaryResult,
	formatExpressionResult,
	formatTemporaryResultForClipboard,
	normalizeCalculatorQuery,
	parseTimezoneConversion,
	parseUnitConversion,
	toSingleLine,
} from "./ui.store.helpers";

/** What the calculator shows, composed as `setQuery` in ui.store.tsx does; null: no result. */
function calculate(query) {
	try {
		const value = evaluateExpression(normalizeCalculatorQuery(query));
		return typeof value === "number" && !Number.isNaN(value)
			? formatExpressionResult(value, query)
			: null;
	} catch {
		return null;
	}
}

/** The numbers a unit conversion shows, typed and converted; null: no conversion. */
function convertUnits(query) {
	const result = parseUnitConversion(query);
	return result?.kind === "comparison"
		? [result.left.value, result.right.value]
		: null;
}

describe("calculator: any mix of commas and dots", () => {
	for (const [query, shown] of [
		// The table in docs/fork/specs/01-calculator-separators.md
		["1,234.5 + 1", "1235.5"],
		["1.234,5 + 1", "1235,5"],
		["1,5 * 2", "3"],
		["1,5 + 1", "2,5"],
		["1.5 + 1", "2.5"],
		["1.000 * 3", "3000"],
		["2,500 / 2", "1250"],
		["0,125 * 8", "1"],
		["1.000.000 / 4", "250000"],
		["1.000 + 2,5", "1002,5"],
		["max(1, 2)", "2"],
		// Its decisions
		["1.234.567,8 + 0", "1234567,8"],
		["1,234,567.8 + 0", "1234567.8"],
		["1,000,000 / 4", "250000"],
		["12.345 + 0", "12345"],
		["0.125 * 1", "0.125"],
		["1.25 * 1", "1.25"],
		["3,14159 * 1", "3,14159"],
		["1.000 / 3", "333.333333333333"],
		["1,5 + 2.5 + 0.25", "4,25"],
		["max(1,5, 2,5)", "2,5"],
		["max(1.000, 2.5)", "1000"],
		// Four digits before the separator are no group of thousands.
		["1234.567 + 1", "1235.567"],
		["1234,567 + 1", "1235,567"],
		["123.456 + 1", "123457"],
		// Before an exponent, one separator is always the decimal one.
		["2.998e8 / 2", "149900000"],
		["1,234e3", "1234"],
		["1.234e-3 * 1000", "1.234"],
		["1,5e3", "1500"],
		["1,234.5e3", "1234500"],
		["max(.5,200)", "200"],
	]) {
		test(`${query} shows ${shown}`, () => {
			expect(calculate(query)).toBe(shown);
		});
	}

	for (const query of [
		"1.2.3",
		"192.168.1.1",
		"19.12.2026",
		"1,23.4",
		"1,234.567,8",
		"1234.567,8",
		"1234,567,890",
		".123.456",
	]) {
		test(`${query} is no number, so it gives no result`, () => {
			expect(calculate(query)).toBeNull();
		});
	}
});

describe("unit conversions read and show numbers the same way", () => {
	for (const [query, typed, converted] of [
		["1,5 m to ft", "1,5", "4,92"],
		["1.5 m to ft", "1.5", "4.92"],
		["1.000 m to km", "1000", "1"],
		["1,234.5 m to km", "1234.5", "1.23"],
		["-1,5 c to f", "-1,5", "29,3"],
		[".5 m to cm", "0.5", "50"],
		["1.234,567 m to m", "1234,567", "1234,57"],
		["1234.567 m to km", "1234.567", "1.23"],
		// Below 1: four significant digits.
		["1 ft to m", "1", "0.3048"],
		["1 mm to m", "1", "0.001"],
		["12,5 mm to m", "12,5", "0,0125"],
		["1 km to mi", "1", "0.6214"],
		["1000 mm to km", "1000", "0.001"],
		// Six decimals at most, so float noise shows 0.
		["0.01 mm to km", "0.01", "0"],
	]) {
		test(`${query} shows ${typed} and ${converted}`, () => {
			expect(convertUnits(query)).toEqual([typed, converted]);
		});
	}

	test("a number that doesn't add up is not converted", () => {
		expect(convertUnits("1.2.3 m to ft")).toBeNull();
	});
});

test("a time is still a timezone conversion", () => {
	const result = parseTimezoneConversion("15:00 CET to JST");
	expect(result?.kind === "comparison" && result.right).toMatchObject({
		label: "JST",
		value: expect.stringMatching(/ 23:00$/),
	});
});

describe("copying a result copies only the result", () => {
	test("a calculation: the value as shown, without the query", () => {
		const result = createTextTemporaryResult(calculate("1,5 + 1"), "1,5 + 1");
		expect(formatTemporaryResultForClipboard(result)).toBe("2,5");
	});

	test("another text result: the value, without its label", () => {
		const result = createTextTemporaryResult("192.0.2.1", "IP");
		expect(formatTemporaryResultForClipboard(result)).toBe("192.0.2.1");
	});

	test("a unit conversion: the converted value and its unit", () => {
		const result = parseUnitConversion("1 m to ft");
		expect(formatTemporaryResultForClipboard(result)).toBe("3.28 ft");
	});

	test("a timezone conversion: the target time and its label", () => {
		const result = {
			kind: "comparison",
			left: { label: "CET", value: "Fri 19 Dec 15:00" },
			right: { label: "JST", value: "Fri 19 Dec 23:00" },
		};
		expect(formatTemporaryResultForClipboard(result)).toBe(
			"Fri 19 Dec 23:00 JST",
		);
	});
});

describe("text pasted in the search bar", () => {
	for (const [name, text, line] of [
		["every line break", "a\nb\nc", "a b c"],
		["a Windows line break as one", "a\r\nb\r\nc", "a b c"],
		["an old Mac line break", "a\rb\rc", "a b c"],
		["each of several in a row", "a\n\nb\n", "a  b "],
		["a soft line break and a paragraph break", "a\u2028b\u2029c", "a b c"],
		["a next line, vertical tab and form feed", "a\u0085b\vc\fd", "a b c d"],
		["nothing in a single line", "a b", "a b"],
	]) {
		test(`becomes one line: ${name}`, () =>
			expect(toSingleLine(text)).toBe(line));
	}
});
