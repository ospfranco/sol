// Apps found in the application folders, here folders of the fixture (e2e/Applications, and
// Applications in its home). What changed in them is right the next time Sol opens; without a change
// Sol doesn't go through them again.

import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setupSol } from "../driver";

const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`;

const appFile = (path: string) => `${path}/Contents/Info.plist`;

const sol = setupSol({ files: { [`e2e/${appFile("Applications/Alpha Notes.app")}`]: PLIST } });

const at = (path: string) => join(sol().configRoot, "e2e", path);

function install(path: string) {
	mkdirSync(dirname(at(appFile(path))), { recursive: true });
	writeFileSync(at(appFile(path)), PLIST);
}

/** An alias as the Finder makes them, which unlike a symbolic link is a file of its own. */
function makeAlias(target: string, path: string) {
	const script = `ObjC.import("Foundation");
function run([target, path]) {
	const url = $.NSURL.fileURLWithPath(target);
	const forAlias = $.NSURLBookmarkCreationSuitableForBookmarkFile;
	const data = url.bookmarkDataWithOptionsIncludingResourceValuesForKeysRelativeToURLError(forAlias, $(), $(), null);
	if (!$.NSURL.writeBookmarkDataToURLOptionsError(data, $.NSURL.fileURLWithPath(path), 0, null)) throw new Error("no alias");
}`;
	execFileSync("osascript", ["-l", "JavaScript", "-e", script, at(target), at(path)]);
}

async function reopen() {
	await sol().hide();
	await sol().show();
}

/** Replaces the query, and waits until the app with this name is the first row. */
async function find(name: string) {
	await sol().press("cmd+a");
	await sol().type(name);
	await sol().expectRow(0, { text: name });
}

/** Waits until the list no longer has this app. */
async function findNot(name: string) {
	await sol().press("cmd+a");
	await sol().type(name);
	await sol().expectRow(0, { text: `Search Google for "${name}"` });
}

/** How often Sol went through the folders since. */
const scans = async (mark: number) => (await sol().effects(mark)).filter(({ kind }) => kind === "scanApplications").length;

describe("installed apps", () => {
	test("opening Sol scans the folders only when something in them changed", async () => {
		await find("Alpha Notes");
		const mark = await sol().effectsMark();
		for (let i = 0; i < 3; i++) await reopen();
		install("Applications/Beta Player.app");
		await reopen();
		await find("Beta Player"); // the scan of this last time, after any before it
		expect(await scans(mark)).toBe(1);
	});

	test("an app that is updated in place is looked at again", async () => {
		await reopen();
		const mark = await sol().effectsMark();
		// As an installer does that writes in the app: the folders stay as they were
		writeFileSync(at(appFile("Applications/Alpha Notes.app")), PLIST.replace("</dict>", "<key>CFBundleVersion</key><string>2</string></dict>"));
		await reopen();
		await find("Alpha Notes");
		await reopen();
		await find("Alpha Notes");
		expect(await scans(mark)).toBe(1);
	});

	test("an app that is renamed or removed is right the next time, also in a subfolder", async () => {
		install("Applications/Utilities/Beta Player.app");
		await reopen();
		await find("Beta Player");
		renameSync(at("Applications/Utilities/Beta Player.app"), at("Applications/Utilities/Gamma Player.app"));
		await reopen();
		await find("Gamma Player");
		await findNot("Beta Player");
		rmSync(at("Applications/Utilities/Gamma Player.app"), { recursive: true });
		await reopen();
		await findNot("Gamma Player");
		await find("Alpha Notes");
	});

	test("the user's own folder may appear later", async () => {
		await reopen();
		install("home/Applications/Beta Player.app");
		await reopen();
		await find("Beta Player");
	});

	test("links to an app and to a folder elsewhere are followed, and what changes there is seen", async () => {
		install("elsewhere/Beta Player.app");
		mkdirSync(at("shelf"));
		symlinkSync(at("elsewhere/Beta Player.app"), at("Applications/Beta Player.app"));
		symlinkSync(at("shelf"), at("Applications/Shelf"));
		await reopen();
		await find("Beta Player");
		install("shelf/Delta Editor.app");
		renameSync(at("elsewhere"), at("moved")); // now the first link leads nowhere
		await reopen();
		await find("Delta Editor");
		await findNot("Beta Player");
		renameSync(at("moved"), at("elsewhere"));
		await reopen();
		await find("Beta Player");
	});

	test("an alias is followed, also when its app comes back after it was gone", async () => {
		install("elsewhere/Beta Player.app");
		makeAlias("elsewhere/Beta Player.app", "Applications/Beta Player.app");
		await reopen();
		await find("Beta Player");
		rmSync(at("elsewhere"), { recursive: true });
		await reopen();
		await findNot("Beta Player");
		install("elsewhere/Beta Player.app");
		await reopen();
		await find("Beta Player");
	});

	test("a folder that can't be read, whatever its name, leaves the other apps", async () => {
		const odd = at("Applications/100%20Set %n%@");
		mkdirSync(odd);
		chmodSync(odd, 0);
		try {
			await reopen();
			await find("Alpha Notes");
			install("Applications/Beta Player.app");
			await reopen();
			await find("Beta Player");
		} finally {
			chmodSync(odd, 0o755);
		}
	});
});
