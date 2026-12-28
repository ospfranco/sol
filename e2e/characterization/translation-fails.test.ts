// A translation that fails, on recorded answers (network.test.ts has one that works).

import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Recording, setupSol } from "../driver";

const MESSAGE = "Couldn't get a translation. Press Enter to try again.";

/** Google Translate's page, and `answer` to every request for a translation. */
const service = (answer: Recording): Recording[] => [
	{ method: "GET", url: "https://translate.google.com", body: "<html></html>" },
	{
		method: "POST",
		urlRegex: "^https://translate\\.google\\.com/_/TranslateWebserverUi/data/batchexecute\\?",
		...answer,
	},
];
const translation = (text: string) => {
	const first = JSON.stringify([["wrb.fr", "MkEWBc", JSON.stringify([null, [[[text]]]])]]);
	return `)]}'\n\n${first.length}${first}`;
};

const sol = setupSol({ network: service({ status: 429, body: "Too many requests" }) });

describe("a translation that fails", () => {
	test("says so; Enter then tries again, keeps the clipboard and doesn't hide Sol", async () => {
		await sol().type("hallo welt");
		await sol().press("cmd+a");
		await sol().press("cmd+c");
		expect(await sol().clipboard()).toBe("hallo welt");
		await sol().press("shift+enter");
		await sol().waitForText(MESSAGE);
		// From now on the service answers, so only a new request can show this
		writeFileSync(join(sol().configRoot, "e2e/network.json"), JSON.stringify(service({ body: translation("Hello world") })));
		const mark = await sol().effectsMark();
		await sol().press("enter");
		await sol().waitForText("Hello world");
		expect(await sol().effects(mark)).toEqual([]);
		expect(await sol().clipboard()).toBe("hallo welt");
		expect((await sol().window()).visible).toBe(true);
	});
});
