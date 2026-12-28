// Run by e2e/tools/affected.test.ts with SOL_E2E_COVERAGE_DIR set: relaunches an app that `setupSol`
// started and one the test launched itself. No app: the parts that need one are replaced.
import { test } from "bun:test";
import { Sol } from "../../driver";

function app(coverageFile?: string): Sol {
	const reply = { files: [], profile: null, instrumented: { js: true, native: true } };
	const nothing = async () => {};
	return Object.assign(Object.create(Sol.prototype), { coverageFile, stop: nothing, start: nothing, send: async () => reply });
}

test("relaunches", async () => {
	await app("e2e/shared.test.ts").relaunch();
	await app().relaunch();
});
