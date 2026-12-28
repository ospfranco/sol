// Emoji mode: a `:shortcode` in the search bar (spec 5), and copying from the emoji picker. The rest
// of the picker is in emoji.test.ts; what each shortcode finds: src/lib/emojiSearch.test.js.

import { describe, expect, test } from "bun:test";
import { setupSol, waitFor } from "../driver";

const sol = setupSol();

/** Replaces the query, as selecting the field's text and typing over it would. */
async function search(query: string) {
	await sol().press("cmd+a");
	await sol().type(query);
	await sol().settled();
}

/** Waits until the first rows are these emoji, each with its shortcode. */
async function expectRows(rows: [emoji: string, shortcode: string][]) {
	for (const [index, [emoji, shortcode]] of rows.entries()) {
		await sol().expectRow(index, { text: emoji });
		await sol().expectRow(index, { text: `:${shortcode}:` });
	}
}

/** Empties the field, and waits until the list is gone. */
async function clear() {
	await sol().press("cmd+a");
	await sol().press("backspace");
	await sol().expectGone("search-row-0");
}

/** The shortcodes on screen. */
async function shortcodes() {
	const tree = await sol().tree();
	return tree.filter((n) => !n.hidden && /^:[a-z0-9_+-]+:$/.test(n.text ?? "")).map((n) => n.text);
}

const kinds = async () => (await sol().effects()).map((effect) => effect.kind);

/** Waits for the footer of emoji mode: it offers what Enter does with an emoji, not with a result. */
async function expectEmojiFooter() {
	const footer = await sol().expectElement("search-footer", { text: "Copy Shortcode" });
	expect(footer).toEqual(expect.arrayContaining(["Copy", "Paste"]));
	expect(footer).not.toContain("Browser Search");
}

