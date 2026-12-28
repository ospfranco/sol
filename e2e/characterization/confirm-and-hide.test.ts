// Shut Down, Restart and Empty Trash run only on an answer to a question the user sees: hiding Sol
// takes the question back, their global shortcut shows it, and holding Enter doesn't answer it. The
// E2E build records AppleScripts instead of running them (e2e/PROTOCOL.md, "Effects").

import { describe, expect, test } from "bun:test";
import { setupSol } from "../driver";

const QUESTION = "Are you sure you want to proceed?";
const LINK = { id: "team-wiki", name: "Team Wiki", icon: "Book", color: "#007AFF", text: "https://wiki.example.com", type: "CUSTOM" };
const SHORTCUTS = { shut_down: "command+option+1", restart: "command+option+2", empty_trash: "command+option+3", [LINK.id]: "command+option+4" };
const COMMANDS = [
	{ name: "Shut Down", id: "shut_down", title: "Shut Down", script: 'tell application "Finder" to shut down' },
	{ name: "Restart", id: "restart", title: "Restart Computer", script: 'tell application "Finder" to restart' },
	{ name: "Empty Trash", id: "empty_trash", title: "Clear Trash", script: 'tell application "Finder" to empty trash' },
];

const sol = setupSol({ config: { shortcuts: SHORTCUTS, customItems: [LINK] } });

const texts = async () => (await sol().tree()).filter((node) => !node.hidden).map((node) => node.text);
const scripts = async () => (await sol().effects()).filter((effect) => effect.kind === "appleScript").map((effect) => effect.source);

async function ask(name: string) {
	await sol().type(name, "insert");
	await sol().expectRow(0, { text: name });
	await sol().press("enter");
	await sol().waitForText(QUESTION);
	await sol().settled();
}

describe("commands that ask first", () => {
	for (const { name, id, title, script } of COMMANDS) {
		test(`${name}: hiding Sol takes the question back, and Enter after that runs nothing`, async () => {
			await ask(name);
			await sol().hide();
			await sol().show();
			expect(await texts()).not.toContain(QUESTION);
			await sol().press("enter");
			await sol().settled();
			expect(await scripts()).toEqual([]);
		});

		test(`${name}: holding Enter asks but doesn't answer; a new press does`, async () => {
			await ask(name);
			await sol().repeat("enter");
			await sol().repeat("enter");
			await sol().settled();
			expect(await texts()).toContain(QUESTION);
			expect(await scripts()).toEqual([]);
			await sol().press("enter");
			await sol().expectEffects([{ kind: "appleScript", source: script }]);
		});

		test(`${name}: its global shortcut shows Sol with the question, all of it`, async () => {
			await sol().hide();
			const mark = await sol().effectsMark();
			await sol().hotkey(id);
			await sol().expectEffects([{ kind: "show" }], { since: mark });
			await sol().waitForText(title);
			expect(await scripts()).toEqual([]);
			// Its last button is on the panel: a click would fail on one outside it.
			await sol().click({ text: "Cancel" });
			await sol().settled();
			expect(await texts()).not.toContain(QUESTION);
			await sol().press("enter");
			await sol().settled();
			expect(await scripts()).toEqual([]);
		});
	}
});

describe("the global shortcut of a quick link", () => {
	test("deleting the link stops it", async () => {
		await sol().type("team wiki");
		await sol().expectRow(0, { text: LINK.name });
		const mark = await sol().effectsMark();
		await sol().press("shift+backspace");
		await sol().waitForText(QUESTION);
		await sol().press("enter");
		const { [LINK.id]: _, ...others } = SHORTCUTS;
		const [registered] = await sol().expectEffects([{ kind: "updateHotkeys" }], { since: mark });
		expect(registered.hotkeys).toEqual(others);
	});
});
