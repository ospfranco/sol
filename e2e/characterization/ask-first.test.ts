// What asks before it takes something away: deleting a quick link (⇧⌫) and restoring the default
// shortcuts. Shut Down, Restart and Empty Trash: confirm-and-hide.test.ts.

import { describe, expect, test } from "bun:test";
import { setupSol } from "../driver";

const QUESTION = "Are you sure you want to proceed?";
const WIKI = { id: "team-wiki", name: "Team Wiki", icon: "Apple", color: "#007AFF", text: "https://wiki.example.com", type: "CUSTOM" };
const SHORTCUTS = { [WIKI.id]: "command+option+4" };

const sol = setupSol({ config: { customItems: [WIKI], shortcuts: SHORTCUTS } });

const texts = async () => (await sol().tree()).filter((node) => !node.hidden).map((node) => node.text);
const hotkeysSince = async (mark: number) =>
	(await sol().effects(mark)).filter((effect) => effect.kind === "updateHotkeys").map((effect) => effect.hotkeys);

describe("⇧⌫ on a quick link", () => {
	async function ask() {
		await sol().type("team wiki");
		await sol().expectRow(0, { text: WIKI.name });
		await sol().press("shift+backspace");
		await sol().waitForText('Delete "Team Wiki"');
		await sol().settled();
	}

	test("Escape keeps the link, its shortcut and the query", async () => {
		const mark = await sol().effectsMark();
		await ask();
		await sol().press("escape");
		await sol().settled();
		expect(await texts()).not.toContain(QUESTION);
		await sol().expectElement("search-input", { text: "team wiki" });
		await sol().expectRow(0, { text: WIKI.name });
		expect(await hotkeysSince(mark)).toEqual([]);
		expect((await sol().window()).visible).toBe(true);
	});

	test("typing while it asks changes nothing behind it", async () => {
		await ask();
		await sol().type("x");
		await sol().settled();
		await sol().expectElement("search-input", { text: "team wiki" });
		expect(await texts()).toContain(QUESTION);
	});

	test("holding Escape closes the question only; a new press then hides Sol", async () => {
		await ask();
		await sol().press("escape");
		await sol().repeat("escape");
		await sol().repeat("escape");
		await sol().settled();
		expect((await sol().window()).visible).toBe(true);
		await sol().expectElement("search-input", { text: "team wiki" });
		expect(await texts()).not.toContain(QUESTION);
		await sol().press("escape");
		await sol().expectEffects([{ kind: "hide" }]);
	});

	test("without a query, where no row is selected, it asks nothing", async () => {
		// Used most, so it is the first of all items although none is shown
		await sol().reset({
			config: { customItems: [WIKI], shortcuts: SHORTCUTS },
			state: { frequencies: { [WIKI.id]: 50 } },
		});
		await sol().press("shift+backspace");
		await sol().settled();
		expect(await texts()).not.toContain(QUESTION);
		await sol().type("team wiki");
		await sol().expectRow(0, { text: WIKI.name });
	});
});

describe("Restore Defaults in Settings → Items", () => {
	async function ask() {
		await sol().type("sol settings");
		await sol().expectRow(0, { text: "Sol Settings" });
		await sol().press("enter");
		await sol().waitForText("Search Engine");
		await sol().click({ text: "Items" });
		await sol().waitForText("Global Shortcuts");
		await sol().settled();
		const mark = await sol().effectsMark();
		await sol().click({ text: "Restore Defaults" });
		await sol().waitForText(QUESTION);
		await sol().settled();
		expect(await hotkeysSince(mark)).toEqual([]);
		return mark;
	}

	test("Escape keeps the shortcuts and stays on the page", async () => {
		const mark = await ask();
		await sol().press("escape");
		await sol().settled();
		const shown = await texts();
		expect(shown).not.toContain(QUESTION);
		expect(shown).toContain("Global Shortcuts");
		expect(await hotkeysSince(mark)).toEqual([]);
	});

	test("Enter, or a click on Proceed, restores them", async () => {
		const mark = await ask();
		await sol().click({ text: "Proceed" });
		const [registered] = await sol().expectEffects([{ kind: "updateHotkeys" }], { since: mark });
		expect(registered.hotkeys).toMatchObject({ emoji_picker: "command+control+space" });
		expect(registered.hotkeys).not.toHaveProperty(WIKI.id);
		expect(await texts()).toContain("Global Shortcuts");

		const again = await sol().effectsMark();
		await sol().click({ text: "Restore Defaults" });
		await sol().waitForText(QUESTION);
		await sol().press("enter");
		await sol().expectEffects([{ kind: "updateHotkeys" }], { since: again });
	});
});
