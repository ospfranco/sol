import * as chrono from "chrono-node";
import convert from "convert-units";
import { nowDate } from "lib/clock";
import { DateTime } from "luxon";

export type TemporaryResult =
	| {
			kind: "text";
			value: string;
			secondary?: string;
	  }
	| {
			kind: "comparison";
			left: { label: string; value: string };
			right: { label: string; value: string };
			footer?: string;
	  };

export type BookmarkNode = {
	type: "folder" | "url";
	name: string;
	url?: string;
	children?: BookmarkNode[];
};

const EXPRESSION_RESULT_DECIMALS = 12;

const TIMEZONE_ABBREVIATION_OFFSETS: Record<string, number> = {
	UTC: 0,
	GMT: 0,
	EST: -300,
	EDT: -240,
	CST: -360,
	CDT: -300,
	MST: -420,
	MDT: -360,
	PST: -480,
	PDT: -420,
	CET: 60,
	CEST: 120,
	EET: 120,
	EEST: 180,
	BST: 60,
	IST: 330,
	JST: 540,
	AEST: 600,
	AEDT: 660,
	ACST: 570,
	ACDT: 630,
	AWST: 480,
};

const UNIT_ALIASES: Record<string, string> = {
	meter: "m",
	meters: "m",
	metre: "m",
	metres: "m",
	kilometer: "km",
	kilometers: "km",
	kilometre: "km",
	kilometres: "km",
	centimeter: "cm",
	centimeters: "cm",
	centimetre: "cm",
	centimetres: "cm",
	millimeter: "mm",
	millimeters: "mm",
	millimetre: "mm",
	millimetres: "mm",
	inch: "in",
	inches: "in",
	foot: "ft",
	feet: "ft",
	yard: "yd",
	yards: "yd",
	mile: "mi",
	miles: "mi",
	gram: "g",
	grams: "g",
	kilogram: "kg",
	kilograms: "kg",
	mg: "mg",
	milligram: "mg",
	milligrams: "mg",
	lb: "lb",
	lbs: "lb",
	pound: "lb",
	pounds: "lb",
	oz: "oz",
	ounce: "oz",
	ounces: "oz",
	liter: "l",
	liters: "l",
	litre: "l",
	litres: "l",
	milliliter: "ml",
	milliliters: "ml",
	millilitre: "ml",
	millilitres: "ml",
	second: "s",
	seconds: "s",
	sec: "s",
	minute: "min",
	minutes: "min",
	hour: "h",
	hours: "h",
	day: "d",
	days: "d",
	celsius: "C",
	fahrenheit: "F",
	kelvin: "K",
};

function offsetMinutesToUtcZone(offsetMinutes: number) {
	const sign = offsetMinutes >= 0 ? "+" : "-";
	const absoluteMinutes = Math.abs(offsetMinutes);
	const hours = Math.floor(absoluteMinutes / 60);
	const minutes = absoluteMinutes % 60;
	const paddedMinutes = minutes.toString().padStart(2, "0");
	return `UTC${sign}${hours}:${paddedMinutes}`;
}

function normalizeUnit(rawUnit: string) {
	const normalized = rawUnit.trim().toLowerCase().replace(/\s+/g, "");
	if (UNIT_ALIASES[normalized]) {
		return UNIT_ALIASES[normalized];
	}

	if (normalized === "c") {
		return "C";
	}

	if (normalized === "f") {
		return "F";
	}

	if (normalized === "k") {
		return "K";
	}

	return normalized;
}

function formatTypedValue(value: number) {
	if (!Number.isFinite(value)) {
		return value.toString();
	}

	const rounded = Math.round((value + Number.EPSILON) * 1_000_000) / 1_000_000;
	return rounded.toString();
}

// Fork: two decimals, or four significant digits below 1: 1 ft is 0.3048 m, 1 mm is 0.001 m.
function formatConvertedValue(value: number) {
	if (!Number.isFinite(value)) {
		return value.toString();
	}

	const rounded = Number(formatTypedValue(value));
	return Number(
		Math.abs(rounded) < 1 ? rounded.toPrecision(4) : rounded.toFixed(2),
	).toString();
}

