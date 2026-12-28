// Tests of the selection's own logic (no app): reading tests from source, what a changed file
// means, bunfig.toml's acceptance exception and bun's JUnit report.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { appTime } from "../affected/app";
import { buildMap, type CoverageMap, junitTests } from "../affected/map";
import {
	acceptanceTurnedOn,
	classify,
	type Drift,
	driftEffects,
	mapSelection,
} from "../affected/select";
import { changedTests, ignoredPatterns, type ParsedTest, parseTests } from "../affected/tests";

const FILE = `import { describe, expect, test } from "bun:test";
const sol = setupSol();
test("top @smoke", async () => {
	expect(1).toBe(1);
});
describe("calc (x)", () => {
	describe("inner", () => {
		test("1 + 1", () => {});
	});
	for (const [q, v] of rows) {
		test(\`\${q} shows \${v}\`, () => {});
	}
});
`;

describe("parseTests", () => {
	test("names tests as bun -t sees them: describes and test joined by spaces", () => {
		const { tests } = parseTests(FILE);
		expect(tests.map((t) => t.name)).toEqual([
			"top @smoke",
			"calc (x) inner 1 + 1",
			"calc (x) ${q} shows ${v}",
		]);
		expect(new RegExp(tests[1].pattern).test("calc (x) inner 1 + 1")).toBe(
			true,
		);
		expect(new RegExp(tests[1].pattern).test("calc (x) inner 1 1")).toBe(false);
	});

	test("a name built at run time matches what it can become", () => {
		const pattern = new RegExp(parseTests(FILE).tests[2].pattern);
		expect(pattern.test("calc (x) 1,5 + 1 shows 2,5")).toBe(true);
		expect(pattern.test("calc (x) inner 1 + 1")).toBe(false);
	});

	test("a name over several lines is listed on one", () => {
		const { tests } = parseTests("test(`sum ${[\n\t1,\n\t2,\n].join()} of\n\ttwo`, () => {});\ntest([\n\t'a',\n].join(), () => {});\n");
		expect(tests.map((t) => t.name)).toEqual(["sum ${[ 1, 2, ].join()} of two", "${[ 'a', ].join()}"]);
		for (const { name, pattern } of tests) expect(name + pattern).not.toMatch(/[\n\t]/);
		expect(new RegExp(tests[0].pattern).test("sum 1,2 of\n\ttwo")).toBe(true);
	});

	test("test.each, test.if and describe.each are tests too; .each placeholders match anything", () => {
		const { tests } = parseTests(`
describe.each([1, 2])("group %d", (n) => {
	test.each([[1, 2]])("adds %d + %d", (a, b) => {});
	test.if(mac)("on a Mac", () => {});
});
test.skipIf(ci)("costs $5", () => {});
test.only.each([{ a: 1 }])("row $a.b", () => {});
`);
		expect(tests.map((t) => t.pattern)).toEqual([
			"^group .* adds .* \\+ .*$",
			"^group .* on a Mac$",
			"^costs \\$5$",
			"^row .*$",
		]);
		expect(new RegExp(tests[0].pattern).test("group 2 adds 1 + 2")).toBe(true);
	});
});

