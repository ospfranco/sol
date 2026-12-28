// Which browsers are read when Sol opens, and what is saved for a bookmark moving to its new id.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	browsers,
	CONFIG,
	callsOf,
	emit,
	failOnErrors,
	files,
	locked,
	SAFARI_FILE,
	STATE,
	settle,
	startSol,
	takeErrors,
	writes,
} from "./stores.harness";

failOnErrors();

const SUPPORT = "/home/Library/Application Support";
const CHROME = `${SUPPORT}/Google/Chrome/Default/Bookmarks`;
const EDGE = `${SUPPORT}/Microsoft Edge/Default/Bookmarks`;

const bookmark = (title, guid) => ({
	title,
	guid,
	url: `https://${title.toLowerCase()}.example/`,
});
const NEWS = bookmark("News", "g-news");
const DOCS = bookmark("Docs", "g-docs");
const WIKI = bookmark("Wiki", "g-wiki");

const put = (path, ...bookmarks) =>
	files.set(
		path,
		JSON.stringify({
			roots: {
				bookmark_bar: {
					children: bookmarks.map(({ title, url, guid }) => ({
						type: "url",
						name: title,
						url,
						guid,
					})),
				},
			},
		}),
	);
const json = (path) => JSON.parse(files.get(path));
const configure = (config, state) => {
	files.set(CONFIG, JSON.stringify({ launchAtLogin: false, ...config }));
	files.set(
		STATE,
		JSON.stringify({ onboardingStep: "v1_completed", ...state }),
	);
};

let root;
const start = async () => {
	root = await startSol();
	await settle();
	browsers.reads.length = 0;
};
const open = () => openAnd(() => {});
/** Opens Sol, and does something while it reads the browsers. */
const openAnd = async (meanwhile) => {
	emit("onHide");
	emit("onShow");
	meanwhile();
	await settle();
	await settle();
};
const ids = () => root.bookmarks.bookmarks.map(({ id }) => id);

beforeEach(() => {
	files.clear();
	locked.clear();
	configure({});
});

afterEach(() => {
	Object.assign(browsers, { safari: [], hasAccess: false }); // the other files share them
	locked.clear();
});

