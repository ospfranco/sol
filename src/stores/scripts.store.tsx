import { makeAutoObservable, runInAction } from "mobx";
import { type Item, ItemType } from "lib/item";
import { solNative } from "lib/SolNative";
import type { IRootStore } from "store";

const getScriptsPath = () => `${solNative.configRoot}/scripts`; // Fork: config root

function parseScriptMetadata(content: string, fileName: string) {
	// Default values
	let name = fileName.replace(/\..*$/, "");
	let icon = "💻";

	// Try to extract metadata from comments
	const nameMatch = content.match(/^#\s*name:\s*(.+)$/im);
	if (nameMatch) name = nameMatch[1].trim();
	const iconMatch = content.match(/^#\s*icon:\s*(.+)$/im);
	if (iconMatch) icon = iconMatch[1].trim();

	return { name, icon };
}

export type ScriptsStore = ReturnType<typeof createScriptsStore>;

export const createScriptsStore = (root: IRootStore) => {
	const scriptsPath = getScriptsPath();

	const store = makeAutoObservable({
		scripts: [] as Item[],

		loadScripts() {
			let files: string[] = [];
			try {
				files = solNative.ls(scriptsPath);
			} catch {
				// No folder, or one that can't be read: no scripts until that changes.
			}
			const scriptItems: Item[] = [];
			const allowedExtensions = [
				// '.sh', '.py', '.js', '.ts', '.rb', '.pl', '.command', '.applescript', '.scpt', '.zsh', '.bash'
				".sh",
				".applescript",
			];
			for (const file of files) {
				const fullPath = `${scriptsPath}/${file}`;
				// Only consider files with allowed script extensions
				if (!allowedExtensions.some((ext) => file.endsWith(ext))) continue;
				const content = solNative.readFile(fullPath);
				if (!content) continue;
				const { name, icon } = parseScriptMetadata(content, file);
				scriptItems.push({
					id: `script-${file}`,
					name,
					icon,
					type: ItemType.USER_SCRIPT,
					callback: async () => {
						try {
							if (file.endsWith(".applescript")) {
								await solNative.executeAppleScript(content);
							} else {
								await solNative.executeBashScript(content);
							}
						} catch (e) {
							solNative.showToast(`Error executing script ${e}`, "error");
						}
					},
				});
			}
			store.scripts = scriptItems;
		},

		cleanUp() {
			listener.remove();
		},
	});

	// Native watches the folder. Listening comes first, so no change is missed.
	const listener = solNative.addListener("scriptsChanged", () =>
		store.loadScripts(),
	);
	store.loadScripts();

	return store;
};
