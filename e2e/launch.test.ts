// Launching: a fresh app starts from its fixture as `reset` would leave it,
// with no test errors on the way up (the driver checks that in `launch`).

import { afterAll, beforeAll, expect, test } from "bun:test";
import { Sol } from "./driver";

let sol: Sol;

beforeAll(async () => {
	sol = await Sol.launch({ fixture: { clock: "2027-03-03T10:00:00Z" } });
}, 30_000);

afterAll(async () => {
	await sol?.quit();
});

test("the fixture's clock holds from launch, before any reset", async () => {
	expect(await sol.clock({})).toBe("2027-03-03T10:00:00.000Z");
	await sol.type("10:00 PST");
	await sol.expectElement("search-temporary-result", {
		text: "Wed 03 Mar 10:00",
	});
	await sol.expectNoErrors();
});
