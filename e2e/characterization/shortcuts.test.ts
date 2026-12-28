// Global shortcuts of items: setting and clearing them in Settings → Items, and what pressing one does.
// The E2E app registers none with macOS: it records what it would register (`updateHotkeys`), takes the
// keys of a recording from the test, and `hotkey` presses a registered one.

import { describe, expect, test } from "bun:test";
import { type EffectMatch, setupSol, waitFor } from "../driver";

const SAFARI = "file:///Applications/Safari.app/";
const DEFAULTS = { lock: "command+option+q", emoji_picker: "command+control+space" };
/** How long Sol shows a recorded shortcut before the recorder closes, with time to spare. */
const RECORDER_CLOSES_MS = 5000;

/** A label in the recorder. */
const RECORDER = "Enter Key Combination";

const sol = setupSol();

describe("Settings → Items", () => {
	/** Opens the page with only the item called `name` in its list. */
	async function openItem(name: string) {
		await sol().type("sol settings");
		await sol().expectRow(0, { text: "Sol Settings" });
		await sol().press("enter");
		await sol().click({ text: "Items" });
		await sol().waitForText("Global Shortcuts");
		await sol().click("items-search");
		await sol().type(name);
		await sol().waitForText(name);
		await sol().settled();
	}

	const texts = async () => (await sol().tree()).filter((node) => !node.hidden).map((node) => node.text);

	/** Opens the recorder from the item's "Click to set", and presses `keys` in it. */
	async function record(keys: string) {
		await sol().click({ text: "Click to set" });
		await sol().waitForText(RECORDER);
		await sol().expectEffects([{ kind: "recordShortcut" }]);
		const mark = await sol().effectsMark();
		await sol().press(keys);
		return mark;
	}

	const recorderClosed = (timeout?: number) =>
		waitFor(async () => ((await texts()).includes(RECORDER) ? undefined : true), "the recorder to close", timeout);

	test("a recorded shortcut is registered and shown, and its cross clears it", async () => {
		await openItem("Safari");
		const recorded = await record("cmd+shift+k");
		await sol().expectEffects([{ kind: "updateHotkeys", hotkeys: { ...DEFAULTS, [SAFARI]: "command+shift+k" } }], { since: recorded });
		await recorderClosed(RECORDER_CLOSES_MS);
		expect(await texts()).toEqual(expect.arrayContaining(["⌘", "⇧", "k"]));
		expect(await texts()).not.toContain("Click to set");

		const mark = await sol().effectsMark();
		await sol().click("item-shortcut-clear");
		await sol().waitForText("Click to set");
		await sol().expectEffects([{ kind: "updateHotkeys", hotkeys: { ...DEFAULTS, [SAFARI]: "" } }], { since: mark });
	});

	test("a shortcut another item has is refused, and says so", async () => {
		await openItem("Safari");
		const mark = await record("cmd+alt+q"); // Lock's
		await sol().expectEffects([{ kind: "toast", variant: "error", text: "Shortcut already exists" }], { since: mark });
		await recorderClosed(RECORDER_CLOSES_MS);
		expect(await texts()).toContain("Click to set");
		expect((await sol().effects(mark)).map((effect) => effect.kind)).not.toContain("updateHotkeys");
	});

	test("Escape closes the recorder and sets nothing", async () => {
		await openItem("Safari");
		const mark = await record("escape");
		await recorderClosed();
		await sol().settled();
		expect(await texts()).toContain("Click to set"); // still in the settings
		expect(await sol().effects(mark)).toEqual([]);
	});
});

describe("pressing an item's shortcut while Sol is hidden", () => {
	const LINK = { id: "team-wiki", name: "Team Wiki", icon: "📚", color: "#007AFF", text: "https://wiki.example.com", type: "CUSTOM" };
	const HELLO = "# name: Say Hello\necho hello\n";
	const items: [what: string, id: string, effect: EffectMatch][] = [
		["an app opens", SAFARI, { kind: "openFile", path: /\/Applications\/Safari\.app\/?$/ }],
		["a command runs", "downloads_folder", { kind: "openURL", url: /\/Downloads\/?$/ }],
		["a quick link opens", LINK.id, { kind: "openURL", url: LINK.text }],
		["a script runs", "script-hello.sh", { kind: "shell", script: HELLO }],
	];

	async function pressHidden(id: string) {
		await sol().reset({
			config: {
				customItems: [LINK],
				shortcuts: Object.fromEntries([...items.map(([, item]) => item), "emoji_picker"].map((item, i) => [item, `command+option+${i + 1}`])),
			},
			scripts: { "hello.sh": HELLO },
		});
		await sol().hide();
		const mark = await sol().effectsMark();
		await sol().hotkey(id);
		return mark;
	}

	for (const [what, id, effect] of items) {
		test(`${what}, once, and Sol stays hidden`, async () => {
			const mark = await pressHidden(id);
			await sol().expectEffects([effect], { since: mark });
			await sol().settled();
			expect((await sol().effects(mark)).map((done) => done.kind)).toEqual([String(effect.kind)]);
			expect((await sol().window()).visible).toBe(false);
		});
	}

	test("the emoji picker shows", async () => {
		const mark = await pressHidden("emoji_picker");
		await sol().expectEffects([{ kind: "show" }], { since: mark });
		await sol().waitForText("😀");
	});
});
