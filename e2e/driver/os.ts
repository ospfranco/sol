// OS smoke helpers (docs/fork/testing.md): real macOS input (System
// Events key presses and typing, app activation) against a build that behaves like the real
// Sol, observed from outside (the Accessibility tree, the system clipboard, TextEdit's text).
//
// OS-SMOKE-GUARD: this module takes over the keyboard, the frontmost app, the system clipboard
// and ~/.config/sol. It refuses to load anywhere but a GitHub-hosted runner (an ephemeral VM):
// the check below runs before any of its code can, so importing it elsewhere throws and drives
// nothing. Never run the OS smoke on a developer's Mac; `scripts/e2e-os.sh` is how CI runs it.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { waitFor } from "./index";

/** What a GitHub-hosted runner sets; the OS smoke runs nowhere else. */
export const HOSTED_RUNNER_ENV = { CI: "true", GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted" } as const;

/** Why the OS smoke may not run here, or null on a GitHub-hosted runner. */
export function osSmokeRefusal(env: Record<string, string | undefined> = process.env): string | null {
	const missing = Object.entries(HOSTED_RUNNER_ENV).filter(([name, value]) => env[name] !== value);
	if (missing.length === 0) return null;
	return (
		"OS-SMOKE-GUARD: refusing to load e2e/driver/os.ts: the OS smoke tests take over the keyboard, " +
		"the frontmost app and the clipboard, so they run only on a GitHub-hosted runner " +
		`(not set here: ${missing.map(([name, value]) => `${name}=${value}`).join(", ")}). Nothing was run.`
	);
}

const refusal = osSmokeRefusal();
if (refusal) throw new Error(refusal);

const REPO = resolve(import.meta.dir, "../..");
/** The build under test: the Debug app with its JS bundled (scripts/e2e-os.sh build). */
export const SOL_APP = process.env.SOL_OS_APP ?? join(REPO, "build/Build/Products/Debug/sol-debug.app");
export const SOL_BUNDLE_ID = "com.ospfranco.sol.debug";
/** Where every Sol build keeps its settings; seeded on the runner, never touched elsewhere. */
const CONFIG_ROOT = join(homedir(), ".config", "sol");
/** Marks a config root the OS smoke seeded: only such a one may be replaced or removed. */
const SEEDED_MARKER = join(CONFIG_ROOT, ".seeded-by-os-smoke");
/** Real input and the apps' reactions are slower than the bridge: waits poll up to this long. */
export const OS_WAIT_MS = 10_000;

/** macOS virtual key codes the tests press. */
export const KEY = { a: 0, return: 36, delete: 51, escape: 53, space: 49 } as const;
export type Modifier = "command" | "option" | "control" | "shift";

/** Placeholders of the panel's text field: they tell the search screen from the others. */
export const SEARCH_PLACEHOLDER = "Search your mac...";

/**
 * Settings for the first launch (the e2e default fixture's, spelled out): ⌥Space opens the
 * panel; no onboarding (any portable key in config.json skips it), no login item.
 */
const SOL_CONFIG = {
	globalShortcut: "option",
	launchAtLogin: false,
	hasDismissedGettingStarted: true,
};

async function run(cmd: string[], stdin?: string): Promise<string> {
	const proc = Bun.spawn(cmd, {
		stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
		stdout: "pipe",
		stderr: "pipe",
	});
	const [out, err, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code !== 0) throw new Error(`${cmd[0]} exited ${code}: ${err.trim() || out.trim()}`);
	return out.replace(/\n$/, "");
}

/** Runs JavaScript for Automation (osascript); returns what the script's last value prints. */
function jxa(script: string): Promise<string> {
	return run(["osascript", "-l", "JavaScript", "-e", script]);
}

/** Presses one key through System Events, as the keyboard would (a CGEvent into the session). */
export async function pressKey(code: number, modifiers: Modifier[] = []): Promise<void> {
	const using = modifiers.length ? `, {using: ${JSON.stringify(modifiers.map((m) => `${m} down`))}}` : "";
	await jxa(`Application("System Events").keyCode(${code}${using}); ""`);
}

/** Types text key by key through System Events. */
export async function typeText(text: string): Promise<void> {
	await jxa(`Application("System Events").keystroke(${JSON.stringify(text)}); ""`);
}

/** A text field in Sol's windows, read through the Accessibility tree. */
export type Field = { role: string; value?: string; placeholder?: string };
/** `changing`: a window came or went while it was read (its elements vanished); read again. */
export type PanelState = { running: boolean; fields: Field[]; changing?: boolean };

/** Sol's process and the text fields of its on-screen windows (none while the panel is hidden). */
export async function panel(): Promise<PanelState> {
	return JSON.parse(
		await jxa(`
			const procs = Application("System Events").applicationProcesses.whose({ bundleIdentifier: ${JSON.stringify(SOL_BUNDLE_ID)} })();
			const out = { running: procs.length > 0, fields: [] };
			try {
				for (const w of procs.length ? procs[0].windows() : []) {
					for (const e of w.entireContents()) {
						let role;
						try { role = e.role(); } catch (_) { continue; }
						if (role !== "AXTextField" && role !== "AXTextArea") continue;
						const field = { role };
						try { field.value = e.value(); } catch (_) {}
						try { field.placeholder = e.attributes.byName("AXPlaceholderValue").value(); } catch (_) {}
						out.fields.push(field);
					}
				}
			} catch (error) {
				out.changing = true;
				out.error = String(error);
			}
			JSON.stringify(out);
		`),
	);
}

/** Waits until the panel shows a field with `placeholder` (and `value`, if given); returns it. */
export async function expectPanel(placeholder: string, value?: string, timeout = OS_WAIT_MS): Promise<Field> {
	let last: PanelState | undefined;
	return waitFor(
		async () => {
			last = await panel();
			if (last.changing) return undefined;
			return last.fields.find((f) => f.placeholder === placeholder && (value === undefined || f.value === value));
		},
		() => `Sol's panel with a "${placeholder}" field${value === undefined ? "" : ` holding "${value}"`} (seen: ${JSON.stringify(last)})`,
		timeout,
		100,
	);
}

/**
 * Empties the field with ⌘A and Delete, again until it is empty: on a runner a key can go elsewhere, as
 * when macOS shows a prompt. Only to set a test up, never to check that a key works: a second try there
 * would hide a failure.
 */
export async function emptyField(placeholder: string, timeout = OS_WAIT_MS): Promise<void> {
	let last: PanelState | undefined;
	await waitFor(
		async () => {
			await pressKey(KEY.a, ["command"]);
			await pressKey(KEY.delete);
			last = await panel();
			if (last.changing) return undefined;
			return last.fields.some((f) => f.placeholder === placeholder && f.value === "") ? true : undefined;
		},
		() => `the "${placeholder}" field to be empty after ⌘A and Delete (seen: ${JSON.stringify(last)})`,
		timeout,
		100,
	);
}

/** Waits until Sol runs with no panel on screen. */
export async function expectPanelHidden(timeout = OS_WAIT_MS): Promise<void> {
	let last: PanelState | undefined;
	await waitFor(
		async () => {
			last = await panel();
			return last.running && !last.changing && last.fields.length === 0 ? true : undefined;
		},
		() => `Sol's panel to be hidden (seen: ${JSON.stringify(last)})`,
		timeout,
		100,
	);
}

/** The name of the frontmost app. */
export function frontmost(): Promise<string> {
	return jxa(`Application("System Events").applicationProcesses.whose({ frontmost: true })()[0].name()`);
}

/** Brings an app to the front through LaunchServices (as the Dock or ⌘Tab would) and waits for it. */
export async function activate(app: string): Promise<void> {
	await run(["open", "-a", app]);
	let last = "";
	await waitFor(
		async () => {
			last = await frontmost();
			return last === app ? true : undefined;
		},
		() => `${app} to be frontmost (frontmost: ${last})`,
		OS_WAIT_MS,
		100,
	);
}

/** The system clipboard's text. */
export function clipboard(): Promise<string> {
	return run(["pbpaste"]);
}

/** Waits until the system clipboard's text contains `text`; returns the whole text. */
export async function expectClipboard(text: string, timeout = OS_WAIT_MS): Promise<string> {
	let last = "";
	return waitFor(
		async () => {
			last = await clipboard();
			return last.includes(text) ? last : undefined;
		},
		() => `the system clipboard to contain ${JSON.stringify(text)} (holds: ${JSON.stringify(last)})`,
		timeout,
		100,
	);
}

/** Puts text on the system clipboard. */
export async function setClipboard(text: string): Promise<void> {
	await run(["pbcopy"], text);
}

/** The text of TextEdit's front document, read through the Accessibility tree. */
export function textEditText(): Promise<string> {
	return jxa(`
		const w = Application("System Events").processes.byName("TextEdit").windows()[0];
		let text = null;
		for (const e of w ? w.entireContents() : []) {
			try { if (e.role() === "AXTextArea") { text = e.value(); break; } } catch (_) {}
		}
		if (text === null) throw new Error("TextEdit shows no text area");
		text;
	`);
}

/** Waits until TextEdit's front document holds exactly `expected`. */
export async function expectTextEdit(expected: string, timeout = OS_WAIT_MS): Promise<void> {
	let last = "";
	await waitFor(
		async () => {
			// A document window that is still opening has no text area yet: read again.
			last = await textEditText().catch((error: Error) => `<${error.message}>`);
			return last === expected ? true : undefined;
		},
		() => `TextEdit to hold ${JSON.stringify(expected)} (holds: ${JSON.stringify(last)})`,
		timeout,
		100,
	);
}

/** Opens an empty plain-text document in TextEdit and waits until it is frontmost and editable. */
export async function openTextEdit(): Promise<void> {
	// No windows restored from an earlier pass: the front window must be this document.
	await run(["defaults", "write", "com.apple.TextEdit", "ApplePersistenceIgnoreState", "-bool", "YES"]);
	const file = join(mkdtempSync(join(tmpdir(), "sol-os-smoke-")), "note.txt");
	writeFileSync(file, "");
	await run(["open", "-a", "TextEdit", file]);
	await activate("TextEdit");
	await expectTextEdit("");
}

/**
 * Seeds ~/.config/sol, launches Sol in the background, as a login item would, and waits until it
 * has loaded its settings and registered its hotkeys: it writes state.json right after
 * (`ui.store` hydrate → persist). Replaces a config root only if the OS smoke seeded it (an
 * earlier pass of `--rerun-each`); any other one is refused.
 */
export async function launchSol(): Promise<void> {
	if (existsSync(CONFIG_ROOT)) {
		if (!existsSync(SEEDED_MARKER)) throw new Error(`${CONFIG_ROOT} exists: refusing to overwrite a Sol configuration`);
		rmSync(CONFIG_ROOT, { recursive: true, force: true });
	}
	mkdirSync(CONFIG_ROOT, { recursive: true });
	writeFileSync(SEEDED_MARKER, "");
	writeFileSync(join(CONFIG_ROOT, "config.json"), JSON.stringify(SOL_CONFIG, null, 2));
	await run(["open", "-g", SOL_APP]);
	await waitFor(
		() => (existsSync(join(CONFIG_ROOT, "state.json")) ? true : undefined),
		`Sol to load its settings (${CONFIG_ROOT}/state.json)`,
		60_000,
		100,
	);
}

/** Whether a process with this exact name runs. */
async function running(name: string): Promise<boolean> {
	return run(["pgrep", "-x", name]).then(
		() => true,
		() => false,
	);
}

/**
 * Before each test: the panel hidden, TextEdit frontmost with an empty document. Every key
 * goes in as real input; the document is emptied with ⌘A and Delete.
 */
export async function resetScene(): Promise<void> {
	let state: PanelState | undefined;
	await waitFor(
		async () => {
			state = await panel();
			return state.changing ? undefined : state;
		},
		"a steady read of Sol's panel",
		OS_WAIT_MS,
		100,
	);
	if (state && state.fields.length > 0) {
		await pressKey(KEY.space, ["option"]);
		await expectPanelHidden();
	}
	await activate("TextEdit");
	await pressKey(KEY.a, ["command"]);
	await pressKey(KEY.delete);
	await expectTextEdit("");
}

/**
 * Kills Sol and TextEdit (TextEdit would ask to save the edited document), waits until both are
 * gone, and removes the config root the OS smoke seeded, so a next pass starts the same way.
 */
export async function quitAll(): Promise<void> {
	for (const name of ["sol-debug", "TextEdit"]) {
		await run(["pkill", "-KILL", "-x", name]).catch(() => undefined);
		await waitFor(async () => ((await running(name)) ? undefined : true), `${name} to quit`, OS_WAIT_MS, 100);
	}
	if (existsSync(SEEDED_MARKER)) rmSync(CONFIG_ROOT, { recursive: true, force: true });
}
