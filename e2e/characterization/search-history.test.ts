// Fork: Sol keeps the last 500 searches. Going back through them with Up: search.test.ts.

import { describe, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setupSol, waitFor } from "../driver";

const sol = setupSol();

/** More searches than Sol keeps: `saved 1` (the oldest) to `saved 502`. */
const saved = Array.from({ length: 502 }, (_, i) => `saved ${i + 1}`);

/** Shows Sol again, which saves its files, and waits until the saved history is this one. */
async function expectSavedHistory(expected: string[]) {
	await sol().hide();
	await sol().show();
	// Read from the file: 500 times Up is slow, and strains the app more than a user would.
	await waitFor(() => {
		const file = join(sol().configRoot, "state.json");
		if (!existsSync(file)) return undefined;
		const { history } = JSON.parse(readFileSync(file, "utf8"));
		return Bun.deepEquals(history, expected) ? true : undefined;
	}, `a saved history from ${expected[0]} to ${expected.at(-1)}`);
}

describe("search history", () => {
	test("a longer history in state.json is cut to the newest 500 as it loads", async () => {
		await sol().reset({ state: { history: saved } });
		await expectSavedHistory(saved.slice(2));
		await sol().press("up");
		await sol().expectElement("search-input", { text: "saved 502" });
	});

	test("a longer history in config.json is cut to the newest 500 as it loads", async () => {
		await sol().reset({ config: { history: saved } });
		await expectSavedHistory(saved.slice(2));
		await sol().press("up");
		await sol().expectElement("search-input", { text: "saved 502" });
	});

	test("a longer history is cut to the newest 500 by Reload Config", async () => {
		await sol().type("sol settings");
		await sol().expectRow(0, { text: "Sol Settings" });
		await sol().press("enter");
		await sol().waitForText("Reload Config");
		await sol().settled();
		writeFileSync(join(sol().configRoot, "state.json"), JSON.stringify({ history: saved }));
		await sol().click({ text: "Reload" });
		await sol().settled();
		await expectSavedHistory(saved.slice(2));
		await sol().press("up");
		await sol().expectElement("search-input", { text: "saved 502" });
	});

	test("with 500 searches, a new one takes the place of the oldest; Up goes back from it", async () => {
		await sol().reset({ state: { history: saved.slice(2) } });
		await sol().type("qwxzv");
		await sol().settled();
		await sol().press("enter"); // a web search: the query goes into the history
		await sol().expectEffects([{ kind: "hide" }]);
		await expectSavedHistory([...saved.slice(3), "qwxzv"]);
		for (const search of ["qwxzv", "saved 502", "saved 501"]) {
			await sol().press("up");
			await sol().expectElement("search-input", { text: search });
		}
	});
});
