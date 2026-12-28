// Characterization (spec 0, step 3): user scripts in the config root's scripts/ folder, as
// Sol behaves today. Running one is recorded (`shell` or `appleScript`), never performed.
// Not pinned here: a script added or edited while Sol runs is not picked up (see
// docs/fork/e2e-step3.md, "Bugs found"); proving an absence would need a wait.

import { describe, expect, test } from "bun:test";
import { setupSol } from "../driver";

const HELLO = "#!/bin/bash\n# name: Say Hello\n# icon: 👋\necho hello\n";
const NIGHT = '-- dims nothing, only beeps\ntell application "System Events" to beep\n';

const sol = setupSol({
	scripts: {
		"hello.sh": HELLO,
		"night.applescript": NIGHT,
		"notes.txt": "# name: Not A Script\n",
	},
});

describe("scripts", () => {
	test("a shell script is listed by its name header and Enter runs it", async () => {
		await sol().type("say hello");
		await sol().expectRow(0, { text: "Say Hello" });
		expect(await sol().textsOf("search-row-0")).toEqual(expect.arrayContaining(["👋", "Script"]));
		await sol().press("enter");
		await sol().expectEffects([{ kind: "hide" }, { kind: "shell", script: HELLO }]);
	});

	test("an AppleScript without headers is named after its file, with the default icon", async () => {
		await sol().type("night");
		await sol().expectRow(0, { text: "night" });
		expect(await sol().textsOf("search-row-0")).toContain("💻");
		await sol().press("enter");
		await sol().expectEffects([{ kind: "appleScript", source: NIGHT }]);
		expect((await sol().effects()).map((e) => e.kind)).not.toContain("shell");
	});

	test("files with other extensions are not scripts", async () => {
		await sol().type("not a script");
		await sol().settled();
		expect((await sol().textsOf("search-row-0")) ?? []).not.toContain("Not A Script");
	});
});