describe("reading the browsers", () => {
	for (const hasAccess of [true, false]) {
		test(`only those whose file changed, ${hasAccess ? "with" : "without"} Full Disk Access`, async () => {
			browsers.hasAccess = hasAccess;
			put(CHROME, NEWS);
			put(EDGE, NEWS);
			await start();
			const before = root.bookmarks.bookmarks;
			await open();
			await open();
			expect(browsers.reads).toEqual([]);
			expect(root.bookmarks.bookmarks).toBe(before);

			put(CHROME, NEWS, DOCS);
			await open();
			expect(browsers.reads).toEqual([CHROME]);
			expect(ids()).toEqual(["chrome:g-news", "chrome:g-docs", "edge:g-news"]);
		});
	}

	test("Safari's too, and all of them once access is given or taken", async () => {
		browsers.safari = [NEWS];
		await start();
		expect(ids()).toEqual([]);
		browsers.hasAccess = true;
		await open();
		expect(ids()).toEqual(["safari:g-news"]);
		browsers.reads.length = 0;
		await open();
		expect(browsers.reads).toEqual([]);
		browsers.safari = [NEWS, DOCS];
		await open();
		expect(browsers.reads).toEqual([SAFARI_FILE]);
		expect(ids()).toEqual(["safari:g-news", "safari:g-docs"]);
		browsers.hasAccess = false;
		await open();
		expect(ids()).toEqual([]);
	});

	test("one that can't be read keeps what it had, and is tried again each time", async () => {
		put(CHROME, NEWS);
		put(EDGE, DOCS);
		await start();
		files.set(CHROME, "{ half");
		put(EDGE, DOCS, WIKI);
		await open();
		expect(ids()).toEqual(["chrome:g-news", "edge:g-docs", "edge:g-wiki"]);
		await open();
		expect(browsers.reads).toEqual([CHROME, EDGE, CHROME]);
		expect(takeErrors()).toHaveLength(2);
		files.delete(CHROME); // the browser is gone
		await open();
		expect(ids()).toEqual(["edge:g-docs", "edge:g-wiki"]);
	});

	test("Safari's keeps what it had while it can't be read", async () => {
		browsers.safari = [NEWS];
		browsers.hasAccess = true;
		await start();
		browsers.safari = null;
		await open();
		await open();
		expect(ids()).toEqual(["safari:g-news"]);
		expect(browsers.reads).toEqual([SAFARI_FILE, SAFARI_FILE]);
		browsers.safari = [NEWS, DOCS];
		await open();
		expect(ids()).toEqual(["safari:g-news", "safari:g-docs"]);
	});

	for (const [what, text] of [
		["gives no text", null],
		["is empty", ""],
	]) {
		test(`one whose file ${what} keeps what it had, and is tried again each time`, async () => {
			put(CHROME, NEWS);
			await start();
			files.set(CHROME, text);
			await open();
			await open();
			expect(ids()).toEqual(["chrome:g-news"]);
			expect(browsers.reads).toEqual([CHROME, CHROME]);
			put(CHROME, NEWS, DOCS);
			await open();
			expect(ids()).toEqual(["chrome:g-news", "chrome:g-docs"]);
		});
	}

	test("one at a time: a slow read never replaces a newer one", async () => {
		await start();
		browsers.hasAccess = true;
		let finish;
		browsers.safari = new Promise((done) => {
			finish = done;
		});
		await open();
		expect(browsers.reads).toEqual([SAFARI_FILE]);
		browsers.safari = [NEWS, DOCS];
		await open();
		finish([NEWS]);
		await settle();
		await settle();
		expect(ids()).toEqual(["safari:g-news", "safari:g-docs"]);
	});

	test("icons are read once, also when the bookmarks change", async () => {
		put(CHROME, NEWS);
		await start();
		expect(root.bookmarks.bookmarks[0].favicon).toBe(`icon of ${NEWS.url}`);
		put(CHROME, DOCS, NEWS);
		await open();
		expect(callsOf("getBookmarkIcons").map(([, pages]) => pages)).toEqual([
			[NEWS.url],
			[DOCS.url],
		]);
		expect(root.bookmarks.bookmarks.map((b) => b.favicon)).toEqual([
			`icon of ${DOCS.url}`,
			`icon of ${NEWS.url}`,
		]);
	});

	test("the setting takes them out of the search and back", async () => {
		put(CHROME, DOCS);
		await start();
		const found = () => {
			root.ui.setQuery("docs");
			return root.ui.searchItems.some(({ id }) => id === "chrome:g-docs");
		};
		expect(found()).toBe(true);
		root.ui.setShowInAppBrowserBookmarks(false);
		expect(found()).toBe(false);
		put(CHROME, NEWS, DOCS);
		await open();
		root.ui.setShowInAppBrowserBookmarks(true);
		expect(found()).toBe(true);
	});
});