describe("changedTests", () => {
	test("a new file: every test", () => {
		expect(changedTests(null, FILE)).toMatchObject({
			whole: true,
			tests: { length: 3 },
		});
	});

	test("a changed body or a new test: only those", () => {
		const head = FILE.replace("toBe(1)", "toBe(2)").replace(
			'describe("calc (x)", () => {',
			'test("added", () => {});\ndescribe("calc (x)", () => {',
		);
		const { tests, whole } = changedTests(FILE, head);
		expect(whole).toBe(false);
		expect(tests.map((t) => t.name)).toEqual(["top @smoke", "added"]);
	});

	test("a change outside the tests: every test", () => {
		const { tests, whole } = changedTests(
			FILE,
			FILE.replace("setupSol()", 'setupSol({ base: "x" })'),
		);
		expect(whole).toBe(true);
		expect(tests).toHaveLength(3);
	});

	test("a new describe: its tests, whatever else it holds; a removed one: nothing", () => {
		const added = `${FILE}\ndescribe("new", () => {\n\tbeforeEach(prepare);\n\tdescribe("inner", () => {\n\t\ttest("a", () => {});\n\t});\n\ttest("b", () => {});\n});\n`;
		const { tests, whole } = changedTests(FILE, added);
		expect(whole).toBe(false);
		expect(tests.map((t) => t.name)).toEqual(["new inner a", "new b"]);
		expect(changedTests(added, FILE)).toEqual({ tests: [], whole: false });
	});

	test("a describe that is there already, now with a hook or skipped: every test", () => {
		const opening = 'describe("calc (x)", () => {';
		for (const now of [`${opening}\nbeforeEach(prepare);`, opening.replace("describe", "describe.skip")]) {
			expect(changedTests(FILE, FILE.replace(opening, now))).toMatchObject({ whole: true, tests: { length: 3 } });
		}
	});

	const COMMENTED = `// Why these tests are here.
import { test } from "bun:test";
const url = "https://example.com"; // the fixture's
/** Types it. */
const type = (text: string) => text.replace(/\\/\\*/g, "");
test("opens", () => {
	/* first */ type(\`\${url}//a\`);
	expect(url).toBe("https://example.com");
});
/** The other. */
test("other", () => {});
`;
	const changedNames = (head: string) => changedTests(COMMENTED, head).tests.map((t) => t.name);

	test("comments don't count: a header, a doc comment, one inside a test, added, reworded or removed", () => {
		for (const [from, to] of [
			["// Why these tests are here.", "// Reworded,\n// over two lines."],
			["// Why these tests are here.\n", ""],
			[" // the fixture's", ""],
			["/** Types it. */", "/** Types the text. */"],
			["/* first */ ", ""],
			["\texpect(url)", "\t// Then:\n\texpect(url)"],
			["/** The other. */\n", ""],
		]) {
			expect(COMMENTED).toContain(from);
			expect(changedTests(COMMENTED, COMMENTED.replace(from, to))).toEqual({ tests: [], whole: false });
		}
	});

	test("what looks like a comment in a string, a template or a regular expression is code", () => {
		expect(changedNames(COMMENTED.replace('toBe("https://example.com")', 'toBe("https://example.org")'))).toEqual(["opens"]);
		expect(changedNames(COMMENTED.replace("//a`", "//b`"))).toEqual(["opens"]);
		expect(changedNames(COMMENTED.replace('url = "https://example.com"', 'url = "https://example.org"'))).toEqual(["opens", "other"]);
		expect(changedNames(COMMENTED.replace("\\/\\*/g", "\\/\\/+/g"))).toEqual(["opens", "other"]);
	});

	test("a code change next to a comment counts", () => {
		expect(changedNames(COMMENTED.replace("/* first */ type(", "/* second */ type(1, "))).toEqual(["opens"]);
		expect(changedNames(COMMENTED.replace("\texpect(url)", "\t// expect(url)"))).toEqual(["opens"]);
	});

	test("an unchanged file: nothing", () => {
		expect(changedTests(FILE, FILE).tests).toEqual([]);
	});
});

describe("classify", () => {
	// A loop, not a table test: the preload (e2e/driver/preload.ts) hands bun's modifiers on unbound.
	const cases: [string, string][] = [
		["src/lib/calculator.ts", "code"],
		["macos/sol-macOS/lib/SolNative.swift", "code"],
		["src/lib/clock.test.js", "unit"],
		["src/types.d.ts", "none"],
		["docs/fork/e2e-step4.md", "docs"],
		["e2e/PROTOCOL.md", "docs"],
		["e2e/characterization/calculator.test.ts", "test"],
		["e2e/driver/index.ts", "infra"],
		["e2e/fixtures/default/config.json", "infra"],
		["e2e/helpers.ts", "infra"],
		["src/testing/bridge.ts", "infra"],
		["macos/sol-macOS/Testing/E2EBridge.swift", "infra"],
		["macos/sol.xcodeproj/project.pbxproj", "infra"],
		["macos/Podfile.lock", "infra"],
		["e2e/tsconfig.json", "infra"],
		["bunfig.toml", "infra"],
		["scripts/test-affected.sh", "infra"],
		["e2e/artifacts.test.ts", "test"],
		["e2e/tools/gates.ts", "infra"],
		["e2e/tools/run.test.ts", "infra"],
		["e2e/tools/fixtures/failing.fixture.ts", "infra"],
		["e2e/driver/preload.ts", "infra"],
		["e2e/quarantine.json", "infra"],
		["scripts/e2e-run.sh", "infra"],
		["scripts/e2e-burnin.sh", "infra"],
		["scripts/e2e-gates.sh", "infra"],
		[".github/workflows/e2e.yml", "none"],
	];
	for (const [path, kind] of cases) {
		test(`${path} is ${kind}`, () => {
			expect(classify(path).kind as string).toBe(kind);
		});
	}
});

