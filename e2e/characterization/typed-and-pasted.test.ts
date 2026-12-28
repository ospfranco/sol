// Text that once came out wrong or took too long: full web addresses, several lines, long numbers
// in JSON, and an emoji search before the emoji index is built.

import { describe, expect, test } from "bun:test";
import { setupSol } from "../driver";

const sol = setupSol();

describe("web addresses", () => {
	for (const [typed, url] of [
		["https://example.com/a?b=c", "https://example.com/a?b=c"],
		["http://example.com", "http://example.com"],
		["example.com:8080/a", "https://example.com:8080/a"],
	]) {
		test(`"Open URL" opens ${typed}`, async () => {
			await sol().type(typed);
			await sol().expectRow(0, { text: "Open URL" });
			await sol().press("enter");
			await sol().expectEffects([{ kind: "openURL", url }, { kind: "hide" }]);
		});
	}
});

describe("Paste as JSON", () => {
	test("keeps long numbers and decimals as they are", async () => {
		const copied = '{"id":12345678901234567890,"price":1.10}';
		await sol().type(copied, "insert");
		await sol().press("cmd+a");
		await sol().press("cmd+c");
		expect(await sol().clipboard()).toBe(copied);
		await sol().type("paste as json", "insert");
		await sol().expectRow(0, { text: "Paste as JSON" });
		await sol().press("enter");
		await sol().expectEffects([
			{ kind: "paste", text: '{\n  "id": 12345678901234567890,\n  "price": 1.10\n}' },
		]);
	});
});

describe("emoji", () => {
	test("the first search right after launch finds them @relaunch", async () => {
		await sol().relaunch();
		await sol().type(":tada");
		await sol().expectRow(0, { text: ":tada:" });
		await sol().press("enter");
		await sol().expectEffects([{ kind: "insert", text: "🎉" }]);
	});
});
