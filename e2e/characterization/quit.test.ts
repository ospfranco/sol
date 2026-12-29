// Quitting and restarting Sol: the commands, ⌘Q and the buttons in Settings → Access. The E2E app
// records both (`quit`, `relaunch`) and keeps running.

import { describe, test } from "bun:test";
import { setupSol } from "../driver";

// It opens the bundle that runs, wherever that is.
const RELAUNCH = { kind: "relaunch", path: /^\/.*\/sol-e2e\.app$/ };

// An app of its own: a build that doesn't record quitting is gone after this test.
describe("quit command", () => {
	const sol = setupSol();

	test("typing quit or exit lists it first, and Enter quits Sol", async () => {
		for (const query of ["quit", "exit"]) {
			await sol().reset();
			await sol().type(query);
			await sol().expectRow(0, { text: "Quit/Exit Sol" });
			await sol().press("enter");
			await sol().expectEffects([{ kind: "hide" }, { kind: "quit" }]);
		}
	});
});

describe("quit and restart", () => {
	const sol = setupSol();

	async function open(query: string, name: string) {
		await sol().type(query);
		await sol().expectRow(0, { text: name });
		await sol().press("enter");
		await sol().settled();
	}

	test("⌘Q quits Sol from the search, with or without text, and from other screens", async () => {
		await sol().press("cmd+q");
		await sol().expectEffects([{ kind: "quit" }]);
		const screens = [
			() => sol().type("safari"),
			() => open("sol settings", "Sol Settings"),
			() => open("create quick link", "Create Quick Link"),
			() => open("emoji", "Emoji Picker"),
		];
		for (const screen of screens) {
			await sol().reset();
			await screen();
			const mark = await sol().effectsMark();
			await sol().press("cmd+q");
			await sol().expectEffects([{ kind: "quit" }], { since: mark });
		}
	});

	test("typing restart sol or relaunch lists Restart Sol first, and Enter restarts it", async () => {
		for (const query of ["restart sol", "relaunch"]) {
			await sol().reset();
			await sol().type(query);
			await sol().expectRow(0, { text: "Restart Sol" });
			await sol().press("enter");
			await sol().expectEffects([{ kind: "hide" }, RELAUNCH]);
		}
	});

	test("Settings → Access has a button to restart Sol", async () => {
		await open("sol settings", "Sol Settings");
		await sol().click({ text: "Access" });
		await sol().expectElement("access-location");
		await sol().click({ text: "Restart Sol" });
		await sol().expectEffects([RELAUNCH]);
	});
});
