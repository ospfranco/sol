// Sol's own commands: which one does what, and the confirmation before the three that can't be
// undone. The E2E build records every effect here instead of performing it: AppleScript, shell
// commands, URLs and the Wi-Fi password (e2e/PROTOCOL.md, "Effects"). Add a command only after
// checking in the code that what it does is recorded too. Quitting and restarting Sol: quit.test.ts;
// Paste as JSON: paste-as-json.test.ts.

import { describe, expect, test } from "bun:test";
import { type EffectMatch, setupSol, waitFor } from "../driver";

const sol = setupSol();

const QUESTION = "Are you sure you want to proceed?";

async function find(name: string) {
	await sol().press("cmd+a");
	await sol().type(name, "insert");
	await sol().expectRow(0, { text: name });
}

async function texts() {
	return (await sol().tree()).filter((node) => !node.hidden).map((node) => node.text);
}

const scripts = async () => (await sol().effects()).filter((effect) => effect.kind === "appleScript");

describe("commands that ask first", () => {
	const commands = [
		{ name: "Shut Down", title: "Shut Down", script: 'tell application "Finder" to shut down', done: "Shutting down" },
		{ name: "Restart", title: "Restart Computer", script: 'tell application "Finder" to restart', done: "Restarting" },
		{ name: "Empty Trash", title: "Clear Trash", script: 'tell application "Finder" to empty trash', done: "Trash emptied" },
	];

	/** Runs the command and waits for its question; nothing may have happened yet. */
	async function ask(name: string, title: string) {
		await sol().press("enter");
		await sol().waitForText(QUESTION);
		expect(await texts()).toContain(title);
		await sol().settled();
		expect(await sol().effects()).toEqual([]);
	}

	/** Waits until the question is gone. */
	const closed = () =>
		waitFor(async () => ((await texts()).includes(QUESTION) ? undefined : true), "the question to be gone");

	for (const { name, title, script, done } of commands) {
		test(`${name}: nothing before the answer; Escape and Cancel do nothing, Enter runs it once`, async () => {
			await find(name);
			await ask(name, title);
			await sol().press("escape");
			await closed();
			await ask(name, title);
			await sol().click({ text: "Cancel" });
			await closed();
			await sol().settled();
			expect(await sol().effects()).toEqual([]);

			await ask(name, title);
			await sol().press("enter");
			await sol().expectEffects([{ kind: "appleScript", source: script }, { kind: "toast", variant: "success", text: done }]);
			await closed();
			await sol().settled();
			expect(await scripts()).toHaveLength(1);
		});
	}

	test("Proceed runs the command, once", async () => {
		const [{ name, title, script, done }] = commands;
		await find(name);
		await ask(name, title);
		await sol().click({ text: "Proceed" });
		await sol().expectEffects([{ kind: "appleScript", source: script }, { kind: "toast", text: done }]);
		await closed();
		await sol().settled();
		expect(await scripts()).toHaveLength(1);
	});
});

describe("commands that act at once", () => {
	const commands: [name: string, effect: EffectMatch][] = [
		["Toggle system appearance", { kind: "appleScript", source: /set dark mode to (true|false)$/ }],
		["Sleep", { kind: "appleScript", source: 'tell application "Finder" to sleep' }],
		["Lock", { kind: "appleScript", source: /keystroke "q" using \{control down, command down\}$/ }],
		["AirDrop", { kind: "appleScript", source: /click menu item "AirDrop"/ }],
		["Downloads", { kind: "openURL", url: /\/Downloads\/?$/ }],
		["Desktop", { kind: "openURL", url: /\/Desktop\/?$/ }],
		["Applications", { kind: "openURL", url: /^file:\/\/\/Applications\/?$/ }],
		["Pictures", { kind: "openURL", url: /\/Pictures\/?$/ }],
		["Documents", { kind: "openURL", url: /\/Documents\/?$/ }],
		["Copy Wi-Fi Password to Clipboard", { kind: "getWifiPassword" }],
		["Reveal Wi-Fi Password", { kind: "getWifiPassword" }],
		["Wallpaper", { kind: "shell", script: /^open x-apple\.systempreferences:com\.apple\.Wallpaper/ }],
		["Sound", { kind: "openURL", url: /\/Sound\.prefPane\/?$/ }],
	];
	for (const [name, effect] of commands) {
		test(`${name}, and Sol hides`, async () => {
			await find(name);
			await sol().press("enter");
			await sol().expectEffects([effect, { kind: "hide" }]);
			await sol().settled();
			expect((await sol().effects()).filter((done) => done.kind === effect.kind)).toHaveLength(1);
		});
	}
});
