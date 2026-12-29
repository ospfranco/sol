// The quick-link form stays open with its text while Sol is hidden, so an address can be copied
// elsewhere; saving it or Escape ends it. Creating, opening and deleting links: quick-links.test.ts.

import { describe, expect, test } from "bun:test";
import { setupSol } from "../driver";

const WIKI = { id: "team-wiki", name: "Team Wiki", icon: "Apple", color: "#007AFF", text: "https://wiki.example.com", type: "CUSTOM" };
const DOCS = "https://docs.example.com";

const sol = setupSol({ config: { customItems: [WIKI], shortcuts: { empty_trash: "command+option+3" } } });

async function openForm(query: string, row: string, key: string) {
	await sol().press("cmd+a");
	await sol().type(query);
	await sol().expectRow(0, { text: row });
	await sol().press(key);
	await sol().expectElement("quick-link-name");
	await sol().settled(); // the Name field has taken the focus
}
const openNew = () => openForm("create quick link", "Create Quick Link", "enter");
const openWiki = () => openForm("wiki", "Team Wiki", "cmd+e");

async function hideAndShow() {
	await sol().hide();
	await sol().show();
}

async function expectForm(name: string, link: string) {
	await sol().expectElement("quick-link-name", { text: name });
	await sol().expectElement("quick-link-link", { text: link });
}

/** Back in the search, which finds the link called `name` and opens `url`. */
async function expectLink(name: string, url: string) {
	await sol().expectElement("search-input", { text: "" });
	await sol().type(name);
	await sol().expectRow(0, { text: name });
	await sol().press("enter");
	await sol().expectEffects([{ kind: "openURL", url }]);
}

describe("the quick-link form", () => {
	test("a new link: what was typed is there when Sol opens again, and typing goes on", async () => {
		await openNew();
		await sol().type("My Docs");
		await sol().press("tab");
		await sol().type("https://");
		await hideAndShow();
		await expectForm("My Docs", "https://");
		await sol().type("docs.example.com");
		await expectForm("My Docs", DOCS);
		await sol().click({ text: "Create" });
		await expectLink("My Docs", DOCS);
	});

	test("an edited link: the change is there when Sol opens again, and Update saves it", async () => {
		await openWiki();
		await sol().press("cmd+a");
		await sol().type("Handbook");
		await hideAndShow();
		await expectForm("Handbook", WIKI.text);
		await sol().click({ text: "Update" });
		await expectLink("Handbook", WIKI.text);
	});

	test("after saving, Sol opens on the search again", async () => {
		await openWiki();
		await sol().click({ text: "Update" });
		await sol().expectElement("search-input", { text: "" });
		await hideAndShow();
		await sol().expectElement("search-input", { text: "" });
		await sol().expectGone("quick-link-name");
	});

	test("a question lies on top of the form: a click on it doesn't reach the fields", async () => {
		await openNew();
		await sol().hotkey("empty_trash");
		await sol().waitForText("Clear Trash");
		await sol().settled();
		await sol().click({ text: "Clear Trash" }); // the Link field is behind it
		await sol().press("escape");
		await sol().settled();
		await sol().type("x");
		await expectForm("x", "");
	});

	test("Escape drops what was typed", async () => {
		await openNew();
		await sol().type("My Docs");
		await sol().press("escape");
		await sol().expectElement("search-input", { text: "" });
		await hideAndShow();
		await sol().expectElement("search-input", { text: "" });
		await openNew();
		await expectForm("", "");
	});

	test("Escape from editing: the next new link starts empty and leaves the old one alone", async () => {
		await openWiki();
		await sol().press("escape");
		await sol().expectElement("search-input", { text: "" });
		await openNew();
		await expectForm("", "");
		await sol().type("My Docs");
		await sol().press("tab");
		await sol().type(DOCS);
		await sol().click({ text: "Create" });
		await expectLink("My Docs", DOCS);
		await sol().show();
		await expectLink("Team Wiki", WIKI.text);
	});

	test("typing and Tab change nothing while a global shortcut's question shows over it", async () => {
		await openNew();
		await sol().type("My Docs");
		await sol().hotkey("empty_trash");
		await sol().waitForText("Clear Trash");
		await sol().type("xyz");
		await sol().press("tab");
		await sol().settled();
		await sol().press("escape");
		await sol().settled();
		expect((await sol().tree()).map(({ text }) => text)).not.toContain("Clear Trash");
		await expectForm("My Docs", "");
		await sol().type("!");
		await expectForm("My Docs!", "");
	});

	test("holding Escape on a question over it keeps the form and its text", async () => {
		await openNew();
		await sol().type("My Docs");
		await sol().hotkey("empty_trash");
		await sol().waitForText("Clear Trash");
		await sol().press("escape");
		await sol().repeat("escape");
		await sol().repeat("escape");
		await sol().settled();
		expect((await sol().tree()).map(({ text }) => text)).not.toContain("Clear Trash");
		await expectForm("My Docs", "");
		expect((await sol().window()).visible).toBe(true);
	});

	test("a link without an address isn't saved: Sol says so, and the form stays", async () => {
		await openNew();
		await sol().type("My Docs");
		await sol().click({ text: "Create" });
		await sol().expectEffects([{ kind: "toast", variant: "error", text: "A quick link needs a name and a link" }]);
		await expectForm("My Docs", "");
	});
});
