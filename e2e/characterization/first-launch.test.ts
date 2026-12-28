// The first launch, without any saved file: Sol welcomes the user, lets them pick the global shortcut
// and ends on the search. An app of its own: a reset starts from a config.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { Sol } from "../driver";

let sol: Sol;

beforeAll(async () => {
	sol = await Sol.launch({ fixture: { base: "first-launch" }, readyText: "Welcome to your new launcher" });
}, 30_000);

afterAll(async () => {
	await sol?.quit();
});

test("onboarding picks a global shortcut and leads to the search; it doesn't come back @relaunch", async () => {
	await sol.press("enter");
	await sol.waitForText("Pick a global shortcut");
	await sol.press("down");
	await sol.expectEffects([{ kind: "setGlobalShortcut", key: "control" }]);
	await sol.press("enter");
	await sol.waitForText("Here are some shortcuts to get you started");
	await sol.press("enter");
	await sol.expectElement("search-input", { text: "" });
	await sol.settled(); // the field has taken the focus
	await sol.type("2+2");
	await sol.expectRow(0, { text: "4" });
	await sol.press("cmd+a");
	await sol.type("safari"); // apps too, without hiding Sol first
	await sol.expectRow(0, { text: "Safari" });

	await sol.relaunch(); // waits for the search field

	await sol.type("safari");
	await sol.expectRow(0, { text: "Safari" });
	await sol.expectEffects([{ kind: "setGlobalShortcut", key: "control" }]);
	await sol.expectNoErrors();
}, 30_000);
