import { Assets } from "assets";
import { canReadIcon, keepIcons } from "lib/bookmarkIcons";
import { evaluateExpression } from "lib/calculator";
import { now } from "lib/clock";
import { getShortcodeQuery } from "lib/emojiSearch";
import type { EmojiSkinTone } from "lib/emojiSkinTones";
import { type Item, ItemType, newItemId, Widget } from "lib/item";
import {
	fillInQuickLink,
	QUICK_LINK_COLORS,
	type QuickLinkFields,
	type QuickLinkForm,
} from "lib/quickLink";
import { type LaunchAtLoginStatus, solNative } from "lib/SolNative";
import { getWebSearchLabel, type SearchEngine } from "lib/searchEngines";
import { lastSearches } from "lib/searchHistory";
import {
	addOpening,
	getUsage,
	prepareItems,
	rankItems,
	type SearchEntry,
} from "lib/searchRanking";
import { defaultShortcuts, normalizeShortcut } from "lib/shortcuts";
import { translate } from "lib/translator";
import { isWebAddress, toUrl } from "lib/webAddress";
import {
	autorun,
	comparer,
	computed,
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
import { createBaseItems } from "./items";
import {
	filesChanged,
	loadSaved,
	type SavedUI,
	save,
	savedDefaults,
	UI_KEYS,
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
let saveDisposers: IReactionDisposer[] = [];

// Fork: the home directory from native, not /Users/<name> (a fixture's in the E2E build).
const home = solNative.homeDirectory;

export type UIStore = ReturnType<typeof createUIStore>;

const itemsThatShouldShowWindow = ["emoji_picker"];

export const createUIStore = (root: IRootStore) => {
	// The number of the last translation asked for: only its answer counts
	let lastTranslation = 0;

	// Each saved value as JSON, made again only when that value changes.
	const savedJson = UI_KEYS.map(({ file, keys }) => ({
		file,
		values: keys.map((key) => ({
			key,
			json: computed(() => JSON.stringify(toJS(store[key]))),
		})),
	}));

	/** Writes what changed in one of the files. */
	const persist = ({ file, values }: (typeof savedJson)[number]) => {
		try {
			save(
				file,
				Object.fromEntries(values.map(({ key, json }) => [key, json.get()])),
			);
		} catch (e) {
			console.error("Could not save the settings", e);
		}
	};

	/**
	 * Takes over what the files hold: at launch (with defaults for the rest), when the user asks, or
	 * because they have changed when Sol opens or an item's global shortcut is pressed.
	 */
	const load = (when: "launch" | "asked" | "changed") => {
		const isLaunch = when === "launch";
		const current = isLaunch
			? undefined
			: (Object.fromEntries(
					UI_KEYS.flatMap(({ keys }) =>
						keys.map((key) => [key, toJS(store[key])]),
					),
				) as SavedUI);
		const { values, hasSettings, isConfigReadable, isFirstLaunch } =
			loadSaved(current, when !== "changed");
		if (!isLaunch) {
			values.onboardingStep = store.onboardingStep; // it may be on screen
		} else if (hasSettings) {
			values.onboardingStep = "v1_completed"; // who has settings is past it
		}
		// The saved ones are only for until the first scan completes (store.getApps).
		if (store.apps.length > 0) values.apps = store.apps;

		runInAction(() => {
			Object.assign(store, values);
			if (
				isLaunch &&
				store.onboardingStep !== "v1_completed" &&
				store.onboardingStep !== "v1_skipped"
			) {
				store.focusedWidget = Widget.ONBOARDING;
			}
		});
		if (!isLaunch) root.emoji.hydrate();

		// Not for a default that isn't the user's choice (yet).
		if (isLaunch) {
			if (isConfigReadable && !isFirstLaunch) applyLaunchAtLogin("launch");
		} else if (store.launchAtLogin !== current?.launchAtLogin) {
			applyLaunchAtLogin("edit");
		}
		solNative.setGlobalShortcut(store.globalShortcut);
		solNative.setShowWindowOn(store.showWindowOn);
		registerHotkeys();

		// E.g. defaults of new settings. Last: the OS smoke takes a written state.json as the sign
		// that the hotkeys work (e2e/driver/os.ts).
		savedJson.forEach(persist);
	};

	/**
	 * Has macOS do what `launchAtLogin` says. The switch always asks. A launch or an edit of
	 * config.json asks only if the status calls for it: a missing login item comes back, but one the
	 * user switched off in System Settings (`requiresApproval`) stays off. Whoever just chose it hears
	 * when macOS doesn't do it; after a launch only Settings shows that.
	 */
	const applyLaunchAtLogin = async (why: "launch" | "edit" | "switch") => {
		const wanted = store.launchAtLogin;
		let error: string | null = null;
		let status: LaunchAtLoginStatus | null = null;
		if (why !== "switch") {
			status = await solNative.getLaunchAtLoginStatus();
			if (wanted !== store.launchAtLogin) return; // chosen anew meanwhile
		}
		const isRegistered = () =>
			status === "enabled" || status === "requiresApproval";
		if (status == null || isRegistered() !== wanted) {
			({ status, error } = await solNative.setLaunchAtLogin(wanted));
		}
		store.setLaunchAtLoginStatus(status);
		if (why === "launch") return;

		if (wanted && status === "requiresApproval") {
			solNative.showToast(
				"To open Sol at login, allow it in System Settings → General → Login Items",
				"error",
				10,
			);
		} else if (wanted ? status !== "enabled" : isRegistered() || error) {
			solNative.showToast(
				`Could not switch ${wanted ? "on" : "off"} Open at Login${error ? `: ${error}` : ""}`,
				"error",
				10,
			);
		}
	};

	/**
	 * The link that is open in the form, if it is still exactly as it was then. After an edit of
	 * config.json by hand it may be changed or gone, and its id may be another link's: saving then
	 * adds a link, so it never replaces one.
	 */
	const editedLink = () => {
		const original = store.quickLinkForm?.original;
		return store.customItems.find(
			(link) => link.id === original?.id && comparer.structural(link, original),
		);
	};

	/** The items' global shortcuts, without those of disabled items. */
	const registerHotkeys = () =>
		solNative.updateHotkeys(
			Object.fromEntries(
				Object.entries(toJS(store.shortcuts)).filter(
					([id]) => !store.isItemDisabled(id),
				),
			),
		);

	/** Loads edits by hand, before anything here changes. */
	const loadIfChanged = () => {
		if (filesChanged()) load("changed");
	};

	const hydrate = () => {
		load("launch");
		store.username = solNative.userName();
		store.getApps();
	};

	const reloadJsonConfig = () => load("asked");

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
		// Saved, with their defaults in persisted-config. Not `...savedDefaults`: Babel turns a spread
		// into Object.assign, which would run the getters below before the store exists.
		firstTranslationLanguage: savedDefaults.firstTranslationLanguage,
		secondTranslationLanguage: savedDefaults.secondTranslationLanguage,
		thirdTranslationLanguage: savedDefaults.thirdTranslationLanguage,
		globalShortcut: savedDefaults.globalShortcut,
		showWindowOn: savedDefaults.showWindowOn,
		launchAtLogin: savedDefaults.launchAtLogin,
		searchEngine: savedDefaults.searchEngine,
		emojiSkinTone: savedDefaults.emojiSkinTone,
		customSearchUrl: savedDefaults.customSearchUrl,
		shortcuts: savedDefaults.shortcuts,
		showInAppBrowserBookMarks: savedDefaults.showInAppBrowserBookMarks,
		hasDismissedGettingStarted: savedDefaults.hasDismissedGettingStarted,
		customItems: savedDefaults.customItems,
		disabledItemIds: savedDefaults.disabledItemIds,
		frequencies: savedDefaults.frequencies,
		selectionTimestamps: savedDefaults.selectionTimestamps,
		openingTimestamps: savedDefaults.openingTimestamps,
		history: savedDefaults.history,
		onboardingStep: savedDefaults.onboardingStep,
		apps: savedDefaults.apps,
		query: "",
		selectedIndex: 0,
		focusedWidget: Widget.SEARCH,
		// The quick-link form and what is typed in it, until it is saved or closed: also while Sol is
		// hidden, so an address can be copied elsewhere. Never saved to a file.
		quickLinkForm: null as QuickLinkForm | null,
		isLoading: false,
		translationResults: [] as string[],
		translationFailed: false,
		temporaryResult: null as TemporaryResult | null,
		hasFullDiskAccess: false,
		// What macOS last said; null: not asked yet
		launchAtLoginStatus: null as LaunchAtLoginStatus | null,
		bookmarks: [] as Item[],
		targetHeight: 64,
		isDarkMode: Appearance.getColorScheme() === "dark",
		historyPointer: 0,
		recalledQuery: null as string | null, // Fork: what Up last put in the search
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
		/** Whether macOS opens Sol at login: not always what the user chose (`launchAtLogin`). */
		get opensAtLogin(): boolean {
			return store.launchAtLoginStatus == null
				? store.launchAtLogin
				: store.launchAtLoginStatus === "enabled";
		},
		get translationLanguages(): string[] {
			return [
				store.firstTranslationLanguage,
				store.secondTranslationLanguage,
				store.thirdTranslationLanguage,
			].filter((language) => !!language) as string[];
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
		/** Undefined on an empty query too: no list shows then, so no row is selected. */
		get selectedQuickLink(): Item | undefined {
			const item =
				store.focusedWidget === Widget.SEARCH && store.query
					? store.currentItem
					: undefined;
			return item?.type === ItemType.CUSTOM ? item : undefined;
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
			if (editedLink()?.id === itemId) store.quickLinkForm = null;
			store.customItems = store.customItems.filter((i) => i.id !== itemId);
			store.removeShortcut(itemId);
		},
		/** Opens the form for a new quick link or, given one, to edit it. */
		openQuickLinkForm: (item?: Item) => {
			const form = store.quickLinkForm;
			// One that is still open for the same link goes on
			const isOpen = item
				? editedLink()?.id === item.id
				: form != null && !form.original;
			if (!isOpen) {
				store.quickLinkForm = {
					original: item ? { ...item } : null,
					name: item?.name ?? "",
					text: item?.text ?? "",
					icon: item?.icon || "Apple",
					color: item?.color || QUICK_LINK_COLORS[store.isDarkMode ? 1 : 0],
				};
			}
			store.focusWidget(Widget.CREATE_ITEM);
		},
		fillQuickLinkForm: (fields: Partial<QuickLinkFields>) => {
			if (store.quickLinkForm) Object.assign(store.quickLinkForm, fields);
		},
		closeQuickLinkForm: () => {
			store.quickLinkForm = null;
			store.setQuery("");
			store.focusWidget(Widget.SEARCH);
		},
		saveQuickLink: () => {
			if (!store.quickLinkForm) return;
			const { original, ...fields } = store.quickLinkForm;
			const edited = editedLink();
			const keepsId =
				original &&
				(edited || store.customItems.every(({ id }) => id !== original.id));
			const link = fillInQuickLink(
				{
					type: ItemType.CUSTOM,
					...original,
					id: keepsId ? original.id : newItemId(),
				},
				fields,
			);
			if (!link) {
				solNative.showToast("A quick link needs a name and a link", "error");
				return;
			}

			if (edited) store.updateCustomItem(link);
			else store.createCustomItem(link);
			store.closeQuickLinkForm();
		},
		disableItem: (itemId: string) => {
			if (!store.disabledItemIds.includes(itemId)) {
				store.disabledItemIds.push(itemId);
				store.removeShortcut(itemId);
			}
		},
		enableItem: (itemId: string) => {
			store.disabledItemIds = store.disabledItemIds.filter(
				(id) => id !== itemId,
			);
			registerHotkeys();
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
			loadIfChanged();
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
			store.closeConfirm(); // Enter must not answer a question nobody sees
			store.focusedWidget = store.quickLinkForm
				? Widget.CREATE_ITEM
				: Widget.SEARCH;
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
			for (const dispose of saveDisposers) dispose();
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
			applyLaunchAtLogin("switch");
		},
		// Only Settings shows this, so it asks: the user may have changed it in System Settings.
		getLaunchAtLoginStatus: async () => {
			store.setLaunchAtLoginStatus(await solNative.getLaunchAtLoginStatus());
		},
		setLaunchAtLoginStatus: (status: LaunchAtLoginStatus) => {
			store.launchAtLoginStatus = status;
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
			loadIfChanged();
			const item = [
				...store.apps,
				...baseItems,
				...store.customItems,
				...root.scripts.scripts,
				...(store.showInAppBrowserBookMarks ? store.bookmarks : []),
			].find((i) => i.id === id);

			if (item == null || store.isItemDisabled(id)) {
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

			// Also for an item that asks to be confirmed first.
			if (
				itemsThatShouldShowWindow.includes(item.id) ||
				store.confirmDialogShown
			) {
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
			registerHotkeys();
		},

		removeShortcut(id: string) {
			if (store.shortcuts[id] === undefined) return;
			delete store.shortcuts[id];
			registerHotkeys();
		},

		restoreDefaultShorcuts() {
			store.shortcuts = defaultShortcuts;
			registerHotkeys();
		},

		setWindowHeight(e: LayoutChangeEvent) {
			solNative.setWindowHeight(e.nativeEvent.layout.height);
		},

		setShowInAppBrowserBookmarks: (v: boolean) => {
			store.showInAppBrowserBookMarks = v;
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

	hydrate();
	saveDisposers = savedJson.map((file) => autorun(() => persist(file)));
	store.readPermissions(); // Fork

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
