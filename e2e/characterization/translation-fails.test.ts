// A translation that fails, on recorded answers (network.test.ts has one that works).

import { describe, expect, test } from "bun:test";
import { setupSol } from "../driver";

const MESSAGE = /^Couldn't get a translation/;

const sol = setupSol({
	network: [
		{ method: "GET", url: "https://translate.google.com", body: "<html></html>" },
		{
			method: "POST",
			urlRegex: "^https://translate\\.google\\.com/_/TranslateWebserverUi/data/batchexecute\\?",
			status: 429,
			body: "Too many requests",
		},
	],
});

describe("a translation that fails", () => {
	test("says so; Enter then keeps the clipboard and doesn't hide Sol", async () => {
		await sol().type("hallo welt");
		await sol().press("cmd+a");
		await sol().press("cmd+c");
		expect(await sol().clipboard()).toBe("hallo welt");
		await sol().press("shift+enter");
		await sol().waitForText(MESSAGE);
		const mark = await sol().effectsMark();
		await sol().press("enter"); // tries again
		await sol().settled();
		expect(await sol().effects(mark)).toEqual([]);
		expect(await sol().clipboard()).toBe("hallo welt");
		expect((await sol().window()).visible).toBe(true);
		await sol().waitForText(MESSAGE);
	});
});