export function createTextTemporaryResult(
	value: string,
	secondary?: string,
): TemporaryResult {
	return {
		kind: "text",
		value,
		secondary,
	};
}

/** The search field holds one line: each line break in pasted text becomes a space. */
export function toSingleLine(text: string) {
	return text.replace(/\r\n|[\n\v\f\r\u0085\u2028\u2029]/g, " ");
}

export function getInitials(name: string) {
	return name
		.toLowerCase()
		.split(" ")
		.map((s) => s.charAt(0))
		.join("");
}

export function traverse(
	bookmarks: Array<{
		title: string;
		url: string;
		bookmarkFolder: null | string;
	}>,
	nodes: BookmarkNode[],
	bookmarkFolder: null | string,
) {
	for (const node of nodes) {
		if (node.type === "folder") {
			traverse(bookmarks, node.children ?? [], node.name);
		} else if (node.type === "url" && node.url) {
			bookmarks.push({ title: node.name, url: node.url, bookmarkFolder });
		}
	}
}

export function parseTimezoneConversion(query: string): TemporaryResult | null {
	const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	if (!localZone) {
		return null;
	}

	const normalized = query.trim().replace(/\s+/g, " ");
	const match = normalized.match(
		/^(?<timeExpression>.+?)\s+(?<sourceTz>[A-Za-z]{2,5})(?:\s+to\s+(?<targetTz>[A-Za-z]{2,10}))?$/i,
	);

	if (!match?.groups) {
		return null;
	}

	const sourceTz = match.groups.sourceTz.toUpperCase();
	const timeExpression = match.groups.timeExpression.trim();
	const targetInput = match.groups.targetTz?.toUpperCase();
	const sourceOffset = TIMEZONE_ABBREVIATION_OFFSETS[sourceTz];

	if (sourceOffset == null) {
		return null;
	}

	let targetZone = localZone;
	let targetLabel: string | null = null;

	if (targetInput) {
		if (targetInput === "LOCAL") {
			targetZone = localZone;
		} else {
			const targetOffset = TIMEZONE_ABBREVIATION_OFFSETS[targetInput];
			if (targetOffset == null) {
				return null;
			}
			targetZone = offsetMinutesToUtcZone(targetOffset);
			targetLabel = targetInput;
		}
	}

	const parsedDate = chrono.parseDate(
		`${timeExpression} ${sourceTz}`,
		nowDate(), // Fork: lib/clock
		{
			timezones: TIMEZONE_ABBREVIATION_OFFSETS,
		},
	);

	if (parsedDate == null) {
		return null;
	}

	const sourceDateTime = DateTime.fromJSDate(parsedDate).setZone(
		offsetMinutesToUtcZone(sourceOffset),
	);
	const targetDateTime = DateTime.fromJSDate(parsedDate).setZone(targetZone);

	if (!sourceDateTime.isValid || !targetDateTime.isValid) {
		return null;
	}

	if (targetLabel == null) {
		const shortName = targetDateTime.offsetNameShort;
		targetLabel =
			shortName != null && !/^(GMT|UTC)/i.test(shortName)
				? shortName
				: localZone;
	}

	return {
		kind: "comparison",
		left: {
			label: sourceTz,
			value: sourceDateTime.toFormat("ccc dd LLL HH:mm"),
		},
		right: {
			label: targetLabel,
			value: targetDateTime.toFormat("ccc dd LLL HH:mm"),
		},
	};
}

export function parseUnitConversion(query: string): TemporaryResult | null {
	const normalized = query.trim().replace(/\s+/g, " ");
	const match = normalized.match(
		/^(?<sign>-?)(?<value>[.,]?\d+(?:[.,]\d+)*)\s*(?<from>[a-zA-Z]+)\s*(?:to|in)\s*(?<to>[a-zA-Z]+)$/i,
	);

	if (!match?.groups) {
		return null;
	}

	const typed = parseTypedNumber(match.groups.value);
	if (typed == null) {
		return null;
	}

	const value = Number.parseFloat(`${match.groups.sign}${typed.text}`);

	const fromUnit = normalizeUnit(match.groups.from);
	const toUnit = normalizeUnit(match.groups.to);

	try {
		const converted = convert(value)
			.from(fromUnit as any)
			.to(toUnit as any);
		return {
			kind: "comparison",
			left: {
				label: fromUnit,
				value: withDecimalSeparator(formatTypedValue(value), typed.decimal),
			},
			right: {
				label: toUnit,
				value: withDecimalSeparator(
					formatConvertedValue(converted),
					typed.decimal,
				),
			},
		};
	} catch {
		return null;
	}
}

