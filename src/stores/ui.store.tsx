import * as Sentry from "@sentry/react-native";
import { Assets } from "assets";
import { canReadIcon, keepIcons } from "lib/bookmarkIcons";
import { evaluateExpression } from "lib/calculator";
import { now } from "lib/clock";
import { getShortcodeQuery } from "lib/emojiSearch";
import type { EmojiSkinTone } from "lib/emojiSkinTones";
import { normalizeEmojiSkinTone } from "lib/emojiSkinTones";
import { withoutRemovedCommands } from "lib/removedCommands";
import { solNative } from "lib/SolNative";
import { getWebSearchLabel, type SearchEngine } from "lib/searchEngines";
import { lastSearches } from "lib/searchHistory";
import {
	addOpening,
	getUsage,
	prepareItems,
	rankItems,
	readOpeningTimestamps,
	rescaleCounts,
	type SearchEntry,
} from "lib/searchRanking";
import {
	defaultShortcuts,
	normalizeShortcut,
	normalizeShortcutMap,
} from "lib/shortcuts";
import { translate } from "lib/translator";
import { isWebAddress, toUrl } from "lib/webAddress";
import {
	autorun,
	type IReactionDisposer,
	makeAutoObservable,
	runInAction,
	toJS,
} from "mobx";
import {
	Appearance,
	type EmitterSubscription,
	type LayoutChangeEvent,
	Linking,
	type NativeEventSubscription,
} from "react-native";
import RNRestart from "react-native-restart-newarch";
import type { IRootStore } from "store";
import { PORTABLE_KEYS, UI_PERSISTED_KEYS } from "./config";
import { createBaseItems } from "./items";
import {
	readPersistedUIState,
	writePersistedUIState,
} from "./persisted-config";
import {
	createTextTemporaryResult,
	formatExpressionResult,
	type BookmarkNode,
	getInitials,
	normalizeCalculatorQuery,
	parseTimezoneConversion,
	parseUnitConversion,
	type TemporaryResult,
	toSingleLine,
	traverse,
} from "./ui.store.helpers";

let onShowListener: EmitterSubscription | undefined;
let onHideListener: EmitterSubscription | undefined;
let onHotkeyListener: EmitterSubscription | undefined;
let onAppsChangedListener: EmitterSubscription | undefined;
let appareanceListener: NativeEventSubscription | undefined;
let restartTimer: number | undefined;
// Closes the shortcut recorder a moment after a shortcut was recorded.
let recorderTimer = 0;
// How long the appearance must stay put before Sol restarts to pick it up.
const RESTART_AFTER_MS = 1000;
// The scheme this JS runtime started (and rendered) with.
const startedDark = Appearance.getColorScheme() === "dark";
let configDisposer: IReactionDisposer | undefined;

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
	EMOJI = "EMOJI", // Fork
}

// Fork: the home directory from native, not /Users/<name> (a fixture's in the E2E build).
const home = solNative.homeDirectory;

export type UIStore = ReturnType<typeof createUIStore>;

const itemsThatShouldShowWindow = ["emoji_picker"];

