// Settings → Open at login: the switch shows what macOS says, not what was chosen, and Sol tells
// when macOS doesn't do what was asked. The E2E build records the switching; the status comes from
// the fixture (e2e/permissions.json).

import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setupSol } from "../driver";

const sol = setupSol();

const ON = "launch-at-login-on";
const OFF = "launch-at-login-off";
const FILE = "e2e/permissions.json";

type Status = "enabled" | "requiresApproval" | "notRegistered" | "notFound";
const answer = (launchAtLogin: Status) => JSON.stringify({ launchAtLogin });

async function openSettings() {
	await sol().type("sol settings");
	await sol().expectRow(0, { text: "Sol Settings" });
	await sol().press("enter");
	await sol().waitForText("Open at login");
}

const chosen = () => JSON.parse(readFileSync(join(sol().configRoot, "config.json"), "utf8")).launchAtLogin;

describe("Open at login", () => {
	test("switches it on and off", async () => {
		await openSettings();
		await sol().click(OFF);
		await sol().expectElement(ON);
		await sol().click(ON);
		await sol().expectElement(OFF);
		const effects = await sol().effects();
		expect(effects.filter(({ kind }) => kind === "setLaunchAtLogin").map(({ enabled }) => enabled)).toEqual([true, false]);
		expect(effects.map(({ kind }) => kind)).not.toContain("toast");
	});

	test("shows it off once it was switched off in System Settings, and leaves it and the choice so", async () => {
		await openSettings();
		await sol().click(OFF);
		await sol().expectElement(ON);
		await sol().hide();
		writeFileSync(join(sol().configRoot, FILE), answer("requiresApproval"));
		const mark = await sol().effectsMark();
		await sol().show();
		await openSettings();
		await sol().expectElement(OFF);
		expect((await sol().effects(mark)).map(({ kind }) => kind)).toEqual(["show"]);
		expect(chosen()).toBe(true);
	});

	test("says so when macOS doesn't switch it on", async () => {
		await sol().reset({ files: { [FILE]: answer("notRegistered") } });
		await openSettings();
		await sol().click(OFF);
		await sol().expectEffects([
			{ kind: "setLaunchAtLogin", enabled: true },
			{ kind: "toast", variant: "error", text: /Could not switch on Open at login/ },
		]);
		await sol().waitForText(/the next time it starts/);
		await sol().expectElement(OFF);
		expect(chosen()).toBe(true);
	});

	test("says so when it needs approval in System Settings", async () => {
		await sol().reset({ files: { [FILE]: answer("requiresApproval") } });
		await openSettings();
		await sol().click(OFF);
		await sol().expectEffects([{ kind: "toast", text: /System Settings/ }]);
		await sol().waitForText(/^Needs your approval in System Settings/);
		await sol().expectElement(OFF);
		expect(chosen()).toBe(true);
	});
});
