// Hiding Sol and bringing it back while the app is still busy. A hide clears the query; text
// typed after Sol is shown again must stay, although the app may handle that text before it
// handles the hide (docs/fork/e2e-step5.md, "The app's guard"). The app takes input as it
// arrives here (SOL_E2E_INPUT_AT_ONCE), as from a user, and after each key or typed text its
// logic stays busy for BUSY_MS. The race is only there if hiding, showing and typing all land
// within that time: a test whose race wasn't there fails and says so (`stillBusy`), but for one, marked below.

import { describe, expect, test } from "bun:test";
import { type Delivered, type Sol, setupSol, waitFor } from "../driver";

const BUSY_MS = 300;

/** Waits until the key pressed before it has hidden Sol. */
const hidden = (sol: Sol) =>
	waitFor(async () => ((await sol.window()).visible ? undefined : true), "the panel to hide");

/**
 * In the real app each hide tells the logic twice that Sol is hidden: hiding takes the keyboard
 * from the panel, which then hides once more. Here the panel never has the keyboard, so the test
 * hides it a second time.
 */
const hideAgain = (sol: Sol) => sol.hide();

/**
 * Fails unless the app's logic was still busy with the key that hid Sol when this input reached Sol,
 * so it hadn't handled the hide. `waits`: how many of its busy times were left then, that key's and
 * those of the input after it.
 */
async function stillBusy(input: Promise<Delivered>, waits = 1) {
	const { logicWaits = 0 } = await input;
	if (logicWaits < waits) {
		throw new Error(`the race was not there: ${logicWaits} of ${waits} busy times left (a machine too slow for BUSY_MS?)`);
	}
}

/** Shows Sol and types, all before the app has handled the hide. */
async function showAndType(sol: Sol, text: string, waits = 1) {
	await hideAgain(sol);
	await sol.show();
	await stillBusy(sol.type(text), waits);
}

async function expectQuery(sol: Sol, query: string) {
	await sol.settled();
	expect((await sol.textsOf("search-input"))?.[0]).toBe(query);
	expect((await sol.window()).visible).toBe(true);
}

/** Opens the item called `name`, whose own screen then shows `text`. */
async function open(sol: Sol, name: string, text: string) {
	await sol.type(name);
	await sol.expectRow(0, { text: name });
	await sol.press("enter");
	await sol.waitForText(text);
	await sol.settled();
}

/**
 * Brings Sol back and types at once. After a hide the app can't fully guard (from another screen
 * than the search, or by the hotkey) what is typed that early may be lost (docs/fork/e2e-step5.md,
 * "Still exposed"). The old text must not come back, alone or in front of the new.
 */
async function expectNoOldText(sol: Sol, waits = 1) {
	await showAndType(sol, "saf", waits);
	await sol.settled();
	expect((await sol.textsOf("search-input"))?.[0]).toMatch(/^(saf)?$/);
}

