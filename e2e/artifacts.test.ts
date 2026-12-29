// Failure artifacts: a failing test leaves what an agent needs to debug it, and
// gathering them neither hangs nor hides the failure. Runs tests that fail on purpose
// (e2e/tools/fixtures/*.fixture.ts, never part of a normal run) in a child `bun test` and checks
// what they left: an expectation failing, a wait failing just before the time limit, the app
// dying mid-test, a reset failing after that, and a test stopped at bun's time limit.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "..");
const PNG = [0x89, 0x50, 0x4e, 0x47];

let dir: string;
let output = "";
let exitCode: number | null = null;
let seconds = 0;

beforeAll(async () => {
	dir = mkdtempSync(join(tmpdir(), "sol-e2e-artifacts-test-"));
	const started = Date.now();
	const child = Bun.spawn(
		["bun", "test", "./e2e/tools/fixtures/failing.fixture.ts", "./e2e/tools/fixtures/timeout.fixture.ts"],
		{
			cwd: REPO,
			env: { ...process.env, SOL_E2E_ARTIFACTS: dir, SOL_E2E_SLOW_GATHER: "a wait fails near the time limit" },
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
	exitCode = await child.exited;
	seconds = (Date.now() - started) / 1000;
	output = out + err;
}, 60_000);

afterAll(() => {
	rmSync(dir, { recursive: true, force: true });
});

const folder = (file: string, test: string) => join(dir, `tools-fixtures-${file}.fixture.ts`, test);
const size = (path: string) => (existsSync(path) ? statSync(path).size : -1);
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

describe("failure artifacts", () => {
	test("the failures are reported as failures, with where their artifacts are", () => {
		expect(exitCode).not.toBe(0);
		expect(output).toContain("(fail) outer > inner > an expectation fails");
		expect(output).toContain('Expected: "never this"');
		expect(output).toContain(`e2e artifacts (failed): ${folder("failing", "outer-inner-an-expectation-fails")}`);
		// Gathering is bounded: five failures, two app launches, well under the limit.
		expect(seconds).toBeLessThan(45);
	});

	test("a failed expectation leaves the tree, effects, clipboard, errors, logs, commands and a screenshot", () => {
		const at = folder("failing", "outer-inner-an-expectation-fails");
		for (const file of ["tree.json", "effects.json", "clipboard.json", "errors.json", "window.json", "commands.json", "error.txt", "summary.json", "debug-state.json"]) {
			expect({ file, size: size(join(at, file)) > 0 }).toEqual({ file, size: true });
		}
		expect([...readFileSync(join(at, "screenshot.png")).subarray(0, 4)]).toEqual(PNG);
		expect(size(join(at, "app.err.log"))).toBeGreaterThan(0);
		expect(size(join(at, "app.log"))).toBeGreaterThanOrEqual(0);
		expect(readFileSync(join(at, "error.txt"), "utf8")).toContain("never this");
		expect(json(join(at, "tree.json")).some((node: { text?: string }) => node.text === "2+2")).toBe(true);
		const commands = json(join(at, "commands.json")).map((c: { cmd: string; args?: { text?: string } }) => c.cmd + (c.args?.text ? ` ${c.args.text}` : ""));
		expect(commands).toContain("type 2+2");
		expect(commands.at(-1)).toBe("clipboard");
		expect(json(join(at, "summary.json"))).toMatchObject({ test: "outer > inner > an expectation fails", why: "failed", apps: [{ missing: [] }] });
	});

	test("a test failing near its time limit is reported with its own error, not as a timeout", () => {
		// Gathering for this test took over a second (SOL_E2E_SLOW_GATHER), past its 1.2 s limit.
		expect(output).toContain("timed out after 500 ms waiting for text never shown");
		expect(output).not.toContain("this test timed out after 1200ms");
		const at = folder("failing", "a-wait-fails-near-the-time-limit");
		expect([...readFileSync(join(at, "screenshot.png")).subarray(0, 4)]).toEqual(PNG);
		expect(json(join(at, "summary.json")).why).toBe("failed");
	});

	test("an app that died still leaves its logs and its last commands", () => {
		const at = folder("failing", "the-app-dies");
		expect(size(join(at, "app.err.log"))).toBeGreaterThan(0);
		const commands = json(join(at, "commands.json"));
		expect(commands.some((c: { args?: { text?: string } }) => c.args?.text === "5*5")).toBe(true);
		expect(commands.at(-1)).toMatchObject({ cmd: "tree", ok: false });
		expect(existsSync(join(at, "tree.json"))).toBe(false);
		expect(json(join(at, "summary.json")).apps[0].missing.length).toBeGreaterThan(0);
	});

	test("a reset that fails before a test leaves artifacts too", () => {
		const at = folder("failing", "reset-failed");
		expect(readFileSync(join(at, "error.txt"), "utf8")).toContain("bridge not open for reset");
		expect(size(join(at, "commands.json"))).toBeGreaterThan(0);
		expect(output).toContain("(fail) a test after the app died");
	});

	test("a test stopped at bun's time limit leaves artifacts", () => {
		const at = folder("timeout", "a-wait-outlasts-bun-s-time-limit");
		expect(json(join(at, "summary.json")).why).toContain("timed out");
		expect(size(join(at, "app.err.log"))).toBeGreaterThan(0);
		const commands = json(join(at, "commands.json"));
		expect(commands.some((c: { cmd: string; args?: { text?: string } }) => c.cmd === "type" && c.args?.text === "3*3")).toBe(true);
		expect(commands.some((c: { cmd: string }) => c.cmd === "tree")).toBe(true);
	});
});
