// Fails on purpose, for e2e/artifacts.test.ts: each test fails a different way and must leave its
// failure artifacts. Never part of a normal run (not named *.test.ts); run it alone with
// `bun test ./e2e/tools/fixtures/failing.fixture.ts`. Runs in this order (no --randomize): the
// third test kills the app, so the fourth one's reset fails.

import { describe, expect, test } from "bun:test";
import { setupSol } from "../../driver";

const sol = setupSol();

// Bun runs a nested describe's callback after the outer one's has returned.
describe("outer", () => {
	describe("inner", () => {
		test("an expectation fails", async () => {
			await sol().type("2+2");
			await sol().expectRow(0, { text: "4" });
			expect(await sol().clipboard()).toBe("never this");
		});
	});
});

// Fails 700 ms before its limit, and artifacts.test.ts makes gathering for it take over 1 s
// (SOL_E2E_SLOW_GATHER): gathering happens after the test, outside its limit, so bun still
// reports this error, not a timeout.
test("a wait fails near the time limit", async () => {
	await sol().type("7*7");
	await sol().waitForText("never shown", 500);
}, 1200);

test("the app dies", async () => {
	await sol().type("5*5");
	await sol().expectRow(0, { text: "25" });
	process.kill(sol().pid, "SIGKILL");
	await sol().expectRow(0, { text: "26" });
});

test("a test after the app died", async () => {
	expect(await sol().textsOf("search-input")).toEqual([""]);
});
