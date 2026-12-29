// OS-SMOKE-GUARD: the OS smoke types on the real keyboard, so it runs only on a GitHub-hosted runner.
// Nothing here could start it if the guard were broken: the script gets a subcommand it doesn't have,
// and loading the helpers alone drives nothing.

import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "../..");
const RUNNER = { CI: "true", GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted" };

function start(env: Record<string, string | undefined>, ...command: string[]) {
	const none = { CI: undefined, GITHUB_ACTIONS: undefined, RUNNER_ENVIRONMENT: undefined };
	const { status, stdout, stderr } = spawnSync(command[0], command.slice(1), {
		cwd: REPO,
		encoding: "utf8",
		env: { ...process.env, ...none, ...env },
	});
	return { status, output: stdout + stderr };
}

test("the script does nothing off a hosted runner, and fails when that is in GitHub Actions", () => {
	const script = (env: Record<string, string | undefined>) => start(env, "sh", "scripts/e2e-os.sh", "no-such-command");
	expect(script({})).toMatchObject({ status: 0, output: expect.stringContaining("SKIPPED (OS-SMOKE-GUARD)") });
	for (const env of [{ ...RUNNER, RUNNER_ENVIRONMENT: "self-hosted" }, { ...RUNNER, RUNNER_ENVIRONMENT: undefined }]) {
		expect(script(env)).toMatchObject({ status: 1, output: expect.stringContaining("SKIPPED (OS-SMOKE-GUARD)") });
	}
	expect(script({ ...RUNNER, CI: undefined }).output).toContain("SKIPPED (OS-SMOKE-GUARD)");
	expect(script(RUNNER)).toMatchObject({ status: 2, output: expect.stringContaining("usage:") }); // past the guard
});

test("the helpers refuse to load off a hosted runner", () => {
	for (const missing of [...Object.keys(RUNNER), "all"]) {
		const env = missing === "all" ? {} : { ...RUNNER, [missing]: undefined };
		const { status, output } = start(env, "bun", "-e", 'await import("./e2e/driver/os.ts")');
		expect([missing, status]).toEqual([missing, 1]);
		expect(output).toContain("OS-SMOKE-GUARD: refusing to load");
	}
});

test("bunfig.toml keeps the OS smoke out of every run", () => {
	const settings = Bun.TOML.parse(readFileSync(join(REPO, "bunfig.toml"), "utf8")) as { test: { pathIgnorePatterns: string[] } };
	expect(settings.test.pathIgnorePatterns).toContain("e2e/os/**");
});
