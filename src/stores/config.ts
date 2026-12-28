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

/** What a file holds. `unreadable`: it is there, but isn't a JSON object or can't be read. */
export function readJsonFile(
	name: FileName,
): Contents | "missing" | "unreadable" {
	const text = solNative.readFile(pathOf(name));
	if (text == null) {
		return solNative.exists(pathOf(name)) ? "unreadable" : "missing";
	}
	try {
		const contents = JSON.parse(text);
		return isRecord(contents) ? contents : "unreadable";
	} catch {
		return "unreadable";
	}
}

export function writeJsonFile(name: FileName, contents: Contents): boolean {
	const written = solNative.writeFile(
		pathOf(name),
		JSON.stringify(contents, null, 2),
	);
	if (!written) console.error(`Failed to write ${name}`);
	return written;
}

/**
 * Keeps the file as it is now in a copy next to it, `config.backup-<time>.json`, unless an earlier
 * copy has the same text. Returns the copy's name, or null if it couldn't be made.
 */
export function keepCopy(name: FileName): string | null {
	const base = `${name.replace(".json", "")}.backup-`;
	try {
		const names = solNative.ls(CONFIG_DIRECTORY_PATH);
		const text = solNative.readFile(pathOf(name));
		const same = names.find(
			(other) =>
				text != null &&
				other.startsWith(base) &&
				solNative.readFile(pathOf(other)) === text,
		);
		if (same) return same;

		const time = new Date(now()).toISOString().replace(/\..*|[-:]/g, "");
		let copy = `${base}${time}.json`;
		for (let i = 2; names.includes(copy); i++) {
			copy = `${base}${time}-${i}.json`;
		}
		solNative.cp(pathOf(name), pathOf(copy));
		return copy;
	} catch (e) {
		console.error(`Failed to copy ${name}:`, e);
		return null;
	}
}
