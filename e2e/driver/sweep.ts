// Config roots left behind by killed runs. The driver makes each app's root as
// $TMPDIR/sol-e2e-<pid of the bun process>-XXXXXX. Several sessions run tests on one Mac at once, so a
// root goes only when that bun process is gone (its pid may belong to another program by now) and no
// process has the root in its arguments, as its app does.

import { spawnSync } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = /^sol-e2e-(\d+)-[A-Za-z0-9]{6}$/;

/** The mkdtemp prefix for a new config root owned by this process. */
export function rootPrefix(): string {
	return `sol-e2e-${process.pid}-`;
}

/** Removes the abandoned roots in `dir` and returns their paths. */
export function sweepRoots(dir = tmpdir()): string[] {
	const roots = readdirSync(dir).filter((name) => ROOT.test(name));
	if (roots.length === 0) return [];
	const ps = spawnSync("ps", ["-axww", "-o", "pid=,args="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
	if (ps.status !== 0) throw new Error(`ps failed: ${ps.stderr}`);
	const processes = ps.stdout.split("\n");
	const bunPids = new Set(processes.filter((line) => /\bbun\b/.test(line)).map((line) => line.trim().split(" ")[0]));
	const abandoned = roots.filter(
		(name) => !bunPids.has(name.split("-")[2]) && !processes.some((line) => line.includes(join(dir, name))),
	);
	for (const name of abandoned) rmSync(join(dir, name), { recursive: true, force: true });
	return abandoned.map((name) => join(dir, name));
}
