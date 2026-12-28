// Bookmarks show the icons the browsers have on disk, else a generic one. No icon, a quick link's
// included, comes from the network: an unrecorded request fails and is a test error.

import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";
import { decodePng, setupSol, waitFor } from "../driver";

const sol = setupSol();

const CHROME = "Library/Application Support/Google/Chrome/Default";
const BRAVE = "Library/Application Support/BraveSoftware/Brave-Browser/Default";
const VIVALDI = "Library/Application Support/Vivaldi/Default";
const EDGE = "Library/Application Support/Microsoft Edge/Default";
const SAFARI = "Library/Safari";
/** Where Sol reads copies of the browsers' databases, then its process id. */
const COPIES = "sol-bookmark-icons-";

type Colour = [number, number, number];
const MAGENTA: Colour = [255, 0, 255];
const LIME: Colour = [0, 255, 0];

function uint32(value: number) {
	const bytes = Buffer.alloc(4);
	bytes.writeUInt32BE(value);
	return bytes;
}

/** A square PNG of one colour. */
function png(size: number, colour: Colour): Buffer {
	const chunk = (type: string, data: Buffer) => {
		const body = Buffer.concat([Buffer.from(type), data]);
		return Buffer.concat([uint32(data.length), body, uint32(Bun.hash.crc32(body))]);
	};
	const row = Buffer.from([0, ...Array.from({ length: size }, () => colour).flat()]);
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", Buffer.concat([uint32(size), uint32(size), Buffer.from([8, 2, 0, 0, 0])])),
		chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: size }, () => row)))),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

