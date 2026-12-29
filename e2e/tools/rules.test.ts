// The plain rules (scripts/e2e-rules.sh), on a small tree that keeps them all, with one bad line at a time.

import { afterAll, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const SCRIPT = resolve(import.meta.dir, "../../scripts/e2e-rules.sh");
const dir = mkdtempSync(join(tmpdir(), "e2e-rules-test-"));

function write(path: string, content: string) {
	mkdirSync(dirname(join(dir, path)), { recursive: true });
	writeFileSync(join(dir, path), `${content}\n`);
}

function rules() {
	const { status, stdout } = spawnSync(SCRIPT, [dir], { encoding: "utf8" });
	return { status, stdout };
}

const config = (name: string, settings = "") =>
	`isa = XCBuildConfiguration;\nbuildSettings = { ${settings} };\nname = ${name};`;
const PROJECT = "macos/sol.xcodeproj/project.pbxproj";
const TEST = "e2e/characterization/search.test.ts";

beforeEach(() => {
	for (const path of ["src", "macos", "e2e"]) rmSync(join(dir, path), { recursive: true, force: true });
	write(PROJECT, `${config("Debug")}\n${config("E2E", "FLAGS = SOL_E2E;")}`);
	write("index.js", 'import "./src/testing/bridge";');
	write("src/config.ts", "export const e2eBuild = getConstants().e2e;");
	write("src/testing/bridge.ts", "globalThis.SolE2E = {};");
	write("macos/sol-macOS/AppDelegate.swift", "#if SOL_E2E");
	write("e2e/driver/index.ts", "await Bun.sleep(5); // test.only in a comment of the driver");
	write(TEST, '// see calculator.test.ts\nimport { test } from "bun:test";\ntest("sleeps on it", () => {});');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("a tree that keeps the rules passes", () => {
	expect(rules()).toEqual({ status: 0, stdout: "ok\n" });
});

test("`it` as a parameter passes", () => {
	write(TEST, 'rows.find((it) => it.text === "x" || it["name"] || it.iffy || it.skipped);');
	expect(rules()).toEqual({ status: 0, stdout: "ok\n" });
});

const BAD: [rule: string, path: string, line: string][] = [
	["SOL_E2E must be set in the E2E", PROJECT, `${config("Release", "FLAGS = SOL_E2E;")}\n${config("E2E", "SOL_E2E")}`],
	["SOL_E2E must be set in the E2E", PROJECT, config("E2E")],
	["test mode outside", "src/stores/ui.store.tsx", "if (solNative.getConstants().e2e) return;"],
	["test mode outside", "src/stores/ui.store.tsx", 'import { freeze } from "../testing/clock";'],
	["test mode outside", "macos/sol-macOS/lib/MouseUtils.swift", "#if SOL_E2E"],
	["imports src/", TEST, 'import { clock } from "../../src/lib/clock";'],
	["imports src/", TEST, "const { clock } = await import(`../../src/lib/clock`);"],
	["imports src/", "e2e/driver/os.ts", 'require("../../src/lib/clock");'],
	["sleeps", TEST, "await Bun.sleep(100);"],
	["sleeps", TEST, "await sleep(100);"],
	["sleeps", TEST, "sleepSync(100);"],
	["sleeps", TEST, "setTimeout(done, 100);"],
	["debug state", TEST, "await sol().debugState();"],
	["debug state", TEST, "await sol().send(`state`);"],
	["only plain test", TEST, 'test.only("x", () => {});'],
	["only plain test", TEST, '\tit.skip("x", () => {});'],
	["only plain test", TEST, 'it.skipIf(true)("x", () => {});'],
	["only plain test", TEST, 'it["only"]("x", () => {});'],
	["only plain test", TEST, 'test.concurrent.skip("x", () => {});'],
	["only plain test", TEST, 'test.serial.only("x", () => {});'],
	["only plain test", TEST, 'describe.each([1])("x", () => {});'],
	["only plain test", TEST, 'test["skip"]("x", () => {});'],
	["only plain test", TEST, 'xit("x", () => {});'],
	["only plain test", TEST, 'xtest("x", () => {});'],
	["only plain test", TEST, 'xdescribe("x", () => {});'],
	["only plain test", TEST, 'test("x", () => {}, { retry: 2 });'],
];
for (const [rule, path, line] of BAD) {
	test(`refused: ${line.split("\n").at(-1)} (${path})`, () => {
		write(path, line);
		const { status, stdout } = rules();
		expect(stdout.match(/^NOT ALLOWED: .*/gm)).toEqual([expect.stringContaining(rule)]);
		expect(status).toBe(1);
	});
}

test("a folder that isn't there is an error, not a pass", () => {
	rmSync(join(dir, "src"), { recursive: true });
	expect(rules().status).toBe(1);
	rmSync(join(dir, "e2e"), { recursive: true });
	expect(rules().stdout).toContain("no e2e tests found");
});
