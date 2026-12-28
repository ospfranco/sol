import { describe, expect, test } from "bun:test";
import { formatJson } from "./formatJson";

describe("formatJson", () => {
	for (const [name, text] of [
		["numbers too long for JavaScript", '{"id":12345678901234567890}'],
		["decimals", "[1.10,1.0,-0.0]"],
		["exponents", "[1E400,1e2,1.5E-7]"],
		["escapes in a string", String.raw`["\u00e9\/","é"]`],
		["a key that is there twice", '{"a":1,"a":2}'],
		["keys that look like numbers", '{"b":1,"2":1,"1":1}'],
	]) {
		test(`changes nothing but whitespace: ${name}`, () => {
			expect(formatJson(text).replace(/\s/g, "")).toBe(text);
		});
	}

	for (const [name, text] of [
		["nesting", '{"a":{"b":[1,[2,{"c":null}]]},"d":[true,false]}'],
		["empty objects and arrays", '{"a":{},"b":[],"c":[{},[]]}'],
		["an empty object alone", "{}"],
		["whitespace inside empty ones", "[ { } , [\n] ]"],
		["whitespace everywhere", ' {\r\n\t"a" :  [ 1 ,\n2 ] }\n'],
		["whitespace in strings", '{" a  b ":"  c "}'],
		["escaped quotes", String.raw`{"a\"b":"\"","c":"\\"}`],
		["brackets and commas in strings", String.raw`["{[,:]}","\"],[\"",1]`],
		["a text", '"a: {b}, c"'],
		["a number", " 12 "],
		["null", "null"],
	]) {
		test(`lays out like JSON.stringify: ${name}`, () => {
			expect(formatJson(text)).toBe(
				JSON.stringify(JSON.parse(text), null, 2),
			);
		});
	}

	for (const text of ["", "{a:1}", '{"a":1,}', "[1 2]", '"a', "01"]) {
		test(`refuses ${JSON.stringify(text)}`, () => {
			expect(() => formatJson(text)).toThrow();
		});
	}
});
