import { now } from "../lib/clock";
import { solNative } from "../lib/SolNative";

// Fork: from native, so the E2E build can point it at a temp dir.
const CONFIG_DIRECTORY_PATH = solNative.configRoot;
const SCRIPTS_DIRECTORY_PATH = `${CONFIG_DIRECTORY_PATH}/scripts`;

const ensureDirectory = (path: string) => {
	if (solNative.exists(path)) {
		return;
	}

	try {
		solNative.mkdir(path);
	} catch (e) {
		console.error(`Failed to create ${path}:`, e);
	}
};

ensureDirectory(CONFIG_DIRECTORY_PATH);
ensureDirectory(SCRIPTS_DIRECTORY_PATH);

export type FileName = "config.json" | "state.json";
export type Contents = Record<string, unknown>;

export const isRecord = (value: unknown): value is Contents =>
	value != null && typeof value === "object" && !Array.isArray(value);

const pathOf = (name: string) => `${CONFIG_DIRECTORY_PATH}/${name}`;

/** The file's text, or why there is none: enough to see whether the file changed. */
export function readText(name: FileName): string {
	return (
		solNative.readFile(pathOf(name), true) ??
		(solNative.exists(pathOf(name)) ? UNREADABLE : MISSING)
	);
}
const MISSING = "(missing)";
const UNREADABLE = "(unreadable)";

/** What a file's text holds. `unreadable`: it is there, but isn't a JSON object or can't be read. */
export function parseText(text: string): Contents | "missing" | "unreadable" {
	if (text === MISSING) return "missing";
	try {
		const contents = JSON.parse(text);
		return isRecord(contents) ? contents : "unreadable";
	} catch {
		return "unreadable";
	}
}

/** Returns the text it wrote, or null if it couldn't. */
export function writeJsonFile(
	name: FileName,
	contents: Contents,
): string | null {
	const text = JSON.stringify(contents, null, 2);
	if (solNative.writeFile(pathOf(name), text)) return text;
	console.error(`Failed to write ${name}`);
	return null;
}

/**
 * Keeps the file as it is now in a copy next to it, `config.backup-<time>.json`, unless one of the
 * copies is the same; the newest five stay. Returns the copy's name, or null if there is none.
 */
export function keepCopy(name: FileName): string | null {
	const time = new Date(now()).toISOString().replace(/\..*|[-:]/g, "");
	const copy = solNative.keepCopy(pathOf(name), time);
	if (!copy) console.error(`Failed to copy ${name}`);
	return copy;
}
