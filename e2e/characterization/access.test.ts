// The bar on the empty search when Sol lacks access it needs, and Settings → Access, which lists
// that access and asks for it. The answers come from the fixture (e2e/permissions.json); prompts,
// System Settings and tccutil are recorded, never run.

import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setupSol } from "../driver";

const sol = setupSol();

const BAR = "Sol needs access to work fully";
const PRIVACY = "x-apple.systempreferences:com.apple.preference.security?Privacy_";
const FILE = "e2e/permissions.json";
const SAFARI_BOOKMARKS = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Children</key><array/></dict></plist>`;

type Status = "authorized" | "denied" | "restricted" | "notDetermined";
type Permissions = { accessibility?: Status; calendar?: Status; location?: Status };

const files = (permissions: Permissions) => ({ [FILE]: JSON.stringify(permissions) });

/** What macOS answers from now on, as when the user changes it in System Settings. */
function setPermissions(permissions: Permissions) {
	writeFileSync(join(sol().configRoot, FILE), JSON.stringify(permissions));
}

async function texts() {
	return (await sol().tree()).filter((node) => !node.hidden).map((node) => node.text ?? "");
}

async function openAccess() {
	await sol().type("sol settings");
	await sol().expectRow(0, { text: "Sol Settings" });
	await sol().press("enter");
	await sol().click({ text: "Access" });
	await sol().expectElement("access-accessibility");
}

describe("access bar", () => {
	test("shows only while Accessibility is missing: the rest is optional, whatever old calendar settings say", async () => {
		const cases: { permissions: Permissions; config?: Record<string, boolean>; bar: boolean }[] = [
			{ permissions: { accessibility: "denied" }, bar: true },
			{ permissions: { accessibility: "notDetermined", location: "authorized" }, bar: true },
			{ permissions: { location: "denied" }, bar: false },
			// Settings of the calendar this fork removed, still in config.json.
			{ permissions: { calendar: "denied" }, config: { calendarEnabled: true, showUpcomingEvent: true }, bar: false },
		];
		for (const { permissions, config, bar } of cases) {
			await sol().reset({ config, files: files(permissions) });
			await sol().settled();
			const shown = (await texts()).filter((text) => text === BAR).length;
			expect({ permissions, config, shown }).toEqual({ permissions, config, shown: bar ? 1 : 0 });
		}
	});

	test("goes while text is typed, and Enter then acts on the text", async () => {
		await sol().reset({ files: files({ accessibility: "denied" }) });
		await sol().waitForText(BAR);
		await sol().type("safari");
		await sol().expectRow(0, { text: "Safari" });
		expect(await texts()).not.toContain(BAR);
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openFile", path: /Safari\.app/ }, { kind: "hide" }]);
	});

	test("is gone the next time Sol shows after access is given, and back after it is taken away", async () => {
		await sol().reset({ config: { calendarEnabled: true }, files: files({ accessibility: "denied" }) });
		await sol().waitForText(BAR);
		await sol().hide();
		setPermissions({ accessibility: "authorized" });
		await sol().show();
		await sol().expectGone("access-bar");
		await sol().hide();
		setPermissions({ accessibility: "denied" });
		await sol().show();
		await sol().waitForText(BAR);
	});

	test("comes before the getting-started bar, which shows once access is given", async () => {
		await sol().reset({ config: { hasDismissedGettingStarted: false }, files: files({ accessibility: "denied" }) });
		await sol().waitForText(BAR);
		expect((await texts()).filter((text) => /getting started/.test(text))).toEqual([]);
		await sol().hide();
		setPermissions({});
		await sol().show();
		await sol().waitForText(/getting started/);
		expect(await texts()).not.toContain(BAR);
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openURL", url: /getting_started/ }]);
	});

	test("Enter opens the Access page and asks for nothing yet", async () => {
		await sol().reset({ files: files({ accessibility: "denied" }) });
		await sol().waitForText(BAR);
		await sol().press("enter");
		await sol().expectElement("access-accessibility", { text: "Grant accessibility access" });
		await sol().settled();
		expect(await sol().effects()).toEqual([]);
	});

	test("a click opens the Access page too; Settings opens on General again after that", async () => {
		await sol().reset({ files: files({ accessibility: "denied" }) });
		await sol().click({ text: BAR });
		await sol().expectElement("access-accessibility", { text: "Grant accessibility access" });
		await sol().press("escape");
		await sol().waitForText(BAR);
		await sol().type("sol settings");
		await sol().expectRow(0, { text: "Sol Settings" });
		await sol().press("enter");
		await sol().waitForText("Search engine");
		await sol().expectGone("access-accessibility");
	});
});

describe("Access page", () => {
	/** Clicks a button that hides Sol and then does `effect`, in that order. */
	async function clickThenHidden(text: string, effect: { kind: string; [key: string]: unknown }) {
		const mark = await sol().effectsMark();
		await sol().click({ text });
		const [hide, done] = await sol().expectEffects([{ kind: "hide" }, effect], { since: mark });
		expect(hide.seq).toBeLessThan(done.seq);
		return sol().effects(mark);
	}

	test("lists what is granted, what isn't and what is optional", async () => {
		await sol().reset({
			files: files({ accessibility: "denied" }),
		});
		await openAccess();
		await sol().expectElement("access-accessibility", { text: "Grant accessibility access" });
		await sol().expectElement("access-full-disk-access", { text: "Open disk access settings" });
		await sol().expectElement("access-location", { text: "Grant location access" });
		expect(await sol().textsOf("access-accessibility")).not.toContain("Optional");
		for (const id of ["access-full-disk-access", "access-location"]) {
			await sol().expectElement(id, { text: "Optional" });
		}
		expect((await texts()).filter((text) => /calendar/i.test(text))).toEqual([]);

		await sol().reset({
			files: {
				...files({ accessibility: "authorized", location: "authorized" }),
				"e2e/home/Library/Safari/Bookmarks.plist": SAFARI_BOOKMARKS,
			},
		});
		await openAccess();
		for (const id of ["access-accessibility", "access-full-disk-access", "access-location"]) {
			await sol().expectElement(id, { text: "Granted" });
		}
		expect((await texts()).filter((text) => /^(Grant |Open )/.test(text) && text !== "Granted")).toEqual([]);
	});

	test("Accessibility: clears Sol's own stale entry, asks, then opens System Settings", async () => {
		await sol().reset({ files: files({ accessibility: "denied" }) });
		await openAccess();
		// macOS may skip its prompt, so System Settings opens as well.
		const effects = await clickThenHidden("Grant accessibility access", {
			kind: "openURL",
			url: `${PRIVACY}Accessibility`,
		});
		expect(effects.map((e) => e.kind)).toEqual([
			"hide",
			"clearAccessibilityEntry",
			"requestAccessibilityAccess",
			"openURL",
		]);
		expect(effects[1].bundleId).toBe("com.weaselandfox.sol.e2e");
	});

	test("Accessibility: with an entry that works by now, clears nothing and opens nothing", async () => {
		await sol().reset({ files: files({ accessibility: "denied" }) });
		await openAccess();
		setPermissions({ accessibility: "authorized" });
		const mark = await sol().effectsMark();
		await clickThenHidden("Grant accessibility access", { kind: "requestAccessibilityAccess" });
		// The answer comes after `settled`: open the page again, which takes longer.
		await sol().show();
		await openAccess();
		await sol().expectElement("access-accessibility", { text: "Granted" });
		expect((await sol().effects(mark)).map((e) => e.kind)).toEqual([
			"hide",
			"requestAccessibilityAccess",
			"show",
		]);
	});

	test("Location: asks the first time, opens System Settings once refused", async () => {
		await openAccess();
		await clickThenHidden("Grant location access", { kind: "requestLocationAccess" });
		await sol().reset({ files: files({ location: "denied" }) });
		await openAccess();
		await clickThenHidden("Open location settings", { kind: "openURL", url: `${PRIVACY}LocationServices` });
	});

	test("Full Disk Access: opens System Settings", async () => {
		await openAccess();
		await clickThenHidden("Open disk access settings", { kind: "openURL", url: `${PRIVACY}AllFiles` });
	});

	test("shows access given in the meantime when Sol opens on it again", async () => {
		await sol().reset({ files: files({ accessibility: "denied" }) });
		await openAccess();
		await sol().hide();
		setPermissions({ accessibility: "authorized", location: "authorized" });
		await sol().show();
		await openAccess();
		await sol().expectElement("access-accessibility", { text: "Granted" });
		await sol().expectElement("access-location", { text: "Granted" });
	});
});
