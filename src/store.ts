import { createContext, useContext } from "react";
import {
	createKeystrokeStore,
	type KeystrokeStore,
} from "stores/keystroke.store";
import { createUIStore, type UIStore } from "./stores/ui.store";
import { type BookmarksStore, createBookmarksStore } from "stores/bookmarks.store";
import { type EmojiStore, createEmojiStore } from "stores/emoji.store";
import { type ScriptsStore, createScriptsStore } from "stores/scripts.store";
import {
	createShortcutsStore,
	type ShortcutsStore,
} from "stores/shortcuts.store";

export interface IRootStore {
	ui: UIStore;
	keystroke: KeystrokeStore;
	emoji: EmojiStore;
	scripts: ScriptsStore;
	bookmarks: BookmarksStore;
	shortcuts: ShortcutsStore;
	cleanUp: () => void;
}

const createRootStore = (): IRootStore => {
	const store: any = {};

	store.ui = createUIStore(store);
	store.keystroke = createKeystrokeStore(store);
	store.scripts = createScriptsStore(store);
	store.emoji = createEmojiStore(store);
	store.bookmarks = createBookmarksStore(store);
	store.shortcuts = createShortcutsStore(store);
	(store as IRootStore).cleanUp = () => {
		store.ui.cleanUp();
		store.keystroke.cleanUp();
		store.scripts.cleanUp();
		store.shortcuts.cleanUp();
	};

	return store;
};

export const root = createRootStore();

// @ts-expect-error hot is RN
module.hot?.dispose(() => {
	root.cleanUp();
});

export const StoreContext = createContext<IRootStore>(root);
export const StoreProvider = StoreContext.Provider;
export const useStore = () => useContext(StoreContext);