/** An .ico of PNG images, as many sites have. */
function ico(...images: { size: number; data: Buffer }[]): Buffer {
	const header = Buffer.from([0, 0, 1, 0, images.length, 0]);
	let offset = header.length + 16 * images.length;
	const entries = images.map(({ size, data }) => {
		const entry = Buffer.from([size, size, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
		entry.writeUInt32LE(data.length, 8);
		entry.writeUInt32LE(offset, 12);
		offset += data.length;
		return entry;
	});
	return Buffer.concat([header, ...entries, ...images.map(({ data }) => data)]);
}

/** Puts a file in the home directory Sol reads. */
function put(path: string, content: string | Buffer) {
	const file = join(sol().configRoot, "e2e/home", path);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, content);
	return file;
}

/** A Chromium profile's bookmarks, by name. */
function putBookmarks(profile: string, bookmarks: Record<string, unknown>) {
	const children = Object.entries(bookmarks).map(([name, url]) => ({ type: "url", name, url }));
	put(`${profile}/Bookmarks`, JSON.stringify({ roots: { bookmark_bar: { children } } }));
}

/**
 * A Chromium profile's icons, by page address, with Chromium's tables. The database is returned
 * open and locked, with everything still in its write-ahead log, as a running browser may have it.
 */
function putChromiumIcons(profile: string, icons: Record<string, Buffer>) {
	const database = new Database(put(`${profile}/Favicons`, ""));
	database.exec(`
		PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;
		CREATE TABLE icon_mapping(id INTEGER PRIMARY KEY, page_url LONGVARCHAR NOT NULL, icon_id INTEGER);
		CREATE TABLE favicon_bitmaps(id INTEGER PRIMARY KEY, icon_id INTEGER NOT NULL, image_data BLOB, width INTEGER, height INTEGER);`);
	Object.entries(icons).forEach(([page, data], id) => {
		database.query("INSERT INTO icon_mapping(page_url, icon_id) VALUES (?, ?)").run(page, id);
		database.query("INSERT INTO favicon_bitmaps(icon_id, image_data, width, height) VALUES (?, ?, 32, 32)").run(id, data);
	});
	return database;
}

/** Sol's copies in the temp folder, which other running Sols share, by process id. */
const copiesOf = (pid: number) => readdirSync(tmpdir()).filter((name) => name.startsWith(`${COPIES}${pid}-`));

/** Every file in a folder with its content, to see whether anything changed. */
const contents = (folder: string) =>
	readdirSync(folder).map((name) => [name, Bun.hash(readFileSync(join(folder, name))).toString()]);

/** Hides and shows Sol, which reads the bookmarks again. */
async function reopen() {
	await sol().hide();
	await sol().show();
}

/** Replaces the query, and waits until the bookmark with this name is the first row. */
async function find(name: string) {
	await sol().press("cmd+a");
	await sol().type(name);
	await sol().expectRow(0, { text: name });
	await sol().expectRow(0, { text: "Browser Bookmark" });
}

/** Whether the panel shows a patch of this colour (each part 0 or 255), as an icon would be. */
async function shows(colour: Colour) {
	const { rgba } = decodePng((await sol().screenshot()).png);
	let pixels = 0;
	for (let i = 0; i < rgba.length; i += 4) {
		// The screen's colour profile shifts the values, so compare the parts with each other.
		const [on, off] = [255, 0].map((part) => [0, 1, 2].filter((c) => colour[c] === part).map((c) => rgba[i + c]));
		if (Math.min(...on) - Math.max(...off) > 100) pixels++;
	}
	return pixels > 50;
}

async function expectIcon(colour: Colour) {
	await sol().expectElement("bookmark-icon");
	await waitFor(async () => ((await shows(colour)) ? true : undefined), `an icon of colour ${colour}`);
}

/** A reset waits for late work, and fails if a request had no recording. */
async function expectNoRequests() {
	await sol().settled();
	expect(await sol().errors()).toEqual([]);
	await sol().reset();
}

describe("bookmark icons", () => {
	test("a bookmark shows the icon its browser has, read while the browser holds it; without one, a generic icon", async () => {
		const chrome = putChromiumIcons(CHROME, {
			"https://pages.example/docs/": png(32, MAGENTA),
			"https://site.example/another/page": png(32, LIME),
			"https://broken.example/": Buffer.from("not an image"),
		});
		putBookmarks(CHROME, {
			"Magenta docs": "https://pages.example/docs/",
			"Lime site": "https://site.example/",
			"Broken one": "https://broken.example/",
			"Plain page": "https://plain.example/",
			"Bookmarklet thing": "javascript:void(0)",
		});
		const folder = join(sol().configRoot, "e2e/home", CHROME);
		const files = () => readdirSync(folder).map((name) => [name, statSync(join(folder, name)).mtimeMs]);
		const before = files();
		await reopen();

		await find("Magenta docs");
		await expectIcon(MAGENTA);
		await find("Lime site"); // the icon of another page of the site
		await expectIcon(LIME);
		for (const name of ["Broken one", "Plain page", "Bookmarklet thing"]) {
			await find(name);
			await sol().expectElement("bookmark-icon-generic");
			await sol().expectGone("bookmark-icon");
		}

		expect(files()).toEqual(before); // nothing written next to the browser's files
		chrome.close();
		await expectNoRequests();
	});

	test("a damaged database gives generic icons, and is read again after a while", async () => {
		const page = "https://page.example/";
		put(`${VIVALDI}/Favicons`, "not a database ".repeat(1000));
		putBookmarks(VIVALDI, { "Garbage database": page });
		const edge = join(sol().configRoot, "e2e/home", EDGE, "Favicons");
		const whole = putChromiumIcons(EDGE, { [page]: png(32, LIME) });
		whole.exec("PRAGMA journal_mode = DELETE"); // everything in the one file
		whole.close();
		writeFileSync(edge, readFileSync(edge).subarray(0, 5000)); // its tables, without what is in them
		putBookmarks(EDGE, { "Truncated database": page });
		// Also an address that is no text, in the same bookmarks as a good one.
		putBookmarks(CHROME, { "Number address": 5, "Good address": page });
		putChromiumIcons(CHROME, { [page]: png(32, LIME) }).close();
		await reopen();
		await find("Good address");
		await expectIcon(LIME);
		for (const name of ["Garbage database", "Truncated database", "Number address"]) {
			await find(name);
			await sol().expectElement("bookmark-icon-generic");
			await sol().expectGone("bookmark-icon");
		}

		putChromiumIcons(VIVALDI, { [page]: png(32, MAGENTA) }).close();
		await sol().clock({ advance: 10 * 60 * 1000 });
		await reopen();
		await find("Garbage database");
		await expectIcon(MAGENTA);
		await expectNoRequests();
	});

	test("the copies Sol reads are removed, and never lead back to the browser's files", async () => {
		// A profile whose database is a link, with changes left in the write-ahead log. SQLite would
		// write these to the database, and empty the log, if it opened that.
		const page = "https://page.example/";
		const elsewhere = "elsewhere";
		const running = putChromiumIcons(elsewhere, { [page]: png(32, MAGENTA) });
		const linked = join(sol().configRoot, "e2e/home/linked");
		mkdirSync(linked);
		const from = join(sol().configRoot, "e2e/home", elsewhere);
		for (const name of ["Favicons", "Favicons-wal"]) copyFileSync(join(from, name), join(linked, name));
		running.close();
		putBookmarks(EDGE, { "Linked database": page });
		symlinkSync(join(linked, "Favicons"), join(sol().configRoot, "e2e/home", EDGE, "Favicons"));
		const before = contents(linked);
		// A database locked in Finder: a copy of it is locked too.
		putChromiumIcons(VIVALDI, { [page]: png(32, LIME) }).close();
		putBookmarks(VIVALDI, { "Locked database": page });
		const locked = join(sol().configRoot, "e2e/home", VIVALDI, "Favicons");
		// What a Sol left that quit while it read, and what another that still runs is reading.
		const gone = Bun.spawnSync(["true"]).pid;
		const [abandoned, inUse] = [gone, process.pid].map((pid) => join(tmpdir(), `${COPIES}${pid}-test`));
		for (const folder of [abandoned, inUse]) mkdirSync(folder, { recursive: true });

		Bun.spawnSync(["chflags", "uchg", locked]);
		try {
			await reopen();
			await find("Linked database");
			await expectIcon(MAGENTA); // from the log
			await find("Locked database");
			await expectIcon(LIME);
			await waitFor(() => (copiesOf(sol().pid).length === 0 ? true : undefined), "Sol's copies to be removed");
			expect(contents(linked)).toEqual(before);
			expect(copiesOf(gone)).toEqual([]);
			expect(copiesOf(process.pid)).toHaveLength(1);
		} finally {
			Bun.spawnSync(["chflags", "nouchg", locked]);
			Bun.spawnSync(["rm", "-rf", abandoned, inUse]);
		}
		await expectNoRequests();
	});

	test("each browser's own icons are used, Safari's too, and kept when Sol opens again", async () => {
		putChromiumIcons(BRAVE, { "https://brave.example/": png(32, LIME) }).close();
		putBookmarks(BRAVE, { "Brave page": "https://brave.example/" });
		const id = "0D2B6A3C-0000-4000-8000-000000000001";
		const database = new Database(put(`${SAFARI}/Favicon Cache/favicons.db`, ""));
		database.exec("CREATE TABLE page_url(url TEXT, uuid TEXT)");
		database.query("INSERT INTO page_url VALUES (?, ?)").run("https://safari.example", id); // no slash at the end
		database.close();
		const name = new Bun.CryptoHasher("md5").update(id).digest("hex").toUpperCase();
		const icon = put(
			`${SAFARI}/Favicon Cache/favicons/${name}`,
			ico({ size: 16, data: png(16, LIME) }, { size: 32, data: png(32, MAGENTA) }),
		);
		put(
			`${SAFARI}/Bookmarks.plist`,
			`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Children</key><array><dict>
<key>URLString</key><string>https://safari.example/</string>
<key>URIDictionary</key><dict><key>title</key><string>Safari page</string></dict>
</dict></array></dict></plist>`,
		);
		expect(readFileSync(icon).length).toBeGreaterThan(0);
		await reopen();
		for (let round = 0; round < 2; round++) {
			await find("Brave page");
			await expectIcon(LIME);
			await find("Safari page");
			await expectIcon(MAGENTA); // the larger image of the .ico
			await reopen();
		}
		await expectNoRequests();
	});

	test("a quick link shows the icon chosen for it; neither it nor a bookmark asks the network", async () => {
		const link = { id: "wiki", name: "Team wiki", icon: "Book", color: "#FF00FF", text: "https://wiki.example.com", type: "CUSTOM" };
		await sol().reset({ config: { customItems: [link] } });
		putBookmarks(CHROME, { "Team page": "https://team.example/" });
		await reopen();
		await sol().type("team");
		await sol().expectRow(0, { text: "Team page" });
		await sol().expectRow(1, { text: "Team wiki" });
		await waitFor(async () => ((await shows(MAGENTA)) ? true : undefined), "the quick link's icon");
		await sol().expectElement("bookmark-icon-generic");
		await sol().expectGone("bookmark-icon");
		await expectNoRequests();
	});
});

describe("Safari's bookmarks", () => {
	const plist = (children: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Children</key><array>${children}</array></dict></plist>`;
	const url = (address: string) => `<key>URLString</key><string>${address}</string>`;

	test("one without a title is listed by its address, and odd entries don't get in the way", async () => {
		putBookmarks(CHROME, { "Chrome page": "https://chrome.example/" });
		put(
			`${SAFARI}/Bookmarks.plist`,
			plist(`
<dict>${url("https://untitled.example/")}</dict>
<dict>${url("https://nameless.example/")}<key>URIDictionary</key><dict/></dict>
<dict><key>URLString</key><integer>1</integer></dict>
<string>not an entry</string>
<dict><key>Children</key><string>not a list</string></dict>
<dict><key>Children</key><array><dict>${url("https://nested.example/")}
<key>URIDictionary</key><dict><key>title</key><string>Nested page</string></dict></dict></array></dict>`),
		);
		await reopen();
		for (const [query, name] of [
			["untitled", "https://untitled.example/"],
			["nameless", "https://nameless.example/"],
			["nested", "Nested page"],
			["chrome page", "Chrome page"],
		]) {
			await sol().press("cmd+a");
			await sol().type(query);
			await sol().expectRow(0, { text: name });
			await sol().expectRow(0, { text: "Browser Bookmark" });
		}
	});

	test("a file that can't be read leaves the other browsers' bookmarks", async () => {
		putBookmarks(CHROME, { "Chrome page": "https://chrome.example/" });
		put(`${SAFARI}/Bookmarks.plist`, "not a property list");
		await reopen();
		await sol().type("chrome page");
		await sol().expectRow(0, { text: "Chrome page" });
	});
});