describe("reopening Sol while the app is busy", () => {
	const sol = setupSol(
		{},
		{ env: { SOL_E2E_INPUT_AT_ONCE: "1", SOL_E2E_BUSY_LOGIC_AFTER_INPUT_MS: String(BUSY_MS) } },
	);

	test("after Escape, the field holds only what is typed next", async () => {
		await sol().type("cal");
		await sol().press("escape");
		await hidden(sol());
		await showAndType(sol(), "saf");
		await expectQuery(sol(), "saf");
		await sol().expectRow(0, { text: "Safari" }); // the query, not only the field
	});

	/**
	 * Presses `key`, which hides Sol, with the last letter of "cal" still on its way to the app's
	 * logic. The app is busy with the key before (⌘1, which does nothing) when both arrive, so the
	 * letter waits behind `key`, and what is typed after the hide joins it, ahead of the hide.
	 */
	async function hideWithTextOnItsWay(key: string) {
		await sol().type("ca");
		await sol().settled();
		await sol().press("cmd+1");
		await sol().press(key);
		await sol().type("l");
		await hidden(sol());
	}

	test("after Escape, text typed next isn't wiped when the app sees it before the hide", async () => {
		await hideWithTextOnItsWay("escape");
		await showAndType(sol(), "saf", 2);
		await expectQuery(sol(), "saf");
		await sol().expectRow(0, { text: "Safari" }); // the query, not only the field
	});

	test("the same after Enter launched an app", async () => {
		await hideWithTextOnItsWay("enter");
		await sol().expectEffects([{ kind: "openFile", path: /Cal/ }, { kind: "hide" }]);
		await showAndType(sol(), "saf", 2);
		await expectQuery(sol(), "saf");
		await sol().expectRow(0, { text: "Safari" }); // the query, not only the field
	});

	test("Escape from the emoji picker leaves none of its text", async () => {
		await open(sol(), "Emoji Picker", "😀");
		await sol().type("smi");
		await sol().settled();
		await sol().press("cmd+1");
		await sol().press("escape");
		await hidden(sol());
		await expectNoOldText(sol());
	});

	test("after Enter inserted an emoji from the search, the field holds only what is typed next", async () => {
		await sol().type(":smi");
		await sol().settled();
		await sol().press("enter");
		await hidden(sol());
		await sol().expectEffects([{ kind: "hide" }, { kind: "insert" }]);
		await showAndType(sol(), "saf");
		await expectQuery(sol(), "saf");
		await sol().expectRow(0, { text: "Safari" }); // the query, not only the field
	});

	test("after a hide by the hotkey, old text isn't kept in front of what is typed next", async () => {
		await sol().type("ca");
		await sol().settled();
		await sol().press("cmd+1");
		await sol().type("l");
		await sol().hide();
		await expectNoOldText(sol(), 2);
	});

	test("without typing, the field is empty: Escape", async () => {
		await sol().type("cal");
		await sol().press("escape");
		await hidden(sol());
		await hideAgain(sol());
		await stillBusy(sol().show());
		await expectQuery(sol(), "");
		await sol().press("cmd+z"); // undo doesn't bring the old text back either
		await expectQuery(sol(), "");
	});

	// The exception: there is no race here, as nothing is pressed after the app has settled.
	test("without typing, the field is empty: the global hotkey or a click elsewhere", async () => {
		await sol().type("cal");
		await sol().settled();
		await sol().hide();
		await hideAgain(sol());
		await sol().show();
		await expectQuery(sol(), "");
	});

	test("a calculator result's query is kept", async () => {
		await sol().type("2+2");
		await sol().settled();
		await sol().press("escape");
		await hidden(sol());
		await hideAgain(sol());
		await stillBusy(sol().show());
		await expectQuery(sol(), "2+2");
		expect(await sol().textsOf("search-temporary-result")).toEqual(["4", "2+2"]);
	});
});

// Here the main thread is busy too, for longer than the app's logic: what is typed reaches the logic
// only after it has handled the hide, when another screen's field is gone, and its text with it.
describe("reopening Sol while the app and its main thread are busy", () => {
	const sol = setupSol(
		{},
		{
			env: {
				SOL_E2E_INPUT_AT_ONCE: "1",
				SOL_E2E_BUSY_LOGIC_AFTER_INPUT_MS: String(BUSY_MS / 2),
				SOL_E2E_BUSY_AFTER_INPUT_MS: String(BUSY_MS),
			},
		},
	);

	test("after Escape, the field holds only what is typed next", async () => {
		await sol().type("cal");
		await sol().settled();
		await sol().press("escape");
		await hidden(sol());
		await showAndType(sol(), "saf");
		await expectQuery(sol(), "saf");
	});

	test("Enter in the emoji picker leaves none of its text", async () => {
		await open(sol(), "Emoji Picker", "😀");
		await sol().type("smi");
		await sol().settled();
		await sol().press("enter");
		await hidden(sol());
		await expectNoOldText(sol());
	});
});

// Here the logic is busy for longer than the main thread: it handles the hide first, and then, before
// it has drawn the search, what was typed in the field of the screen that is about to go.
describe("reopening Sol while its main thread is busy, and the app for longer", () => {
	const sol = setupSol(
		{},
		{
			env: {
				SOL_E2E_INPUT_AT_ONCE: "1",
				SOL_E2E_BUSY_LOGIC_AFTER_INPUT_MS: String(BUSY_MS * 2),
				SOL_E2E_BUSY_AFTER_INPUT_MS: String(BUSY_MS / 2),
			},
		},
	);

	test("Enter in the emoji picker leaves none of its text", async () => {
		await open(sol(), "Emoji Picker", "😀");
		await sol().type("smi");
		await sol().settled();
		await sol().press("enter");
		await hidden(sol());
		await expectNoOldText(sol());
	});
});
