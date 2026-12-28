// Several Sols side by side, as when test files run in parallel, next to the user's own work: none
// takes the focus, and each has its own search, clipboard and effects.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { Sol, watchFrontmost } from "./driver";

let a: Sol;
let b: Sol;
const frontmost = watchFrontmost();

beforeAll(async () => {
	const launched = await Promise.allSettled([Sol.launch(), Sol.launch()]);
	const started = launched.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
	const failed = launched.find((r) => r.status === "rejected");
	if (failed) {
		await Promise.all(started.map((sol) => sol.quit()));
		throw failed.reason;
	}
	[a, b] = started;
}, 30_000);

afterAll(async () => {
	await Promise.all([a?.quit(), b?.quit()]);
});

test("neither instance ever became the frontmost app or got a key window, and they share nothing", async () => {
	// The watcher has run since the file loaded, so both launches are covered.
	await a.show();
	await b.show();
	await a.type("1+1");
	await a.waitForText("2");
	await b.type("2*3");
	await b.waitForText("6");
	expect((await b.tree()).map((n) => n.text)).not.toContain("1+1");
	expect((await a.tree()).map((n) => n.text)).not.toContain("2*3");

	await a.press("enter"); // copies the result and hides
	await a.expectEffects([{ kind: "hide" }, { kind: "toast", text: "Copied to clipboard" }]);
	expect(await a.clipboard()).toBe("2");
	expect(await b.clipboard()).toBeNull();
	expect((await b.effects()).map((e) => e.kind)).not.toContain("hide");
	expect((await a.window()).visible).toBe(false);
	expect((await b.window()).visible).toBe(true);
	await a.show();

	await b.press("cmd+a");
	await b.type("safari");
	await b.expectRow(0, { text: "Safari" });
	await b.click("search-row-0"); // a click doesn't take the focus either
	await b.expectEffects([{ kind: "openFile", path: /Safari\.app/ }]);
	expect((await a.effects()).map((e) => e.kind)).not.toContain("openFile");

	for (const sol of [a, b]) expect(await sol.window()).toMatchObject({ key: false, appActive: false });
	const seen = await frontmost.stop();
	expect(seen.has(a.pid)).toBe(false);
	expect(seen.has(b.pid)).toBe(false);
});