export const createUIStore = (root: IRootStore) => {
	// Guards against spurious writes during hydrate/reload
	let isHydrating = false;
	// The number of the last translation asked for: only its answer counts
	let lastTranslation = 0;

	const getPersistedUISnapshot = () => {
		const snapshot: Record<string, any> = {};
		for (const key of UI_PERSISTED_KEYS) {
			snapshot[key] = toJS((store as any)[key]);
		}
		return snapshot;
	};

	const persistToJson = () => {
		if (isHydrating) return;

		try {
			writePersistedUIState(getPersistedUISnapshot());
		} catch (e) {
			Sentry.captureException(e);
		}
	};

	const applyShortcutNormalization = (shortcuts?: Record<string, string>) => {
		if (!shortcuts) {
			return defaultShortcuts;
		}

		return normalizeShortcutMap(withoutRemovedCommands(shortcuts)); // Fork
	};

	const hydrate = async () => {
		isHydrating = true;
		try {
			const src: Record<string, any> = (await readPersistedUIState()) ?? {};

			const hasPortableData = PORTABLE_KEYS.some(
				(key) => src[key] !== undefined,
			);

			if (Object.keys(src).length > 0) {
				runInAction(() => {
					if (src.frequencies) {
						store.frequencies = rescaleCounts(src.frequencies); // Fork: without rounding
					}
					if (src.selectionTimestamps) {
						store.selectionTimestamps = src.selectionTimestamps;
					}
					// Fork: absent before spec 4; getUsage then goes by the two above.
					if (src.openingTimestamps) {
						store.openingTimestamps = readOpeningTimestamps(
							src.openingTimestamps,
						);
					}
					// Config-backed UI state
					store.onboardingStep = src.onboardingStep ?? "v1_start";
					store.history = lastSearches(src.history); // Fork: the last 500
					// Restore the last known apps so search works immediately on launch.
					// A fresh scan (store.getApps) replaces them once it completes.
					if (Array.isArray(src.apps) && store.apps.length === 0) {
						store.apps = src.apps.map((app: Item) => ({
							...app,
							isRunning: false,
						}));
					}

					// Config.json is authoritative for persisted UI state
					store.firstTranslationLanguage = src.firstTranslationLanguage ?? "en";
					store.secondTranslationLanguage =
						src.secondTranslationLanguage ?? "de";
					store.thirdTranslationLanguage = src.thirdTranslationLanguage ?? null;
					store.customItems = src.customItems ?? [];
					store.globalShortcut = src.globalShortcut ?? "option";
					store.showWindowOn = src.showWindowOn ?? "screenWithFrontmost";
					store.launchAtLogin = src.launchAtLogin ?? true;
					store.searchEngine = src.searchEngine ?? "google";
					store.emojiSkinTone = normalizeEmojiSkinTone(src.emojiSkinTone);
					store.customSearchUrl =
						src.customSearchUrl ?? "https://google.com/search?q=%s";
					store.shortcuts = applyShortcutNormalization(src.shortcuts);
					store.showInAppBrowserBookMarks =
						src.showInAppBrowserBookMarks ?? true;
					store.hasDismissedGettingStarted =
						src.hasDismissedGettingStarted ?? false;
					store.disabledItemIds = src.disabledItemIds ?? [];

					// If JSON had portable data, user completed onboarding
					if (hasPortableData) {
						store.onboardingStep = "v1_completed";
					}

					if (
						store.onboardingStep !== "v1_completed" &&
						store.onboardingStep !== "v1_skipped"
					) {
						store.focusedWidget = Widget.ONBOARDING;
					}
				});

				solNative.setLaunchAtLogin(src.launchAtLogin ?? true);
				solNative.setGlobalShortcut(src.globalShortcut);
				solNative.setShowWindowOn(src.showWindowOn ?? "screenWithFrontmost");
				solNative.updateHotkeys(toJS(store.shortcuts));

				store.username = solNative.userName();
				store.getApps();
				store.migrateCustomItems();
			} else {
				runInAction(() => {
					store.focusedWidget = Widget.ONBOARDING;
				});
			}
		} finally {
			isHydrating = false;
		}
	};

	const reloadJsonConfig = async () => {
		isHydrating = true;
		try {
			const jsonConfig = await readPersistedUIState();
			if (!jsonConfig) return;
			runInAction(() => {
				if (jsonConfig.frequencies !== undefined)
					store.frequencies = jsonConfig.frequencies;
				if (jsonConfig.selectionTimestamps !== undefined)
					store.selectionTimestamps = jsonConfig.selectionTimestamps;
				// Fork: the last 10 openings per item
				if (jsonConfig.openingTimestamps !== undefined)
					store.openingTimestamps = readOpeningTimestamps(
						jsonConfig.openingTimestamps,
					);
				if (jsonConfig.history !== undefined)
					store.history = lastSearches(jsonConfig.history); // Fork: the last 500
				if (jsonConfig.onboardingStep !== undefined)
					store.onboardingStep = jsonConfig.onboardingStep;
				if (jsonConfig.firstTranslationLanguage !== undefined)
					store.firstTranslationLanguage = jsonConfig.firstTranslationLanguage;
				if (jsonConfig.secondTranslationLanguage !== undefined)
					store.secondTranslationLanguage =
						jsonConfig.secondTranslationLanguage;
				if (jsonConfig.thirdTranslationLanguage !== undefined)
					store.thirdTranslationLanguage = jsonConfig.thirdTranslationLanguage;
				if (jsonConfig.globalShortcut !== undefined)
					store.globalShortcut = jsonConfig.globalShortcut;
				if (jsonConfig.showWindowOn !== undefined)
					store.showWindowOn = jsonConfig.showWindowOn;
				if (jsonConfig.launchAtLogin !== undefined)
					store.launchAtLogin = jsonConfig.launchAtLogin;
				if (jsonConfig.searchEngine !== undefined)
					store.searchEngine = jsonConfig.searchEngine;
				store.emojiSkinTone = normalizeEmojiSkinTone(jsonConfig.emojiSkinTone);
				if (jsonConfig.customSearchUrl !== undefined)
					store.customSearchUrl = jsonConfig.customSearchUrl;
				if (jsonConfig.shortcuts !== undefined)
					store.shortcuts = applyShortcutNormalization(jsonConfig.shortcuts);
				if (jsonConfig.showInAppBrowserBookMarks !== undefined)
					store.showInAppBrowserBookMarks =
						jsonConfig.showInAppBrowserBookMarks;
				if (jsonConfig.customItems !== undefined)
					store.customItems = jsonConfig.customItems;
				if (jsonConfig.disabledItemIds !== undefined)
					store.disabledItemIds = jsonConfig.disabledItemIds;
			});
			// Re-apply native side effects
			solNative.setLaunchAtLogin(store.launchAtLogin);
			solNative.setGlobalShortcut(store.globalShortcut);
			solNative.setShowWindowOn(store.showWindowOn);
			solNative.updateHotkeys(toJS(store.shortcuts));
		} finally {
			isHydrating = false;
		}
	};

	const baseItems = createBaseItems(root);

	const store = makeAutoObservable({
		//    ____  _                              _     _
		//   / __ \| |                            | |   | |
		//  | |  | | |__  ___  ___ _ ____   ____ _| |__ | | ___  ___
		//  | |  | | '_ \/ __|/ _ \ '__\ \ / / _` | '_ \| |/ _ \/ __|
		//  | |__| | |_) \__ \  __/ |   \ V / (_| | |_) | |  __/\__ \
		//   \____/|_.__/|___/\___|_|    \_/ \__,_|_.__/|_|\___||___/
		username: "",
		isAccessibilityTrusted: false,
		locationAuthorizationStatus: "notDetermined" as LocationAuthorizationStatus, // Fork
		settingsPage: "GENERAL" as "GENERAL" | "ACCESS", // Fork: what Settings opens on
		onboardingStep: "v1_start" as OnboardingStep,
		searchEngine: "google" as SearchEngine,
		emojiSkinTone: normalizeEmojiSkinTone(undefined),
		customSearchUrl: "https://google.com/search?q=%s" as string,
		globalShortcut: "option" as "command" | "option" | "control",
		showWindowOn: "screenWithFrontmost" as
			| "screenWithFrontmost"
			| "screenWithCursor",
		query: "",
		selectedIndex: 0,
		focusedWidget: Widget.SEARCH,
		customItems: [] as Item[],
		disabledItemIds: [] as string[],
		editingCustomItem: null as Item | null,
		apps: [] as Item[],
		isLoading: false,
		translationResults: [] as string[],
		translationFailed: false,
		frequencies: {} as Record<string, number>,
		selectionTimestamps: {} as Record<string, number>,
		openingTimestamps: {} as Record<string, number[]>, // Fork: the last 10 per item
		temporaryResult: null as TemporaryResult | null,
		firstTranslationLanguage: "en" as string,
		secondTranslationLanguage: "de" as string,
		thirdTranslationLanguage: null as null | string,
		launchAtLogin: true,
		hasFullDiskAccess: false,
		bookmarks: [] as Item[],
		targetHeight: 64,
		isDarkMode: Appearance.getColorScheme() === "dark",
		history: [] as string[],
		historyPointer: 0,
		recalledQuery: null as string | null, // Fork: what Up last put in the search
		shortcuts: defaultShortcuts as Record<string, string>,
		showInAppBrowserBookMarks: true,
		hasDismissedGettingStarted: false,
		isVisible: false,
		showKeyboardRecorder: false,
		keyboardRecorderSelectedItem: null as string | null,
		shortcutSearchMode: false,
		shortcutSearchFilter: null as string | null,
		confirmDialogShown: false,
		confirmCallback: null as (() => any) | null,
		confirmTitle: null as string | null,
		//    _____                            _           _
		//   / ____|                          | |         | |
		//  | |     ___  _ __ ___  _ __  _   _| |_ ___  __| |
		//  | |    / _ \| '_ ` _ \| '_ \| | | | __/ _ \/ _` |
		//  | |___| (_) | | | | | | |_) | |_| | ||  __/ (_| |
		//   \_____\___/|_| |_| |_| .__/ \__,_|\__\___|\__,_|
		//                        | |
		//                        |_|
		// Fork: everything the main list searches, prepared again only when an item changes.
		get searchEntries(): SearchEntry<Item>[] {
			return prepareItems([
				...store.apps,
				...baseItems,
				...store.customItems,
				...root.scripts.scripts,
				...(store.showInAppBrowserBookMarks ? store.bookmarks : []),
			]);
		},
		// Fork: the main search holds a `:shortcode`, so it lists only emoji
		get isEmojiMode(): boolean {
			return (
				store.focusedWidget === Widget.SEARCH &&
				getShortcodeQuery(store.query) != null
			);
		},
		get items(): Item[] {
			// Fork
			if (store.isEmojiMode) {
				return root.emoji.suggestions.map(
					({ baseEmoji, emoji, matchedShortcode, description }) => ({
						id: `emoji:${baseEmoji}`,
						type: ItemType.EMOJI,
						icon: emoji,
						name: `:${matchedShortcode}:`,
						subName: description,
					}),
				);
			}

			// Fork: matching and order in lib/searchRanking
			const results = rankItems(
				store.searchEntries,
				store.query,
				store,
				now(),
			);

			// If the query is empty, return all items
			if (!store.query) {
				return results;
			}

			const temporaryResultItems = store.temporaryResult
				? [{ id: "temporary", type: ItemType.TEMPORARY_RESULT, name: "" }]
				: [];

			const finalResults: Item[] = [
				...(isWebAddress(store.query)
					? [
							{
								id: "open_url",
								type: ItemType.CONFIGURATION,
								name: "Open URL",
								icon: "🌎",
								callback: () => {
									Linking.openURL(toUrl(store.query));
								},
							},
						]
					: []),
				...temporaryResultItems,
				...results,
			];

			return finalResults;
		},
		get searchItems(): Item[] {
			return store.items.filter((item) => !store.isItemDisabled(item.id));
		},
		// Fork: whether Sol lacks access it needs.
		get isMissingAccess(): boolean {
			return !store.isAccessibilityTrusted;
		},
		get translationLanguages(): string[] {
			return [
				store.firstTranslationLanguage,
				store.secondTranslationLanguage,
				store.thirdTranslationLanguage,
			].filter((language) => language != null);
		},
		/** Undefined while there is no translation to use: still loading, or failed. */
		get selectedTranslation(): string | undefined {
			return store.selectedIndex < store.translationResults.length
				? store.translationResults[store.selectedIndex]
				: undefined;
		},
		get currentItem(): Item | undefined {
			return store.searchItems[store.selectedIndex];
		},
		// Fork: the row shown when a query has no results. Not in `items` or `searchItems`: those
		// stay empty, which is what makes Enter search the web (keystroke.store).
		get webSearchItem(): Item {
			return {
				id: "web_search",
				type: ItemType.CONFIGURATION,
				name: getWebSearchLabel(
					store.searchEngine,
					store.query,
					store.customSearchUrl,
				),
				...(store.searchEngine === "google"
					? { iconImage: Assets.googleLogo }
					: { icon: "🔍" }),
			};
		},
		//                _   _
		//      /\       | | (_)
		//     /  \   ___| |_ _  ___  _ __  ___
		//    / /\ \ / __| __| |/ _ \| '_ \/ __|
		//   / ____ \ (__| |_| | (_) | | | \__ \
		//  /_/    \_\___|\__|_|\___/|_| |_|___/
		recordItemSelection: (item: Item) => {
			const time = now(); // Fork: lib/clock
			// Fork: the last openings too, for the ranking
			const { count, openings } = addOpening(getUsage(item, store), time);
			store.frequencies[item.id] = count;
			store.selectionTimestamps[item.id] = time;
			store.openingTimestamps[item.id] = openings;
		},
		showEmojiPicker: () => {
			store.query = "";
			if (store.focusedWidget === Widget.EMOJIS) {
				store.focusedWidget = Widget.SEARCH;
			} else {
				store.focusWidget(Widget.EMOJIS);
			}
		},
		showSettings: () => {
			store.setQuery("");
			store.focusWidget(Widget.SETTINGS);
		},
		// Fork: Settings on its Access page
		showAccess: () => {
			store.showSettings();
			store.settingsPage = "ACCESS";
		},
		setSelectedIndex: (idx: number) => {
			store.selectedIndex = idx;
		},
		createCustomItem: (item: Item) => {
			store.customItems.push(item);
		},
		updateCustomItem: (updatedItem: Item) => {
			const index = store.customItems.findIndex((i) => i.id === updatedItem.id);
			if (index !== -1) {
				store.customItems[index] = updatedItem;
			}
		},
		deleteCustomItem: (itemId: string) => {
			store.customItems = store.customItems.filter((i) => i.id !== itemId);
		},
		setEditingCustomItem: (item: Item | null) => {
			store.editingCustomItem = item;
		},
		disableItem: (itemId: string) => {
			if (!store.disabledItemIds.includes(itemId)) {
				store.disabledItemIds.push(itemId);
				// Remove shortcut if present
				if (store.shortcuts[itemId]) {
					delete store.shortcuts[itemId];
				}
			}
		},
		enableItem: (itemId: string) => {
			store.disabledItemIds = store.disabledItemIds.filter(
				(id) => id !== itemId,
			);
		},
		isItemDisabled: (itemId: string) => {
			return store.disabledItemIds.includes(itemId);
		},
		translateQuery: async () => {
			const translation = ++lastTranslation;
			store.isLoading = true;
			store.translationResults = [];
			store.translationFailed = false;
			store.focusedWidget = Widget.TRANSLATION;
			store.selectedIndex = 0;

			const results = await translate(
				store.query,
				store.translationLanguages,
			).catch(() => null);

			// Late: another one was asked for since, or Sol was hidden
			if (translation !== lastTranslation) return;
			runInAction(() => {
				store.translationResults = results ?? [];
				store.translationFailed = results == null;
				store.isLoading = false;
			});
		},
		openKeyboardSettings: () => {
			try {
				Linking.openURL(`/System/Library/PreferencePanes/Keyboard.prefPane`);
			} catch (e) {
				console.error(`Could not open keyboard preferences ${e}`);
			}
		},
		setFirstTranslationLanguage: (l: string) => {
			store.firstTranslationLanguage = l;
		},
		setSecondTranslationLanguage: (l: string) => {
			store.secondTranslationLanguage = l;
		},
		setThirdTranslationLanguage: (l: string | null) => {
			store.thirdTranslationLanguage = l;
		},
		setOnboardingStep: (step: OnboardingStep) => {
			store.onboardingStep = step;
		},
		setGlobalShortcut: (key: "command" | "option" | "control") => {
			solNative.setGlobalShortcut(key);
			store.globalShortcut = key;
		},
		setShowWindowOn: (on: "screenWithFrontmost" | "screenWithCursor") => {
			solNative.setShowWindowOn(on);
			store.showWindowOn = on;
		},
		focusWidget: (widget: Widget) => {
			store.selectedIndex = 0;
			store.focusedWidget = widget;
			store.settingsPage = "GENERAL"; // Fork
		},
		setFocus: (widget: Widget) => {
			store.focusedWidget = widget;
		},
		setQuery: (query: string) => {
			store.query = toSingleLine(query);
			store.selectedIndex = 0;
			store.temporaryResult = null;
			// Fork: once edited, a recalled query is the user's own text
			if (store.query !== store.recalledQuery) {
				store.recalledQuery = null;
			}

			if (store.query === "") {
				return;
			}

			if (store.focusedWidget === Widget.SEARCH && !store.isEmojiMode) {
				const timezoneResult = parseTimezoneConversion(store.query);
				if (timezoneResult != null) {
					store.temporaryResult = timezoneResult;
					return;
				}

				const unitResult = parseUnitConversion(store.query);
				if (unitResult != null) {
					store.temporaryResult = unitResult;
					return;
				}

				try {
					// Fork: instead of expr-eval
					const res = evaluateExpression(
						normalizeCalculatorQuery(store.query),
					);
					if (typeof res === "number" && !Number.isNaN(res)) {
						store.temporaryResult = createTextTemporaryResult(
							formatExpressionResult(res, store.query),
							store.query,
						);
					} else {
						store.temporaryResult = null;
					}
				} catch (_) {
					store.temporaryResult = null;
				}

				if (query === "ip") {
					const info = solNative.getWifiInfo();
					if (info.ip) {
						store.temporaryResult = createTextTemporaryResult(info.ip, "IP");
					}
				}
			}
		},
		updateApps: (
			apps: Array<{
				name: string;
				localizedName: string;
				url: string;
				isRunning: boolean;
			}>,
		) => {
			// First update the app list
			const appsRecord: Record<string, Item> = {};

			for (const { name, localizedName, url, isRunning } of apps) {
				if (name === "sol") {
					continue;
				}

				const alias = getInitials(name);
				// const plistPath = decodeURIComponent(
				//   url.replace('file://', '') + 'Contents/Info.plist',
				// )

				// if (solNative.exists(plistPath)) {
				//   try {
				//     let plistContent = solNative.readFile(plistPath)
				//     if (plistContent != null) {
				//       const properties = plist.parse(plistContent)
				//       alias = properties.CFBundleIdentifier ?? '' + getInitials(name)
				//     } else {
				//       alias = getInitials(name)
				//     }
				//   } catch (e) {
				//     // intentionally left blank
				//   }
				// }

				appsRecord[url] = {
					id: url,
					type: ItemType.APPLICATION as ItemType.APPLICATION,
					url: decodeURI(url.replace("file://", "")),
					name: name,
					localizedName: localizedName,
					isRunning,
					alias,
				};
			}

			runInAction(() => {
				store.apps = Object.values(appsRecord);
			});

			// As a courtesy, we also remove keyboard shortcuts for applications that are no longer found
			// const shorcutsKeys = Object.keys(root.ui.shortcuts)
			// const ids = store.items.map(i => i.id)
			// for (const shortcutKey of shorcutsKeys) {
			//   if (!ids.includes(shortcutKey)) {
			//     delete root.ui.shortcuts[shortcutKey]
			//   }
			// }
		},
		getApps: () => {
			solNative.getApplications().then((apps) => {
				store.updateApps(apps);
			});
		},
		onShow: ({ target }: { target?: string }) => {
			store.getApps();
			store.isVisible = true;
			setImmediate(store.readPermissions); // Fork: on every show, also with a target
			if (target != null) {
				switch (target) {
					case Widget.EMOJIS:
						store.showEmojiPicker();
						return;

					case Widget.SETTINGS:
						store.showSettings();
						return;
				}
				return;
			}

			// store.getApps()
		},
		// Fork: what macOS allows now, whether it was granted before or not.
		readPermissions: async () => {
			await Promise.all([
				store.getAccessibilityStatus(),
				store.getFullDiskAccessStatus(),
			]);
		},
		// Fork: only the Access page shows this, so it asks; not on every show.
		getLocationAccess: () => {
			store.locationAuthorizationStatus =
				solNative.getLocationAuthorizationStatus();
		},
		onHide: () => {
			store.isVisible = false;
			store.focusedWidget = Widget.SEARCH;
			store.editingCustomItem = null;
			if (store.temporaryResult == null) {
				store.setQuery("");
			}
			store.selectedIndex = 0;
			lastTranslation++; // one still on its way no longer counts
			store.isLoading = false;
			store.translationResults = [];
			store.historyPointer = 0;
			store.recalledQuery = null; // Fork: a kept calculation is left alone
		},
		// Fork: the panel was hidden. This can run after text typed in the search once Sol was
		// shown again: that text stays (docs/fork/e2e-step5.md, "The app's guard").
		onPanelHide: () => {
			const typed =
				store.focusedWidget === Widget.SEARCH && solNative.typedSinceHide()
					? store.query
					: "";
			store.onHide();
			if (typed) {
				store.setQuery(typed);
			}
		},
		cleanUp: () => {
			onShowListener?.remove();
			onHideListener?.remove();
			onHotkeyListener?.remove();
			onAppsChangedListener?.remove();
			appareanceListener?.remove();
			if (restartTimer !== undefined) clearTimeout(restartTimer);
			configDisposer?.();
		},
		getAccessibilityStatus: () => {
			return solNative.getAccessibilityStatus().then((v) => {
				runInAction(() => {
					store.isAccessibilityTrusted = v;
				});
			});
		},
		setLaunchAtLogin: (v: boolean) => {
			store.launchAtLogin = v;
			solNative.setLaunchAtLogin(v);
		},
		getFullDiskAccessStatus: async () => {
			const hadAccess = store.hasFullDiskAccess;
			const hasAccess = await solNative.hasFullDiskAccess();
			runInAction(() => {
				store.hasFullDiskAccess = hasAccess;
			});
			// Fork: asked on every show, but with access the bookmarks are read once, as before
			if (!hadAccess || !hasAccess) store.getBookmarks();
			else store.getBookmarkIcons(); // Fork: only those that couldn't be read before
		},
		getBookmarks: async () => {
			// Fetch all bookmarks and deduplicate by id
			const allBookmarks: Item[] = [];

			const safariBookmarks = await store.getSafariBookmarks();

			// Fork: under the home directory from native (see `home`).
			const sources = [
				{ id: "brave", favicon: Assets.Brave, path: `${home}/Library/Application Support/BraveSoftware/Brave-Browser/Default/Bookmarks` },
				{ id: "chrome", favicon: Assets.Chrome, path: `${home}/Library/Application Support/Google/Chrome/Default/Bookmarks` },
				{ id: "vivaldi", favicon: Assets.Vivaldi, path: `${home}/Library/Application Support/Vivaldi/Default/Bookmarks` },
				{ id: "edge", favicon: Assets.Edge, path: `${home}/Library/Application Support/Microsoft Edge/Default/Bookmarks` },
			];

			const chromiumResults = await Promise.all(
				sources.map((s) => store.getChromiumBookmarks(s)),
			);


			// Use a Set to keep track of unique ids
			const seenIds = new Set<string>();

			for (const bookmark of [
				...safariBookmarks,
				...chromiumResults.flat(),
			]) {
				if (!seenIds.has(bookmark.id)) {
					allBookmarks.push(bookmark);
					seenIds.add(bookmark.id);
				}
			}

			runInAction(() => {
				keepIcons(allBookmarks, store.bookmarks); // Fork
				store.bookmarks = allBookmarks;
			});
			store.getBookmarkIcons(); // Fork
		},
		// Fork: what each browser has on disk, once per bookmark. Rows show a generic icon meanwhile.
		getBookmarkIcons: async () => {
			const missing = store.bookmarks.filter((b) => canReadIcon(b, now()));
			for (const folder of new Set(missing.map((b) => b.iconFolder))) {
				if (!folder) continue;
				const bookmarks = missing.filter((b) => b.iconFolder === folder);
				const { icons, complete } = await solNative.getBookmarkIcons(
					folder,
					bookmarks.map((b) => b.url ?? ""),
				);
				runInAction(() => {
					for (const bookmark of bookmarks) {
						const icon = icons[bookmark.url ?? ""];
						if (icon || complete) bookmark.favicon = icon ?? null;
						else bookmark.iconFailedAt = now();
					}
				});
			}
		},
		getSafariBookmarks: async (): Promise<Item[]> => {
			if (!store.hasFullDiskAccess) {
				return [];
			}
			const safariBookmarksRaw = await solNative.getSafariBookmarks();

			return safariBookmarksRaw.map((bookmark: any, idx: number): Item => {
				return {
					id: `${bookmark.title}_safari_${idx}`,
					name: bookmark.title,
					type: ItemType.BOOKMARK,
					bookmarkFolder: null,
					faviconFallback: Assets.Safari,
					iconFolder: `${home}/Library/Safari`, // Fork
					url: bookmark.url,
					callback: () => {
						Linking.openURL(bookmark.url);
					},
				};
			});
		},
		getChromiumBookmarks: async (source: {
			id: string;
			favicon: any;
			path: string;
		}): Promise<Item[]> => {
			try {
				const path = source.path;
				const exists = solNative.exists(path);
				if (!exists) {
					return [];
				}

				const bookmarksString = solNative.readFile(path);
				if (!bookmarksString) {
					return [];
				}

				const OGbookmarks = JSON.parse(bookmarksString);

				const bookmarks: {
					title: string;
					url: string;
					bookmarkFolder: null | string;
				}[] = [];

				for (const root of Object.values<{ children?: BookmarkNode[] } | undefined>(
					OGbookmarks.roots ?? {},
				)) {
					if (root?.children) {
						traverse(bookmarks, root.children, null);
					}
				}

				return bookmarks.map((bookmark, idx): Item => ({
					id: `${bookmark.title}_${source.id}_${idx}`,
					name: bookmark.title,
					bookmarkFolder: bookmark.bookmarkFolder,
					type: ItemType.BOOKMARK,
					faviconFallback: source.favicon,
					iconFolder: path.replace(/\/Bookmarks$/, ""), // Fork: the profile
					url: bookmark.url,
					callback: () => {
						Linking.openURL(bookmark.url);
					},
				}));
			} catch (e) {
				console.error(`Could not read ${source.id} bookmarks: ${e}`);
				return [];
			}
		},

		setTargetHeight: (height: number) => {
			store.targetHeight = height;
		},

		onColorSchemeChange({
			colorScheme,
		}: {
			colorScheme: "light" | "dark" | null | undefined;
		}) {
			const isDarkMode = colorScheme === "dark";
			if (isDarkMode === store.isDarkMode) {
				return;
			}
			store.isDarkMode = isDarkMode;
			// React Native macOS doesn't fully recolour on an appearance change, so
			// Sol restarts its JS runtime to pick it up (#283). A restart is heavy,
			// and starting one while the previous restart is still settling can
			// crash inside React Native, so restart once the appearance has stayed
			// put for a moment, and only if it ends up different from what this
			// runtime started with.
			if (restartTimer !== undefined) clearTimeout(restartTimer);
			restartTimer = setTimeout(() => {
				if ((Appearance.getColorScheme() === "dark") !== startedDark) {
					RNRestart.restart();
				}
			}, RESTART_AFTER_MS);
		},

		addToHistory: (query: string) => {
			store.history = lastSearches([...store.history, query]); // Fork: the last 500
		},

		setHistoryPointer: (pointer: number) => {
			if (pointer > store.history.length - 1) {
				return;
			}
			store.historyPointer = pointer;
		},

		setSearchEngine: (engine: SearchEngine) => {
			store.searchEngine = engine;
		},

		setEmojiSkinTone: (value: EmojiSkinTone) => {
			store.emojiSkinTone = value;
		},

		setCustomSearchUrl: (url: string) => {
			store.customSearchUrl = url;
		},

		onHotKey: async ({ id }: { id: string }) => {
			const item = [
				...store.apps,
				...baseItems,
				...store.customItems,
				...root.scripts.scripts,
				...(store.showInAppBrowserBookMarks ? store.bookmarks : []),
			].find((i) => i.id === id);

			if (item == null) {
				return;
			}

			store.recordItemSelection(item); // Fork: counts as an opening

			// TODO logic repeated from keystroke.store.ts. At some point de-duplicate
			if (item.type === ItemType.CUSTOM) {
				if (!item.text) {
					return;
				}

				if (item.isApplescript) {
					solNative.executeAppleScript(item.text);
				} else {
					try {
						const canOpenURL = await Linking.canOpenURL(item.text);
						if (canOpenURL) {
							await Linking.openURL(item.text);
						} else {
							solNative.showToast(`Could not open URL: ${item.text}`, "error");
						}
					} catch (_e) {
						solNative.showToast(`Could not open URL: ${item.text}`, "error");
					}
				}
			}

			if (item.callback) {
				item.callback();
			} else if (item.url) {
				solNative.openFile(item.url);
			}

			if (itemsThatShouldShowWindow.includes(item.id)) {
				setTimeout(solNative.showWindow, 0);
			}
		},

		setShortcut(id: string, shortcut: string) {
			const normalizedShortcut = normalizeShortcut(shortcut);

			// Check for duplicate shortcut
			if (normalizedShortcut !== "") {
				const isDuplicate = Object.entries(store.shortcuts).some(
					([key, value]) => value === normalizedShortcut && key !== id,
				);
				if (isDuplicate) {
					solNative.showToast("Shortcut already exists", "error", 4);
					return;
				}
			}

			store.shortcuts[id] = normalizedShortcut;
			solNative.updateHotkeys(toJS(store.shortcuts));
		},

		restoreDefaultShorcuts() {
			store.shortcuts = defaultShortcuts;
			solNative.updateHotkeys(defaultShortcuts);
		},

		setWindowHeight(e: LayoutChangeEvent) {
			solNative.setWindowHeight(e.nativeEvent.layout.height);
		},

		setShowInAppBrowserBookmarks: (v: boolean) => {
			store.showInAppBrowserBookMarks = v;
		},

		// Old custom items are not migrated to the new format which has an id
		// This function is used to migrate the old custom items to the new format
		// by just adding a random id
		migrateCustomItems() {
			store.customItems = store.customItems.map((i) => {
				if (i.id) {
					return i;
				}

				return { ...i, id: Math.random().toString() };
			});
		},
		setHasDismissedGettingStarted: (v: boolean) => {
			store.hasDismissedGettingStarted = v;
		},
		applicationsChanged: () => {
			store.getApps();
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
		setShortcutSearchFilter: (shortcut: string | null) => {
			store.shortcutSearchFilter = shortcut;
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
		confirm: async (title: string, callback: () => unknown) => {
			store.confirmDialogShown = true;
			store.confirmCallback = callback;
			store.confirmTitle = title;
		},
		closeConfirm: () => {
			store.confirmDialogShown = false;
			store.confirmCallback = null;
			store.confirmTitle = null;
		},
		executeConfirmCallback: async () => {
			const callback = store.confirmCallback;
			store.closeConfirm();
			await callback?.();
		},
		reloadJsonConfig,
		hydrate, // Fork: the e2e reset re-reads config.json and state.json (src/testing/)
	});

	hydrate().then(() => {
		configDisposer = autorun(() => {
			getPersistedUISnapshot();
			persistToJson();
		});
		store.readPermissions(); // Fork
	});

	appareanceListener = Appearance.addChangeListener(store.onColorSchemeChange);
	onShowListener = solNative.addListener("onShow", store.onShow);
	onHideListener = solNative.addListener("onHide", store.onPanelHide);
	onHotkeyListener = solNative.addListener("hotkey", store.onHotKey);
	// onAppsChangedListener = solNative.addListener(
	// 	"applicationsChanged",
	// 	store.applicationsChanged,
	// );

	return store;
};