describe("bunfig.toml", () => {
	const diff = (lines: string) => `diff --git a/bunfig.toml b/bunfig.toml
index 1..2 100644
--- a/bunfig.toml
+++ b/bunfig.toml
@@ -7,2 +7,0 @@ pathIgnorePatterns = [
${lines}`;

	test("removing acceptance lines turns those files on", () => {
		expect(
			acceptanceTurnedOn(
				diff(
					'-\t"e2e/acceptance/spec-01.test.ts",\n-\t"e2e/acceptance/spec-02.test.ts",\n',
				),
			),
		).toEqual([
			"e2e/acceptance/spec-01.test.ts",
			"e2e/acceptance/spec-02.test.ts",
		]);
	});

	test("any other change is not the exception", () => {
		expect(
			acceptanceTurnedOn(diff('+\t"e2e/acceptance/spec-06.test.ts",\n')),
		).toBeNull();
		expect(
			acceptanceTurnedOn(diff('-\t"e2e/characterization/search.test.ts",\n')),
		).toBeNull();
		expect(acceptanceTurnedOn(diff("-timeout = 5000\n"))).toBeNull();
	});

	test("reads the ignored paths", () => {
		expect(
			ignoredPatterns(
				'[test]\npathIgnorePatterns = [\n\t"a.test.ts",\n\t"b.test.ts",\n]\n',
			),
		).toEqual(["a.test.ts", "b.test.ts"]);
	});
});

