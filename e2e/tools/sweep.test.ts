// The sweep of config roots left by killed runs (e2e/driver/sweep.ts): a live run's root never goes.

import { expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rootPrefix, sweepRoots } from "../driver/sweep";

test("removes roots whose bun process is gone, unless a process still uses them", () => {
	const dir = mkdtempSync(join(tmpdir(), "sweep-test-"));
	const gone = spawnSync("/usr/bin/true").pid;
	const [abandoned, reused, inUse] = [`sol-e2e-${gone}-AbC123`, "sol-e2e-1-AbC123", `sol-e2e-${gone}-XyZ789`]; // pid 1: launchd
	const ours = `${rootPrefix()}AbC123`;
	for (const name of [abandoned, reused, inUse, ours, "sol-e2e-artifacts-test-AbC123"]) mkdirSync(join(dir, name));
	// Waits on its input, with the root in its arguments, as an app whose bun process was killed.
	const app = spawn("/bin/sh", ["-c", "read line", join(dir, inUse)], { stdio: ["pipe", "ignore", "ignore"] });
	try {
		expect(sweepRoots(dir).sort()).toEqual([join(dir, abandoned), join(dir, reused)].sort());
		expect(readdirSync(dir).sort()).toEqual(["sol-e2e-artifacts-test-AbC123", inUse, ours].sort());
	} finally {
		app.kill();
		rmSync(dir, { recursive: true, force: true });
	}
});
