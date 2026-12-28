// Characterization (spec 0, step 3): features that use the network, against replayed
// responses: translate. Typing itself asks the network nothing: an unrecorded request fails and
// is a test error.

import { describe, expect, test } from "bun:test";
import { setupSol } from "../driver";

/** A batchexecute response as Google Translate sends it, translating to `text`. */
function translation(text: string, from: string): string {
	const inner = JSON.stringify([null, [[["", null, null, null, null, [[text]]]], null, null, from], from]);
	const outer = JSON.stringify([["wrb.fr", "MkEWBc", inner, null, null, null, "generic"]]);
	return `)]}'\n\n${outer.length}${outer}`;
}

const BATCH = "^https://translate\\.google\\.com/_/TranslateWebserverUi/data/batchexecute\\?";
/** The target language inside the form-encoded request body (`…,\"de\",true]…`). */
const to = (language: string) => `%5C%22${language}%5C%22%2Ctrue`;

const sol = setupSol({
	network: [
		{ method: "GET", url: "https://translate.google.com", body: "<html></html>" },
		{ method: "POST", urlRegex: BATCH, bodyRegex: to("en"), body: translation("Hello world", "de") },
		{ method: "POST", urlRegex: BATCH, bodyRegex: to("de"), body: translation("Hallo Welt", "de") },
	],
});

describe("translate", () => {
	test("⇧Enter translates the query into both languages; Enter copies the selected one @smoke", async () => {
		await sol().type("hallo welt");
		await sol().settled();
		await sol().press("shift+enter");
		await sol().waitForText("Hallo Welt");
		await sol().waitForText("Hello world");
		// Both results, each with its language (the first language, en, selected).
		const texts = (await sol().tree()).filter((n) => !n.hidden && n.text).map((n) => n.text);
		expect(texts).toContain("en");
		expect(texts).toContain("de");
		await sol().press("down");
		await sol().press("enter");
		await sol().expectEffects([{ kind: "hide" }]);
		expect(await sol().clipboard()).toBe("Hallo Welt");
		// No toast, unlike copying a calculator result.
		expect((await sol().effects()).map((e) => e.kind)).not.toContain("toast");
	});

	test("Down wraps around the two results", async () => {
		await sol().type("hallo welt");
		await sol().settled();
		await sol().press("shift+enter");
		await sol().waitForText("Hallo Welt");
		await sol().press("down");
		await sol().press("down");
		await sol().press("enter");
		await sol().expectEffects([{ kind: "hide" }]);
		expect(await sol().clipboard()).toBe("Hello world");
	});
});

describe("typing", () => {
	test("asks the network nothing, also for what looks like a flight number", async () => {
		await sol().type("KL1234");
		await sol().settled();
		await sol().expectGone("search-temporary-result");
		// A reset waits for the requests still on their way, and fails if one had no recording.
		const requests = await sol().reset().then(
			() => "none",
			(error) => `requests: ${error}`,
		);
		expect(requests).toBe("none");
	});
});

describe("Wi-Fi password", () => {
	test("why it can't be read is shown in a toast", async () => {
		await sol().type("copy wi-fi");
		await sol().expectRow(0, { text: "Copy Wi-Fi Password to Clipboard" });
		await sol().press("enter");
		await sol().expectEffects([
			{ kind: "getWifiPassword" },
			{
				kind: "toast",
				text: "Could not retrieve password: Wi-Fi is not available in the E2E build",
				variant: "error",
			},
		]);
	});
});
