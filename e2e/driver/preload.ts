// Loaded before every test file (bunfig.toml → [test] preload). bun's hooks can't tell whether a
// test failed or what it is called, so this wraps `test`/`it` and `describe` from "bun:test": the
// wrapper notes the test's full name and what its body threw, and rethrows it at once, unchanged.
// The global `afterEach` below gathers the failure artifacts (artifacts.ts) after the test, in hook
// time that doesn't count against the test's limit; it also catches a test bun stopped at its
// limit. Tests that don't drive an app (bun test src) are unaffected.

import * as bunTest from "bun:test";
import { callerTestFile, gatherAfterTest, type TestInfo, testFileLoaded, testStarted } from "./artifacts";

type Fn = (...args: unknown[]) => unknown;
type Registrar = Fn & Record<string, unknown>;

/**
 * The default time limit per test: bun's 5 s, or what scripts/e2e-run.sh passed with --timeout
 * (it sets SOL_E2E_TEST_TIMEOUT; setDefaultTimeout isn't seen here). Only names the failure.
 */
const DEFAULT_TIMEOUT_MS = Number(process.env.SOL_E2E_TEST_TIMEOUT) || 5000;
/** How long the global afterEach may take to gather (several apps, each at most ~2.5 s). */
const GATHER_HOOK_MS = 15_000;
/** The describes around what is being registered. */
let names: string[] = [];

/** bun's modifiers (lazy properties, not own ones); the wrapper hands them on, unwrapped. */
const MODIFIERS = ["skip", "only", "todo", "each", "if", "skipIf", "todoIf", "failing", "concurrent", "serial"];

function withProperties(wrapper: Fn, original: Registrar): Registrar {
	for (const key of MODIFIERS) Object.defineProperty(wrapper, key, { get: () => original[key] });
	return wrapper as Registrar;
}

function wrapTest(original: Registrar): Registrar {
	return withProperties((name: unknown, fn: unknown, ...rest: unknown[]) => {
		// A `done` callback (fn.length > 0) is bun's to handle: such a test is passed on as it is.
		if (typeof name !== "string" || typeof fn !== "function" || fn.length > 0) return original(name, fn, ...rest);
		const file = callerTestFile();
		testFileLoaded(file);
		const fullName = [...names, name].join(" > ");
		const option = rest[0] as number | { timeout?: number } | undefined;
		const limit = typeof option === "number" ? option : (option?.timeout ?? DEFAULT_TIMEOUT_MS);
		return original(
			name,
			async () => {
				const test: TestInfo = { file, name: fullName, finished: false };
				const started = performance.now();
				testStarted(test);
				try {
					return await (fn as Fn)();
				} catch (error) {
					if (!test.finished) {
						// Past the limit bun has already failed the test (and killed the app it started).
						const late = performance.now() - started >= limit;
						test.error = error;
						test.why = late ? `timed out (bun's limit, ${limit} ms)` : "failed";
					}
					throw error;
				} finally {
					test.finished = true;
				}
			},
			...rest,
		);
	}, original);
}

function wrapDescribe(original: Registrar): Registrar {
	return withProperties((name: unknown, fn: unknown, ...rest: unknown[]) => {
		if (typeof fn !== "function") return original(name, fn, ...rest);
		// Taken here: bun runs a nested describe's callback after the outer one's has returned.
		const path = [...names, String(name)];
		return original(
			name,
			(...args: unknown[]) => {
				const outer = names;
				names = path;
				try {
					return (fn as Fn)(...args);
				} finally {
					names = outer;
				}
			},
			...rest,
		);
	}, original);
}

// After every test: gather a failed test's artifacts, or a timed-out one's (its body never
// returned; its last command may still be pending). setupSol's afterEach does the same first.
bunTest.afterEach(() => gatherAfterTest(), GATHER_HOOK_MS);

const test = wrapTest(bunTest.test as unknown as Registrar);
const describe = wrapDescribe(bunTest.describe as unknown as Registrar);
bunTest.mock.module("bun:test", () => ({ ...bunTest, test, it: test, describe }));
