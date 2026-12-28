// What the search lists and which screen is open. No imports from the stores, so these can share it.

import type { FC } from "react";

export enum Widget {
	ONBOARDING = "ONBOARDING",
	SEARCH = "SEARCH",
	TRANSLATION = "TRANSLATION",
	SETTINGS = "SETTINGS",
	CREATE_ITEM = "CREATE_ITEM",
	GOOGLE_MAP = "GOOGLE_MAP",
	EMOJIS = "EMOJIS",
}

export enum ItemType {
	APPLICATION = "APPLICATION",
	CONFIGURATION = "CONFIGURATION",
	CUSTOM = "CUSTOM",
	USER_SCRIPT = "USER_SCRIPT",
	TEMPORARY_RESULT = "TEMPORARY_RESULT",
	BOOKMARK = "BOOKMARK",
	PREFERENCE_PANE = "PREFERENCE_PANE",
	EMOJI = "EMOJI",
}

export type Item = {
	id: string;
	icon?: string;
	iconImage?: any;
	faviconFallback?: any;
	favicon?: string | null; // a data URI; null: the browser has none, undefined: not read yet
	iconFolder?: string; // where the browser of a bookmark keeps its icons
	iconFailedAt?: number; // when these could not be read
	IconComponent?: FC<any>;
	color?: string;
	url?: string;
	preventClose?: boolean;
	type: ItemType;
	name: string;
	localizedName?: string;
	alias?: string;
	subName?: string;
	callback?: () => void;
	metaCallback?: () => void;
	isApplescript?: boolean;
	text?: string;
	isFavorite?: boolean; // injected in UI array
	isRunning?: boolean; // only apps have this
	bookmarkFolder?: null | string; // only bookmarks have this
};

/** The id of a new quick link. Not a random uuid: Hermes has no crypto to make one with. */
export const newItemId = () =>
	`${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
