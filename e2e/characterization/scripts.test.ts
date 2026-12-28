// Characterization (spec 0, step 3): user scripts in the config root's scripts/ folder, as
// Sol behaves today. Running one is recorded (`shell` or `appleScript`), never performed.

import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setupSol, waitFor } from "../driver";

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
		// The row's own text, which VoiceOver reads, is all of it in one.
		expect((await sol().textsOf("search-row-0"))?.[0]).toBe("👋, Say Hello, Script");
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

	const folder = () => join(sol().configRoot, "scripts");
	const write = (file: string, name: string) => writeFileSync(join(folder(), file), `# name: ${name}\necho\n`);

	/** Waits until no row shows `name`, for the query typed before. */
	const gone = (name: string) =>
		waitFor(async () => {
			const texts = (await sol().tree()).filter((n) => !n.hidden).map((n) => n.text);
			return texts.includes(name) ? undefined : true;
		}, `the row ${name} to go`);

	test("a script added, edited and deleted while Sol runs shows up, changes and goes", async () => {
		await sol().type("fresh");
		await sol().settled();
		write("new.sh", "Fresh One");
		await sol().expectRow(0, { text: "Fresh One" });
		write("new.sh", "Fresh Two");
		await sol().expectRow(0, { text: "Fresh Two" });
		await gone("Fresh One");
		rmSync(join(folder(), "new.sh"));
		await gone("Fresh Two");
	});

	test("without a scripts folder it can read Sol runs and starts, and it loads the scripts once it can @relaunch", async () => {
		await sol().type("say hello");
		await sol().expectRow(0, { text: "Say Hello" });
		try {
			chmodSync(folder(), 0o000);
			await gone("Say Hello");
			await sol().relaunch();
			await sol().type("safari");
			await sol().expectRow(0, { text: "Safari" });
		} finally {
			chmodSync(folder(), 0o755);
		}
		await sol().press("cmd+a");
		await sol().type("say hello");
		await sol().expectRow(0, { text: "Say Hello" });
	}, 30_000);

	test("a scripts folder that is a link, or a script that is one, is followed", async () => {
		const elsewhere = join(sol().configRoot, "elsewhere");
		const script = join(elsewhere, "linked.sh");
		const put = (name: string) => writeFileSync(script, `# name: ${name}\necho\n`);
		mkdirSync(elsewhere);
		await sol().type("linked");
		await sol().settled();

		rmSync(folder(), { recursive: true });
		symlinkSync(elsewhere, folder());
		put("Linked One");
		await sol().expectRow(0, { text: "Linked One" });
		put("Linked Two");
		await sol().expectRow(0, { text: "Linked Two" });

		rmSync(folder());
		mkdirSync(folder());
		await gone("Linked Two");
		symlinkSync(script, join(folder(), "linked.sh"));
		await sol().expectRow(0, { text: "Linked Two" });
		put("Linked Three");
		await sol().expectRow(0, { text: "Linked Three" });
	});

	test("a script link that goes through another link is followed when that one changes", async () => {
		const place = (name: string) => join(sol().configRoot, name);
		for (const version of ["One", "Two"]) {
			mkdirSync(place(`version-${version}`));
			writeFileSync(join(place(`version-${version}`), "tool.sh"), `# name: Tool ${version}\necho\n`);
		}
		symlinkSync(place("version-One"), place("current"));
		symlinkSync(join(place("current"), "tool.sh"), join(folder(), "tool.sh"));
		await sol().type("tool");
		await sol().expectRow(0, { text: "Tool One" });
		rmSync(place("current"));
		symlinkSync(place("version-Two"), place("current"));
		await sol().expectRow(0, { text: "Tool Two" });
	});

	test("the config folder swapped for another: its scripts replace the old ones", async () => {
		const root = sol().configRoot;
		const [next, old] = [`${root}-next`, `${root}-old`];
		try {
			await Bun.$`cp -R ${root} ${next}`;
			rmSync(join(next, "scripts", "hello.sh"));
			writeFileSync(join(next, "scripts", "other.sh"), "# name: Say Other\necho\n");
			await sol().type("say");
			// Once Sol has seen this, no change from before the swap is still on its way to it.
			write("last.sh", "Say Last");
			await sol().waitForText("Say Last");
			await Bun.$`mv ${root} ${old} && mv ${next} ${root}`;
			await sol().waitForText("Say Other");
			await gone("Say Hello");
		} finally {
			for (const dir of [next, old]) rmSync(dir, { recursive: true, force: true });
		}
	});

	// The config root is in the temp folder, which macOS reaches through a link (/var).
	test("a scripts folder missing at launch, under a link, is watched once it is there @relaunch", async () => {
		rmSync(folder(), { recursive: true });
		await sol().relaunch();
		expect(existsSync(folder())).toBe(true); // Sol made it
		await sol().type("fresh");
		await sol().settled();
		write("new.sh", "Fresh One");
		await sol().expectRow(0, { text: "Fresh One" });
	}, 30_000);
});

describe("an AppleScript that takes long", () => {
	const slow = setupSol(
		{ scripts: { "night.applescript": NIGHT } },
		{ env: { SOL_E2E_APPLESCRIPT_MS: "6000" } },
	);

	test("Sol opens apps while one runs and the switch to dark mode waits for it", async () => {
		const run = async (query: string, name: string) => {
			await slow().show();
			await slow().type(query);
			await slow().expectRow(0, { text: name });
			await slow().press("enter");
		};
		await run("night", "night");
		await slow().expectEffects([{ kind: "appleScript", source: NIGHT }]);
		await run("toggle system", "Toggle system appearance");
		await run("safari", "Safari");
		await slow().expectEffects([{ kind: "openFile", path: /Safari\.app/ }]);
		// Only the first: the switch to dark mode is an AppleScript too, and that waits.
		expect((await slow().effects()).filter((effect) => effect.kind === "appleScript")).toHaveLength(1);
	});
});
