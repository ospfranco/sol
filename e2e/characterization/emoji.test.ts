// Characterization (spec 0, step 3): the emoji picker, as Sol behaves today. Copying from it, and
// `:shortcode` in the search bar: emoji-mode.test.ts.

import { describe, expect, test } from "bun:test";
import { setupSol } from "../driver";

const sol = setupSol();

async function openPicker() {
	await sol().show();
	await sol().settled();
	await sol().press("cmd+a");
	await sol().type("emoji picker");
	await sol().expectRow(0, { text: "Emoji Picker" });
	await sol().press("enter");
	await sol().waitForText("😀");
}

/** The emojis on screen, in order, each once. */
async function emojis(): Promise<string[]> {
	const texts = (await sol().tree()).filter((n) => !n.hidden).map((n) => n.text ?? "");
	return [...new Set(texts.filter((text) => /^\p{Extended_Pictographic}\S*$/u.test(text)))];
}

describe("emoji picker", () => {
	test("search by name; Enter inserts the selected emoji and hides @smoke", async () => {
		await openPicker();
		await sol().type("tada");
		await sol().waitForText("🎉");
		expect((await emojis())[0]).toBe("🎉");
		await sol().press("enter");
		await sol().expectEffects([{ kind: "hide" }, { kind: "insert", text: "🎉" }]);
	});

	test("arrows move through the grid", async () => {
		await openPicker();
		await sol().type("thumbs");
		await sol().waitForText("👎");
		const [, second] = await emojis();
		expect(second).toBeDefined();
		await sol().press("right");
		await sol().press("enter");
		await sol().expectEffects([{ kind: "insert", text: second }]);
	});

	test("a used emoji comes first next time", async () => {
		await openPicker();
		expect((await emojis()).slice(0, 2)).toEqual(["😀", "😃"]);
		await sol().type("tada");
		await sol().waitForText("🎉");
		await sol().press("enter");
		await sol().expectEffects([{ kind: "insert", text: "🎉" }]);
		await openPicker();
		expect((await emojis()).slice(0, 2)).toEqual(["🎉", "😀"]);
	});

	test("the skin tone setting applies to emojis that have one", async () => {
		await sol().reset({ config: { emojiSkinTone: "medium" } });
		await openPicker();
		await sol().type("wave");
		await sol().waitForText("👋🏽");
		const shown = await emojis();
		expect(shown).toContain("👋🏽");
		expect(shown).not.toContain("👋");
	});

	test("searches by Slack's shortcode, with or without a leading colon (spec 5)", async () => {
		await openPicker();
		for (const query of [":up", "up"]) {
			await sol().press("cmd+a");
			await sol().type(query);
			await sol().waitForText("👍");
			await sol().settled();
			// 🆙 `up`, then what starts with it, then words in a shortcode: 👍 is `thumbsup`
			const found = await emojis();
			expect(found[0]).toBe("🆙");
			expect(found.slice(0, 7)).toContain("👍");
		}
	});
});