test("junitTests reads full names in report order, skipped and failed ones marked", () => {
	const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="3">
  <testsuite name="e2e/a.test.ts" file="e2e/a.test.ts" tests="3">
    <testcase name="t5" classname="" file="e2e/a.test.ts" line="6">
      <skipped />
    </testcase>
    <testsuite name="d &amp; e" file="e2e/a.test.ts" line="4">
      <testsuite name="f" file="e2e/a.test.ts" line="4">
        <testcase name="t &gt; 2" classname="f &gt; d" file="e2e/a.test.ts" line="4" />
      </testsuite>
    </testsuite>
    <testcase name="t1" classname="" time="0.5" file="e2e/a.test.ts" line="3">
      <failure type="Error" message="it&apos;s &quot;x&quot;&#10;more" />
    </testcase>
  </testsuite>
</testsuites>`;
	expect(junitTests(xml)).toEqual([
		{ file: "e2e/a.test.ts", name: "t5", parts: ["t5"], skipped: true, failed: false, time: 0 },
		{ file: "e2e/a.test.ts", name: "d & e f t > 2", parts: ["d & e", "f", "t > 2"], skipped: false, failed: false, time: 0 },
		{
			file: "e2e/a.test.ts",
			name: "t1",
			parts: ["t1"],
			skipped: false,
			failed: true,
			time: 0.5,
			failure: { type: "Error", message: 'it\'s "x"\nmore' },
		},
	]);
});

test("the run that asks for coverage collects it, not a bun test that a driver-less test file starts first", () => {
	const dir = mkdtempSync(join(tmpdir(), "sol-coverage-owner-"));
	try {
		const env: Record<string, string | undefined> = {
			...process.env,
			SOL_E2E_COVERAGE_DIR: dir,
			COVERAGE_OWNER_OUT: join(dir, "owner"),
		};
		delete env.SOL_E2E_COVERAGE_OWNER;
		const run = Bun.spawnSync(["bun", "test", "./e2e/tools/fixtures/coverage-owner.fixture.ts"], {
			cwd: join(import.meta.dir, "../.."),
			env,
			stdout: "pipe",
			stderr: "pipe",
		});
		expect(run.exitCode, run.stderr.toString()).toBe(0);
		expect(readFileSync(join(dir, "owner.parent"), "utf8")).toBe("true");
		expect(readFileSync(join(dir, "owner.child"), "utf8")).toBe("false");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}, 30_000);

test("a relaunch is recorded only for an app setupSol started: another has no test record to go with it", () => {
	const dir = mkdtempSync(join(tmpdir(), "sol-coverage-relaunch-"));
	try {
		const env: Record<string, string | undefined> = { ...process.env, SOL_E2E_COVERAGE_DIR: dir };
		delete env.SOL_E2E_COVERAGE_OWNER;
		const run = Bun.spawnSync(["bun", "test", "./e2e/tools/fixtures/relaunch-coverage.fixture.ts"], {
			cwd: join(import.meta.dir, "../.."),
			env,
			stdout: "pipe",
			stderr: "pipe",
		});
		expect(run.exitCode, run.stderr.toString()).toBe(0);
		const records = readFileSync(join(dir, "records.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
		expect(records.map(({ file, kind }) => [file, kind])).toEqual([
			["e2e/shared.test.ts", "part"],
			["e2e/shared.test.ts", "launch"],
		]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}, 30_000);

describe("buildMap", () => {
	const junit = [
		{ file: "e2e/a.test.ts", name: "d one", skipped: false, failed: false },
		{ file: "e2e/a.test.ts", name: "d two", skipped: false, failed: true }, // quarantined, failed
	];
	const record = (kind: "launch" | "test", files: string[], test?: string) => ({
		file: "e2e/a.test.ts",
		kind,
		files, // app paths resolve against the repo
		profile: null,
		test,
	});
	const build = (records: ReturnType<typeof record>[], leaveOut?: { file: string; name: string }[]) =>
		buildMap({ records, junit, leaveOut, app: "", commit: "c", uncommitted: [] });

	test("a quarantined test that timed out (no record) is left out of the map, not a failed build", async () => {
		const records = [record("launch", ["src/start.ts"]), record("test", ["src/one.ts"], "d one")];
		await expect(build(records)).rejects.toThrow("no record for d two");
		const map = await build(records, [{ file: "e2e/a.test.ts", name: "d two" }]);
		expect(map.files["e2e/a.test.ts"]?.tests).toEqual({ "d one": ["src/one.ts"] });
	});

	test("a quarantined test that failed with its app alive: its partial record is dropped", async () => {
		const records = [record("test", ["src/one.ts"], "d one"), record("test", ["src/two.ts"], "d two")];
		const map = await build(records, [{ file: "e2e/a.test.ts", name: "d two" }]);
		expect(Object.keys(map.files["e2e/a.test.ts"]?.tests ?? {})).toEqual(["d one"]);
	});
});

describe("selection through the map", () => {
	const parsed = new Map([
		[
			"e2e/a.test.ts",
			parseTests('test("one", () => {}); test("two", () => {});'),
		],
		["e2e/b.test.ts", parseTests('test("three", () => {});')],
	]);
	const map: CoverageMap = {
		version: 1,
		commit: "",
		uncommitted: [],
		builtAt: "",
		files: {
			"e2e/a.test.ts": {
				launch: ["src/start.ts"],
				tests: { one: ["src/start.ts", "src/one.ts"], two: [] },
			},
			"e2e/b.test.ts": { launch: [], tests: { three: ["src/three.ts"] } },
		},
	};
	const selected = (changed: string[]) =>
		[
			...new Set(
				mapSelection(parsed, map, new Set(changed)).map(
					(pick) => pick.test.name,
				),
			),
		].sort();

	test("a file the launch ran selects every test of that test file, also when a test ran it too", () => {
		expect(selected(["src/start.ts"])).toEqual(["one", "two"]);
	});

	test("a file one test ran selects that test", () => {
		expect(selected(["src/three.ts"])).toEqual(["three"]);
	});

	const known = new Set(["src/start.ts", "src/one.ts", "src/three.ts"]);
	const none = () => null;
	const effectsOf = (
		drift: Drift[],
		changedSince: (path: string) => ParsedTest[] | null = none,
		own: string[] = [],
		burnIn = new Map<string, ParsedTest[]>(),
	) => driftEffects({ drift, own: new Set(own), known, changedSince, burnIn });

	test("code changed since the map was built is intersected with the map", () => {
		const effects = effectsOf([
			{ path: "src/three.ts", kind: "code", why: "app code" },
		]);
		expect(effects).toMatchObject({ code: ["src/three.ts"], full: [] });
		expect(selected(effects.code)).toEqual(["three"]);
	});

	test("code changed since the map was built that the map doesn't know: full run", () => {
		const effects = effectsOf([
			{ path: "src/new.ts", kind: "code", why: "app code" },
		]);
		expect(effects.full).toEqual([
			"src/new.ts changed since the map was built and is not in the map",
		]);
	});

	test("infrastructure changed since the map was built: full run", () => {
		const effects = effectsOf([
			{ path: "e2e/driver/index.ts", kind: "infra", why: "e2e driver" },
		]);
		expect(effects.full).toEqual([
			"e2e/driver/index.ts changed since the map was built (e2e driver)",
		]);
	});

	test("a test changed since the map was built is selected, apart from the burn-in", () => {
		const two = parseTests('test("two", () => {});').tests;
		const effects = effectsOf(
			[{ path: "e2e/a.test.ts", kind: "test", why: "test file" }],
			(path) => (path === "e2e/a.test.ts" ? two : null),
		);
		expect([...effects.tests]).toEqual([["e2e/a.test.ts", two]]);
		expect(effects).toMatchObject({
			code: [],
			full: [],
			notes: [{ path: "e2e/a.test.ts", note: "test file: 1 changed" }],
		});
	});

	test("a test file the branch changed too: tests changed since the map that aren't its own still run", () => {
		const [one, two] = parsed.get("e2e/a.test.ts")?.tests ?? [];
		const drift: Drift[] = [
			{ path: "e2e/a.test.ts", kind: "test", why: "test file" },
		];
		// Main changed "two" after the map was built; the branch changed "one".
		const effects = effectsOf(
			drift,
			() => [one, two],
			["e2e/a.test.ts"],
			new Map([["e2e/a.test.ts", [one]]]),
		);
		expect([...effects.tests]).toEqual([["e2e/a.test.ts", [two]]]);
		// Only the branch's own test changed since: nothing more.
		expect(
			effectsOf(
				drift,
				() => [one],
				["e2e/a.test.ts"],
				new Map([["e2e/a.test.ts", [one]]]),
			).notes,
		).toEqual([]);
	});

	test("code and infra the branch changed itself aren't counted twice", () => {
		const effects = effectsOf(
			[
				{ path: "src/three.ts", kind: "code", why: "app code" },
				{ path: "e2e/driver/index.ts", kind: "infra", why: "e2e driver" },
			],
			none,
			["src/three.ts", "e2e/driver/index.ts"],
		);
		expect(effects).toMatchObject({ code: [], full: [], notes: [] });
	});
});

test("a build that only made a new JS bundle counts as a new app", () => {
	const dir = mkdtempSync(join(tmpdir(), "sol-app-time-"));
	try {
		const binary = join(dir, "Contents/MacOS/sol-e2e");
		const bundle = join(dir, "Contents/Resources/main.jsbundle");
		expect(appTime(binary)).toBe(0);
		for (const path of [binary, bundle]) {
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(path, "x");
			utimesSync(path, 1000, 1000);
		}
		expect(appTime(binary)).toBe(1_000_000);
		utimesSync(bundle, 2000, 2000);
		expect(appTime(binary)).toBe(2_000_000);
		rmSync(binary);
		expect(appTime(binary)).toBe(0);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