// Fork: only the result itself, ready to paste (docs/fork/specs/02-copy-only-the-result.md).
export function formatTemporaryResultForClipboard(result: TemporaryResult) {
	if (result.kind === "text") {
		return result.value;
	}

	return `${result.right.value} ${result.right.label}`;
}

// Fork: numbers with any mix of commas and dots, for the calculator and unit conversions
// (docs/fork/specs/01-calculator-separators.md).
type DecimalSeparator = "." | ",";
type TypedNumber = {
	/** The number the way JavaScript writes it: `1234.5`. */
	text: string;
	/** The separator typed before the decimals; null when there are none. */
	decimal: DecimalSeparator | null;
};

// A separator counts only between digits, so the comma in `max(1, 2)` is not part of a number.
// A number that starts with a dot is left as typed: `max(.5,200)` has two arguments.
const TYPED_NUMBERS = /(?<![.\d])\d+(?:[.,]\d+)+(?:e[+-]?\d+)?/gi;
// Digits, or groups of three with the same separator before each.
const WHOLE_NUMBER = /^(?:\d*|\d{1,3}([.,])\d{3}(?:\1\d{3})*)$/;

/** The separator before the decimals; null when there are none, only thousands. */
function findDecimalSeparator(
	mantissa: string,
	hasExponent: boolean,
): DecimalSeparator | null {
	const separators = mantissa.match(/[.,]/g) ?? [];
	const last = separators.at(-1) as DecimalSeparator | undefined;
	if (last == null) {
		return null;
	}

	if (separators.length === 1) {
		const [whole, digits] = mantissa.split(last);
		const isThousands =
			digits.length === 3 &&
			/^[1-9]\d{0,2}$/.test(whole) && // not 0.125 or 1234.567
			!hasExponent; // nor 1.234e3
		return isThousands ? null : last;
	}

	return separators.every((separator) => separator === last) ? null : last;
}

/** Reads one typed number; null when its thousands aren't groups of three (`1.2.3`). */
function parseTypedNumber(typed: string): TypedNumber | null {
	const [mantissa, exponent = ""] = typed.split(/(?=e)/i);
	const decimal = findDecimalSeparator(mantissa, exponent !== "");
	const end = decimal == null ? mantissa.length : mantissa.lastIndexOf(decimal);
	const whole = mantissa.slice(0, end);
	if (!WHOLE_NUMBER.test(whole)) {
		return null;
	}

	const digits = whole.replace(/[.,]/g, "");
	const fraction = decimal == null ? "" : `.${mantissa.slice(end + 1)}`;
	return { text: `${digits}${fraction}${exponent}`, decimal };
}

/** Shows a number the way it was typed: with a decimal comma when `decimal` is one. */
function withDecimalSeparator(text: string, decimal: DecimalSeparator | null) {
	return decimal === "," ? text.replace(".", ",") : text;
}

function getQueryDecimalSeparator(query: string): DecimalSeparator {
	const numbers = query.match(TYPED_NUMBERS) ?? [];
	return numbers.some((typed) => parseTypedNumber(typed)?.decimal === ",")
		? ","
		: ".";
}

export function normalizeCalculatorQuery(query: string): string {
	return query.replace(
		TYPED_NUMBERS,
		(typed) => parseTypedNumber(typed)?.text ?? typed,
	);
}

export function formatExpressionResult(value: number, query = "") {
	if (!Number.isFinite(value)) {
		return value.toString();
	}

	const scale = 10 ** EXPRESSION_RESULT_DECIMALS;
	const rounded = Math.round((value + Number.EPSILON) * scale) / scale;
	return withDecimalSeparator(
		rounded.toString(),
		getQueryDecimalSeparator(query),
	);
}
