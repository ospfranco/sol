import { describe, expect, mock, test } from "bun:test";

// Draws a key with React Native, which bun can't load.
mock.module("components/Key", () => ({ Key: () => null }));
const { defaultShortcuts, normalizeShortcut, normalizeShortcutMap } = await import("./shortcuts");

describe("a shortcut is saved in one form", () => {
	for (const [typed, saved] of [
		["command+shift+k", "command+shift+k"],
		["cmd+K", "command+k"],
		["⌘+⌥+⌃+⇧+↩", "command+option+control+shift+return"],
		[" Command + Space ", "command+space"],
		["control+\uf700", "control+up"],
		["command++1", "command+1"],
		["", ""],
	]) {
		test(`${JSON.stringify(typed)} is ${JSON.stringify(saved)}`, () => {
			expect(normalizeShortcut(typed)).toBe(saved);
		});
	}

	test("the defaults are in that form", () => {
		expect(normalizeShortcutMap(defaultShortcuts)).toEqual(defaultShortcuts);
	});
});
