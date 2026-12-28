// The items' global shortcuts: setting, recording and pressing them. The shortcuts themselves are
// in the UI store, with everything else that is saved.

import { defaultShortcuts, normalizeShortcut } from "lib/shortcuts";
import { solNative } from "lib/SolNative";
import { makeAutoObservable, runInAction, toJS } from "mobx";
import type { IRootStore } from "store";
import { runItem } from "./runItem";
import type { UIStore } from "./ui.store";

const itemsThatShouldShowWindow = ["emoji_picker"];

/** Registers the shortcuts with macOS, without those of disabled items. */
export const registerHotkeys = (
	ui: Pick<UIStore, "shortcuts" | "isItemDisabled">,
) =>
	solNative.updateHotkeys(
		Object.fromEntries(
			Object.entries(toJS(ui.shortcuts)).filter(
				([id]) => !ui.isItemDisabled(id),
			),
		),
	);

export type ShortcutsStore = ReturnType<typeof createShortcutsStore>;

export const createShortcutsStore = (root: IRootStore) => {
	// Closes the recorder a moment after a shortcut was recorded.
	let recorderTimer = 0;

	const store = makeAutoObservable({
		showKeyboardRecorder: false,
		keyboardRecorderSelectedItem: null as string | null,
		shortcutSearchMode: false,
		shortcutSearchFilter: null as string | null,

		onHotKey: ({ id }: { id: string }) => {
			root.ui.loadIfChanged();
			const item = root.ui.allItems.find((i) => i.id === id);

			if (item == null || root.ui.isItemDisabled(id)) {
				return;
			}

			root.ui.recordItemSelection(item); // Fork: counts as an opening
			runItem(item);

			// Also for an item that asks to be confirmed first.
			if (
				itemsThatShouldShowWindow.includes(item.id) ||
				root.ui.confirmDialogShown
			) {
				setTimeout(solNative.showWindow, 0);
			}
		},

		setShortcut(id: string, shortcut: string) {
			const normalizedShortcut = normalizeShortcut(shortcut);

			// Check for duplicate shortcut
			if (normalizedShortcut !== "") {
				const isDuplicate = Object.entries(root.ui.shortcuts).some(
					([key, value]) => value === normalizedShortcut && key !== id,
				);
				if (isDuplicate) {
					solNative.showToast("Shortcut already exists", "error", 4);
					return;
				}
			}

			root.ui.shortcuts[id] = normalizedShortcut;
			registerHotkeys(root.ui);
		},
		removeShortcut(id: string) {
			if (root.ui.shortcuts[id] === undefined) return;
			delete root.ui.shortcuts[id];
			registerHotkeys(root.ui);
		},
		restoreDefaultShorcuts() {
			root.ui.shortcuts = defaultShortcuts;
			registerHotkeys(root.ui);
		},

		closeKeyboardRecorder: () => {
			clearTimeout(recorderTimer);
			store.showKeyboardRecorder = false;
			store.keyboardRecorderSelectedItem = null;
			store.shortcutSearchMode = false;
		},
		setShowKeyboardRecorderForItem: (show: boolean, itemId: string) => {
			clearTimeout(recorderTimer); // it was for the item before
			store.showKeyboardRecorder = show;
			store.keyboardRecorderSelectedItem = itemId;
			store.shortcutSearchMode = false;
		},
		startShortcutSearch: () => {
			clearTimeout(recorderTimer);
			store.showKeyboardRecorder = true;
			store.shortcutSearchMode = true;
			store.keyboardRecorderSelectedItem = null;
		},
		clearShortcutSearch: () => {
			store.shortcutSearchFilter = null;
			store.shortcutSearchMode = false;
		},
		setShortcutFromUI: (shortcut: string[]) => {
			const normalizedShortcut = normalizeShortcut(shortcut.join("+"));
			clearTimeout(recorderTimer);

			// Check if we're in shortcut search mode
			if (store.shortcutSearchMode) {
				store.shortcutSearchFilter = normalizedShortcut;
				recorderTimer = setTimeout(() => {
					runInAction(() => {
						store.showKeyboardRecorder = false;
						store.shortcutSearchMode = false;
					});
				}, 500);
				return;
			}

			recorderTimer = setTimeout(() => {
				runInAction(() => {
					store.showKeyboardRecorder = false;
				});
			}, 2000);

			const itemId = store.keyboardRecorderSelectedItem;
			store.keyboardRecorderSelectedItem = null;
			if (!itemId) {
				return;
			}
			store.setShortcut(itemId, normalizedShortcut);
		},

		cleanUp() {
			clearTimeout(recorderTimer);
			listener.remove();
		},
	});

	const listener = solNative.addListener("hotkey", store.onHotKey);

	return store;
};