describe("what was saved under a bookmark's old id", () => {
	const OLD = {
		config: {
			shortcuts: { lock: "command+l", Docs_chrome_1: "command+d" },
			disabledItemIds: ["News_chrome_0"],
		},
		state: {
			frequencies: { Docs_chrome_1: 3 },
			selectionTimestamps: { Docs_chrome_1: 1000 },
			openingTimestamps: { Docs_chrome_1: [500, 1000] },
		},
	};
	const NEW = {
		config: {
			shortcuts: { lock: "command+l", "chrome:g-docs": "command+d" },
			disabledItemIds: ["chrome:g-news"],
		},
		state: {
			frequencies: { "chrome:g-docs": 3 },
			selectionTimestamps: { "chrome:g-docs": 1000 },
			openingTimestamps: { "chrome:g-docs": [500, 1000] },
		},
	};

	test("moves to the new one at launch, in both files, and is registered", async () => {
		configure(OLD.config, OLD.state);
		put(CHROME, NEWS, DOCS);
		await start();
		expect(json(CONFIG)).toMatchObject(NEW.config);
		expect(json(CONFIG).shortcuts).toEqual(NEW.config.shortcuts);
		expect(json(STATE)).toMatchObject(NEW.state);
		expect(json(STATE).frequencies).toEqual(NEW.state.frequencies);
		expect(callsOf("updateHotkeys").at(-1)).toEqual([NEW.config.shortcuts]);
	});

	test("nothing is written when there is nothing to move", async () => {
		configure(NEW.config, NEW.state);
		put(CHROME, NEWS, DOCS);
		await start(); // completes the files
		await start();
		await open();
		expect(writes).toEqual([]);
	});

	test("waits until the browser can be read, whatever the others do", async () => {
		configure(
			{ shortcuts: { Docs_chrome_1: "command+d", Docs_edge_0: "command+e" } },
			{ frequencies: { Docs_chrome_1: 3, News_safari_0: 2 } },
		);
		files.set(CHROME, "{ half");
		put(EDGE, DOCS);
		await start();
		expect(json(CONFIG).shortcuts).toEqual({
			Docs_chrome_1: "command+d",
			"edge:g-docs": "command+e",
		});
		await open();
		expect(json(STATE).frequencies).toEqual({
			Docs_chrome_1: 3,
			News_safari_0: 2,
		});
		expect(takeErrors()).toHaveLength(2);

		put(CHROME, NEWS, DOCS);
		browsers.safari = [NEWS];
		browsers.hasAccess = true;
		await open();
		expect(json(CONFIG).shortcuts).toEqual({
			"chrome:g-docs": "command+d",
			"edge:g-docs": "command+e",
		});
		expect(json(STATE).frequencies).toEqual({
			"chrome:g-docs": 3,
			"safari:g-news": 2,
		});
	});

	test("waits while the browser's file gives no text", async () => {
		configure({ shortcuts: { Docs_chrome_1: "command+d" } });
		files.set(CHROME, null);
		await start();
		expect(json(CONFIG).shortcuts).toEqual({ Docs_chrome_1: "command+d" });
		put(CHROME, NEWS, DOCS);
		await open();
		expect(json(CONFIG).shortcuts).toEqual({ "chrome:g-docs": "command+d" });
	});

	test("only goes by the first read: a later bookmark at an old place gets nothing", async () => {
		configure({ shortcuts: { Docs_chrome_1: "command+d" } });
		put(CHROME, NEWS);
		await start();
		put(CHROME, NEWS, DOCS);
		await open();
		expect(json(CONFIG).shortcuts).toEqual({ Docs_chrome_1: "command+d" });
	});

	test("an empty list first is no list to go by", async () => {
		configure({ shortcuts: { Docs_chrome_1: "command+d" } });
		files.set(CHROME, "{}");
		await start();
		put(CHROME, NEWS, DOCS);
		await open();
		expect(json(CONFIG).shortcuts).toEqual({ "chrome:g-docs": "command+d" });
	});

	test("moves in one file while the other can't be written, and the rest at the next launch", async () => {
		configure(OLD.config, OLD.state);
		put(CHROME, NEWS, DOCS);
		locked.add(STATE);
		await start();
		expect(json(CONFIG)).toMatchObject(NEW.config);
		expect(json(STATE)).toMatchObject(OLD.state);
		takeErrors();
		locked.clear();
		await start();
		expect(json(CONFIG)).toMatchObject(NEW.config);
		expect(json(STATE)).toMatchObject(NEW.state);
	});

	test("moves in a config.json that is repaired while Sol runs", async () => {
		configure(OLD.config, OLD.state);
		const whole = files.get(CONFIG);
		files.set(CONFIG, whole.slice(0, -4));
		put(CHROME, NEWS, DOCS);
		await start();
		expect(files.get(CONFIG)).toBe(whole.slice(0, -4));
		put(CHROME, WIKI, NEWS, DOCS);
		files.set(CONFIG, whole);
		await open();
		expect(json(CONFIG)).toMatchObject(NEW.config);
		expect(callsOf("updateHotkeys").at(-1)).toEqual([NEW.config.shortcuts]);
	});

	test("keeps an edit by hand made while the browsers are read", async () => {
		configure(OLD.config, OLD.state);
		await start();
		const shortcuts = { ...OLD.config.shortcuts, sleep: "command+s" };
		const edited = { ...json(CONFIG), shortcuts, mine: 1 };
		put(CHROME, NEWS, DOCS);
		await openAnd(() => files.set(CONFIG, JSON.stringify(edited)));
		expect(json(CONFIG)).toEqual({
			...edited,
			...NEW.config,
			shortcuts: { ...NEW.config.shortcuts, sleep: "command+s" },
		});
		expect(callsOf("showToast")).toEqual([]);
	});
});
