// Protocol tests: what e2e/PROTOCOL.md promises that no test of Sol's own behaviour covers. The
// commands and seams those tests use (type, settled, screenshot, openFile, shell, …) are proven there.

import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setupSol } from "./driver";
import { coverage } from "./driver/coverage";

const sol = setupSol();

describe("reset", () => {
	test("fails when test errors arrive after the previous test ended", async () => {
		await sol().type("hallo welt");
		await sol().settled();
		// Not waited for: the translation fails after this point, as if the test had ended.
		await sol().press("shift+enter");
		await expect(sol().reset()).rejects.toThrow(
			/after the previous test ended[\s\S]*translate\.google\.com/,
		);
	});

	test("starts the next test from the ready state, whatever the last one left", async () => {
		await sol().type("3*3");
		await sol().expectRow(0, { text: "9" });
		await sol().press("enter");
		await sol().expectEffects([{ kind: "hide" }, { kind: "toast", text: /Copied/ }]);
		expect(await sol().clipboard()).toBe("9");
		await sol().reset();
		expect(await sol().effects()).toEqual([]);
		expect(await sol().clipboard()).toBeNull();
		expect(await sol().textsOf("search-input")).toEqual([""]);
		expect(await sol().textsOf("search-row-0")).toBeUndefined();
		const window = await sol().window();
		expect(window.visible && window.inputFocused).toBe(true);
	});

	test("applies the fixture's app list instead of /Applications", async () => {
		await sol().reset({
			apps: [{ name: "Zebra Notes", path: "/Applications/Zebra Notes.app" }],
		});
		await sol().type("zebra");
		await sol().expectRow(0, { text: "Zebra Notes" });
		await sol().reset();
		await sol().type("zebra");
		await sol().settled();
		expect((await sol().textsOf("search-row-0")) ?? []).not.toContain(
			"Zebra Notes",
		);
	});
});

describe("reset after a hidden panel", () => {
	// Showing the panel makes the app save its config; reset shows it before writing the
	// fixture, so the previous test's settings can't overwrite the next fixture's.
	test("a reset after a hidden panel loads the fixture's settings, not the previous ones", async () => {
		await sol().reset({ config: { searchEngine: "duckduckgo" } });
		await sol().type("qwxzv");
		await sol().settled();
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openURL", url: "https://duckduckgo.com/?q=qwxzv" }, { kind: "hide" }]);
		await sol().reset(); // the panel is hidden now
		await sol().type("qwxzv");
		await sol().settled();
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openURL", url: "https://google.com/search?q=qwxzv" }]);
	});
});

describe("click", () => {
	test("fails for an element that isn't there", async () => {
		await expect(sol().click({ text: "No Such Button" })).rejects.toThrow(/no visible element/);
		await expect(sol().click("no-such-id")).rejects.toThrow(/no visible element/);
	});
});

describe("keys", () => {
	test("⌘A and ⌘C in the field copy its text; ⌘V pastes it back", async () => {
		await sol().type("hello world");
		await sol().press("cmd+a");
		await sol().press("cmd+c");
		expect(await sol().clipboard()).toBe("hello world");
		await sol().press("backspace");
		await sol().expectElement("search-input", { text: "" }); // the field itself, now empty
		await sol().press("cmd+v");
		await sol().expectElement("search-input", { text: "hello world" });
	});
});

describe("recorded instead of performed", () => {
	test("opening a URL", async () => {
		await sol().type("example.com");
		await sol().expectRow(0, { text: "Open URL" });
		await sol().press("enter");
		await sol().expectEffects([
			{ kind: "openURL", url: "https://example.com" },
			{ kind: "hide" },
		]);
	});
});

describe("network", () => {
	test("a request without a recording fails and is reported as a test error", async () => {
		await sol().type("hallo welt");
		await sol().settled();
		await sol().press("shift+enter");
		await sol().expectErrors([
			{ kind: "network", url: /^https:\/\/translate\.google\.com/ },
		]);
	});
});

describe("clock", () => {
	test("an invalid fixture time is a test error", async () => {
		await sol().reset({ clock: "not a time" });
		await sol().expectErrors([
			{ kind: "js", message: /invalid time in e2e\/clock\.json/ },
		]);
	});

	test("the fixture's time is the app's time, and the bridge can move it", async () => {
		await sol().reset({ clock: "2026-12-19T10:00:00Z" });
		await sol().type("10:00 PST");
		await sol().expectElement("search-temporary-result", {
			text: "Sat 19 Dec 10:00",
		});
		await sol().clock({ set: "2027-03-03T10:00:00Z" });
		await sol().press("cmd+a");
		await sol().type("10:00 PST");
		await sol().expectElement("search-temporary-result", {
			text: "Wed 03 Mar 10:00",
		});
	});
});

describe("coverage", () => {
	test("lists the source files run since the last reset, and writes the native profile", async () => {
		const profile = join(sol().configRoot, "coverage-test.profraw");
		await coverage(sol(), { reset: true });
		await sol().type("2+2");
		await sol().expectRow(0, { text: "4" });
		const typed = await coverage(sol(), { reset: true, profile });
		expect(typed.instrumented.js || typed.instrumented.native).toBe(true);
		if (typed.instrumented.js) expect(typed.files.length).toBeGreaterThan(0);
		if (typed.instrumented.native) {
			expect(typed.profile).toBe(profile);
			expect(existsSync(profile)).toBe(true);
		}
		// Nothing typed since: (much) less ran. An implementation without JS coverage lists none.
		const idle = await coverage(sol());
		if (typed.instrumented.js) expect(idle.files.length).toBeLessThan(typed.files.length);
		else expect(idle.files).toEqual([]);
	});

	test("refuses a profile path that isn't absolute", async () => {
		await expect(coverage(sol(), { profile: "relative.profraw" })).rejects.toThrow("absolute");
	});
});
