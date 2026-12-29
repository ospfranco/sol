// Characterization: quick links (the app's "custom items"): create, open,
// edit and delete, as Sol behaves today, bugs included (marked "Today:").

import { describe, expect, test } from "bun:test";
import { setupSol, COMMAND } from "../driver";

const WIKI = {
	id: "team-wiki",
	name: "Team Wiki",
	icon: "📚",
	color: "#007AFF",
	text: "https://wiki.example.com",
	type: "CUSTOM",
};

const sol = setupSol({ config: { customItems: [WIKI] } });

async function openCreateForm() {
	await sol().type("create quick link");
	await sol().expectRow(0, { text: "Create Quick Link" });
	await sol().press("enter");
	await sol().expectElement("quick-link-name", { text: "" });
	await sol().settled(); // the Name field has taken the focus
}

describe("quick links", () => {
	test("a quick link is listed by name and Enter opens its link @smoke", async () => {
		await sol().type("wiki");
		await sol().expectRow(0, { text: "Team Wiki" });
		await sol().press("enter");
		await sol().expectEffects([
			{ kind: "hide" },
			{ kind: "openURL", url: "https://wiki.example.com" },
		]);
	});

	test("the footer offers edit and delete for a quick link", async () => {
		await sol().type("wiki");
		await sol().expectRow(0, { text: "Team Wiki" });
		await sol().key(COMMAND);
		const footer = await sol().expectElement("search-footer", { text: "Edit" });
		expect(footer).toContain("Edit");
		expect(footer).toContain("Delete");
	});

	test("create: the form adds a quick link that search then finds", async () => {
		await openCreateForm();
		await sol().type("My Docs");
		await sol().click("quick-link-link");
		await sol().type("https://docs.example.com");
		await sol().expectElement("quick-link-link", { text: "https://docs.example.com" });
		await sol().click({ text: "Create" });
		// Creating returns to an empty search.
		await sol().expectElement("search-input", { text: "" });
		await sol().type("my docs");
		await sol().expectRow(0, { text: "My Docs" });
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openURL", url: "https://docs.example.com" }]);
	});

	test("Tab in the create form moves to the Link field, and back", async () => {
		await openCreateForm();
		await sol().type("My Docs");
		await sol().press("tab");
		await sol().type("x");
		await sol().expectElement("quick-link-link", { text: "x" });
		await sol().expectElement("quick-link-name", { text: "My Docs" });
		await sol().press("tab");
		await sol().press("cmd+a");
		await sol().type("y");
		await sol().expectElement("quick-link-name", { text: "y" });
		await sol().expectElement("quick-link-link", { text: "x" });
	});

	test("edit: ⌘E opens the filled-in form and Update renames the link", async () => {
		await sol().type("wiki");
		await sol().expectRow(0, { text: "Team Wiki" });
		await sol().press("cmd+e");
		await sol().expectElement("quick-link-name", { text: "Team Wiki" });
		await sol().expectElement("quick-link-link", { text: "https://wiki.example.com" });
		await sol().settled(); // the Name field has taken the focus
		await sol().press("cmd+a");
		await sol().type("Team Handbook");
		await sol().click({ text: "Update" });
		await sol().expectElement("search-input", { text: "" });
		await sol().type("team");
		await sol().expectRow(0, { text: "Team Handbook" });
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openURL", url: "https://wiki.example.com" }]);
	});

	test("⇧⌫ asks, naming the quick link, and Enter deletes it; the query stays", async () => {
		await sol().type("team wiki");
		await sol().expectRow(0, { text: "Team Wiki" });
		await sol().press("shift+backspace");
		await sol().waitForText('Delete "Team Wiki"');
		await sol().settled();
		await sol().expectElement("search-input", { text: "team wiki" });
		await sol().expectRow(0, { text: "Team Wiki" });
		await sol().press("enter");
		await sol().settled();
		await sol().press("cmd+a");
		await sol().type("wiki");
		await sol().settled();
		const texts = (await sol().tree()).filter((n) => !n.hidden).map((n) => n.text);
		expect(texts).not.toContain("Team Wiki");
	});

	test("a quick link without a link does nothing on Enter", async () => {
		await sol().reset({ config: { customItems: [{ ...WIKI, text: "" }] } });
		await sol().type("wiki");
		await sol().expectRow(0, { text: "Team Wiki" });
		await sol().press("enter");
		await sol().settled();
		expect((await sol().effects()).map((e) => e.kind)).not.toContain("openURL");
	});
});