describe("emoji mode", () => {
	test("typed letter by letter, rows, highlight and clicks follow the results", async () => {
		await sol().type(":t");
		await sol().settled();
		await sol().type("r");
		await expectRows([["🚊", "tram"], ["🧌", "troll"], ["🚋", "train"], ["🚚", "truck"], ["🚆", "train2"]]);
		await sol().type("a");
		await expectRows([["🚊", "tram"], ["🚋", "train"], ["🚆", "train2"], ["🚜", "tractor"]]);
		await sol().type("i");
		await expectRows([["🚋", "train"], ["🚆", "train2"], ["🚄", "bullettrain_side"]]);
		await sol().settled();
		const typed = Buffer.from((await sol().screenshot()).png);
		// The same picture as when no row was there before: only the first one is highlighted.
		await clear();
		await sol().type(":trai", "insert");
		await expectRows([["🚋", "train"], ["🚆", "train2"], ["🚄", "bullettrain_side"]]);
		await waitFor(
			async () => (typed.equals(Buffer.from((await sol().screenshot()).png)) ? true : undefined),
			"the same picture as typed letter by letter",
		);
		await sol().press("backspace");
		await expectRows([["🚊", "tram"], ["🚋", "train"], ["🚆", "train2"]]);
		await sol().click({ text: ":train2:" });
		await sol().expectEffects([{ kind: "insert", text: "🚆" }, { kind: "hide" }]);
	});

	test("typing and deleting enter and leave it, and the footer follows", async () => {
		await search(":c");
		await sol().expectRow(0, { text: "Calculator" });
		expect(await shortcodes()).toEqual([]);
		await sol().type("a");
		await expectRows([["🐱", "cat"], ["🚗", "car"]]);
		await expectEmojiFooter();
		expect(await sol().textsOf("search-footer")).toEqual(["Copy Shortcode", "⌥", "⏎", "Copy", "⌘", "⏎", "Paste", "⏎"]);
		// Only emoji: every row has a shortcode, and Calculator is gone.
		expect((await sol().tree()).map((n) => n.text)).not.toContain("Calculator");
		await sol().press("backspace");
		await sol().expectRow(0, { text: "Calculator" });
		const footer = await sol().expectElement("search-footer", { text: "Browser Search" });
		expect(footer).toContain("Select");
		expect(footer).not.toContain("Paste");
		expect(await shortcodes()).toEqual([]);
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openFile", path: /Calculator\.app\/?$/ }]);
	});

	test("a space after the shortcode ends it", async () => {
		await search(":thumbs");
		await expectRows([["👍", "thumbsup"], ["👎", "thumbsdown"]]);
		await sol().type(" up");
		await sol().expectRow(0, { text: 'Search Google for ":thumbs up"' });
	});

	test("Down selects the next emoji; ⇧Enter pastes it like Enter", async () => {
		await search(":thu");
		await expectRows([["👍", "thumbsup"], ["👎", "thumbsdown"]]);
		await sol().press("down");
		await sol().press("shift+enter");
		await sol().expectEffects([{ kind: "insert", text: "👎" }, { kind: "hide" }]);
	});

	test("a pasted emoji comes first among equal matches, a copied one doesn't", async () => {
		await search(":thu");
		await expectRows([["👍", "thumbsup"], ["👎", "thumbsdown"]]);
		for (const [key, first] of [["cmd+enter", "👍"], ["alt+enter", "👍"], ["enter", "👎"]]) {
			await sol().press("down");
			const mark = await sol().effectsMark();
			await sol().press(key);
			await sol().expectEffects([{ kind: "hide" }], { since: mark });
			await sol().show();
			await search(":thu");
			await sol().expectRow(0, { text: first });
		}
	});

	test("⌘Enter and ⌥Enter copy what the row shows, say so and hide Sol", async () => {
		await sol().reset({ config: { emojiSkinTone: "medium" } });
		for (const [key, copied] of [["cmd+enter", "👍🏽"], ["alt+enter", ":thumbsup:"]]) {
			await search(":thu");
			await expectRows([["👍🏽", "thumbsup"]]);
			const mark = await sol().effectsMark();
			await sol().press(key);
			await sol().expectEffects([{ kind: "toast", text: "Copied" }, { kind: "hide" }], { since: mark });
			expect(await sol().clipboard()).toBe(copied);
			await sol().show();
			await sol().settled();
		}
		expect(await kinds()).not.toContain("insert");
	});

	test("an emoji has the skin tone from the settings; Enter pastes it so", async () => {
		await sol().reset({ config: { emojiSkinTone: "medium" } });
		await search(":wave");
		await sol().expectRow(0, { text: "👋🏽" });
		await sol().press("enter");
		await sol().expectEffects([{ kind: "insert", text: "👋🏽" }]);
	});

	test("without a match a row says so, and neither Enter nor a click does anything", async () => {
		await search(":qzx");
		expect(await sol().expectRow(0, { text: "No emoji for ':qzx'" })).toEqual(["No emoji for ':qzx'"]);
		await sol().expectGone("search-row-1");
		await expectEmojiFooter();
		for (const key of ["enter", "cmd+enter", "alt+enter", "shift+enter", "down", "enter"]) {
			await sol().press(key);
		}
		await sol().click("search-row-0");
		await sol().settled();
		await sol().expectRow(0, { text: "No emoji for ':qzx'" });
		// The first thing that happens is what the next match does.
		await search(":tada");
		await expectRows([["🎉", "tada"]]);
		await sol().press("enter");
		await sol().expectEffects([{ kind: "insert", text: "🎉" }]);
		expect((await kinds()).sort()).toEqual(["hide", "insert"]);
	});
});

describe("copying from the emoji picker", () => {
	async function openPicker(query: string) {
		await search("emoji picker");
		await sol().expectRow(0, { text: "Emoji Picker" });
		await sol().press("enter");
		await sol().waitForText("😀");
		await sol().settled();
		await sol().type(query);
	}

	test("⌘Enter copies the emoji and ⌥Enter its Slack shortcode", async () => {
		// 🤗 is `hugs` in our aliases, `hugging_face` in Slack
		for (const [key, copied] of [["cmd+enter", "🤗"], ["alt+enter", ":hugging_face:"]]) {
			await openPicker("hugs");
			await sol().waitForText("🤗");
			await sol().settled();
			const mark = await sol().effectsMark();
			await sol().press(key);
			await sol().expectEffects([{ kind: "toast", text: "Copied" }, { kind: "hide" }], { since: mark });
			expect(await sol().clipboard()).toBe(copied);
			await sol().show();
			await sol().settled();
		}
		expect(await kinds()).not.toContain("insert");
	});

	test("a symbol has no shortcode to copy: ⌥Enter says so and keeps Sol open", async () => {
		await openPicker("interpunct");
		await sol().waitForText("·");
		await sol().settled();
		const mark = await sol().effectsMark();
		await sol().press("alt+enter");
		await sol().expectEffects([{ kind: "toast", text: "· has no shortcode" }], { since: mark });
		await sol().press("cmd+enter");
		await sol().expectEffects([{ kind: "toast", text: "Copied" }, { kind: "hide" }], { since: mark });
		expect(await sol().clipboard()).toBe("·");
	});
});
