// What an older Sol saved for the commands and features removed since (docs/fork/specs/06-lean.md)
// neither breaks loading nor keeps their global hotkeys registered.

import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setupSol, waitFor } from "../driver";

const sol = setupSol();

const REMOVED = [
	"resize_fullscreen",
	"resize_right_half",
	"resize_left_half",
	"resize_top_half",
	"resize_bottom_half",
	"resize_top_left",
	"resize_top_right",
	"resize_bottom_left",
	"resize_bottom_right",
	"resize_left_third",
	"resize_center_third",
	"resize_right_third",
	"resize_left_two_thirds",
	"resize_right_two_thirds",
	"move_next_screen",
	"move_previous_screen",
	"move_to_previous_space",
	"move_to_next_space",
	"move_center",
	"agenda",
	"scratchpad",
	"process_manager",
	"hide_notch",
	"file_search",
	"clipboard_manager",
	"kill_all_apps",
	"generate_nano_id",
	"generate_uuid",
	"generate_lorem_ipsum",
	"start_google_meet",
	"check_for_updates",
	"developer_folder",
];

/** A different combination for each removed command, as Sol saves them. */
const removedShortcuts = Object.fromEntries(
	REMOVED.map((id, index) => [
		id,
		`control+${index < 26 ? "option" : "shift"}+${String.fromCharCode(97 + (index % 26))}`,
	]),
);

/** Commands that stay, and what Sol may not know (yet): an app, a script and a bookmark. */
const keptShortcuts = {
	downloads_folder: "command+option+l",
	lock: "command+option+q",
	"file:///Applications/Not%20Installed.app/": "command+option+1",
	"script-not-there.sh": "command+option+2",
	"https://example.com/not-imported": "command+option+3",
};

const defaultShortcuts = { lock: "command+option+q", emoji_picker: "command+control+space" };

/** Rewrites the config file, as an older Sol or an editor would. */
function writeShortcuts(shortcuts: Record<string, string>) {
	const file = join(sol().configRoot, "config.json");
	writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), shortcuts }));
}

/** The hotkeys of every registration since `mark`; at least one. */
async function registered(mark = 0) {
	await sol().expectEffects([{ kind: "updateHotkeys" }], { since: mark });
	await sol().settled();
	return (await sol().effects(mark)).filter((effect) => effect.kind === "updateHotkeys").map((effect) => effect.hotkeys);
}

async function openSettings() {
	await sol().type("sol settings");
	await sol().expectRow(0, { text: "Sol Settings" });
	await sol().press("enter");
	await sol().waitForText("Search engine");
	await sol().settled();
}

async function openDownloads() {
	await sol().type("downloads");
	await sol().expectRow(0, { text: "Downloads" });
	const mark = await sol().effectsMark();
	await sol().press("enter");
	await sol().expectEffects([{ kind: "openURL", url: /Downloads/ }], { since: mark });
}

describe("removed commands", () => {
	test("their saved shortcuts are dropped when Sol starts, all others stay @relaunch", async () => {
		writeShortcuts({ ...removedShortcuts, ...keptShortcuts });
		await sol().relaunch();
		for (const hotkeys of await registered()) expect(hotkeys).toEqual(keptShortcuts);
		await sol().show();
		await openDownloads();
	}, 30_000);

	test("the same when the config is reloaded", async () => {
		await openSettings();
		writeShortcuts({ ...removedShortcuts, ...keptShortcuts });
		const mark = await sol().effectsMark();
		await sol().click({ text: "Reload" });
		for (const hotkeys of await registered(mark)) expect(hotkeys).toEqual(keptShortcuts);
		await sol().press("escape");
		await sol().settled();
		await openDownloads();
	});

	test("without saved shortcuts, the default ones hold none of them @relaunch", async () => {
		await sol().relaunch();
		for (const hotkeys of await registered()) {
			expect(hotkeys).toEqual(defaultShortcuts);
		}
	}, 30_000);

	test("Restore defaults brings none of them back", async () => {
		await openSettings();
		await sol().click({ text: "Items" });
		await sol().waitForText("Restore defaults");
		const mark = await sol().effectsMark();
		await sol().click({ text: "Restore defaults" });
		await sol().waitForText("Are you sure you want to proceed?");
		await sol().click({ text: "Proceed" });
		for (const hotkeys of await registered(mark)) expect(hotkeys).toEqual(defaultShortcuts);
	});

	test("their old settings don't get in the way and stay in the files, the scratchpad's note too", async () => {
		const config = {
			calendarEnabled: true,
			showUpcomingEvent: true,
			scratchPadColor: "BLUE",
			hyperKeyEnabled: true,
			searchFolders: ["/not/there"],
			mediaKeyForwardingEnabled: false,
		};
		const state = { note: "remember the milk", calendar: { id: "x" }, clipboard: { saveHistory: true } };
		await sol().reset({ config, state });
		// Opening something saves both files again: state.json, then config.json with every setting.
		await openDownloads();
		const saved = await waitFor(async () => {
			const [inState, inConfig] = ["state.json", "config.json"].map((name) =>
				JSON.parse(readFileSync(join(sol().configRoot, name), "utf8")),
			);
			return inState.frequencies?.downloads_folder && inConfig.shortcuts ? { inState, inConfig } : undefined;
		}, "the opening to be saved");
		expect(saved).toMatchObject({ inState: state, inConfig: config });
	});
});
