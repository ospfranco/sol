import { Assets } from "assets";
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
import { registerHotkeys } from "./shortcuts.store";
import {
	createTextTemporaryResult,
	formatExpressionResult,
	getInitials,
	normalizeCalculatorQuery,
	parseTimezoneConversion,
	parseUnitConversion,
	type TemporaryResult,
	toSingleLine,
} from "./ui.store.helpers";

let onShowListener: EmitterSubscription | undefined;
let onHideListener: EmitterSubscription | undefined;
let appareanceListener: NativeEventSubscription | undefined;
let restartTimer: number | undefined;
// How long the appearance must stay put before Sol restarts to pick it up.
const RESTART_AFTER_MS = 1000;
// The scheme this JS runtime started (and rendered) with.
const startedDark = Appearance.getColorScheme() === "dark";
let saveDisposers: IReactionDisposer[] = [];

export type UIStore = ReturnType<typeof createUIStore>;

export const createUIStore = (root: IRootStore) => {
	// The number of the last translation asked for: only its answer counts
	let lastTranslation = 0;

	// Each saved value as JSON, made again only when that value changes.
	const savedJson = UI_KEYS.map(({ file, keys }) => ({
		file,
		values: keys.map((key) => ({
			key,
			json: computed(() =>
				JSON.stringify(
					// Which apps run changes all the time, and is asked anew at launch.
					key === "apps"
						? store.apps.map((app) => ({ ...app, isRunning: false }))
						: toJS(store[key]),
				),
			),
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
			loadSaved(current, when !== "changed", store.quickLinkForm?.original);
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
		registerHotkeys(store);

		// E.g. defaults of new settings. Last: the OS smoke takes a written state.json as the sign
		// that the hotkeys work (e2e/driver/os.ts).
		savedJson.forEach(persist);
		// Edits by hand can bring back ids from before.
		if (!isLaunch) root.bookmarks.moveSavedIds();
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
				`Could not switch ${wanted ? "on" : "off"} Open at login${error ? `: ${error}` : ""}`,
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
		targetHeight: 64,
		isDarkMode: Appearance.getColorScheme() === "dark",
		historyPointer: 0,
		recalledQuery: null as string | null, // Fork: what Up last put in the search
		isVisible: false,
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
		/** Everything the user can find and run, disabled items included. */
		get allItems(): Item[] {
			return [
				...store.apps,
				...baseItems,
				...store.customItems,
				...root.scripts.scripts,
				...(store.showInAppBrowserBookMarks ? root.bookmarks.bookmarks : []),
			];
		},
		// Fork: what the main list searches, prepared again only when an item changes.
		get searchEntries(): SearchEntry<Item>[] {
			return prepareItems(store.allItems);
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
			root.shortcuts.removeShortcut(itemId);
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
				root.shortcuts.removeShortcut(itemId);
			}
		},
		enableItem: (itemId: string) => {
			store.disabledItemIds = store.disabledItemIds.filter(
				(id) => id !== itemId,
			);
			registerHotkeys(store);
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
						store.temporaryResult = createTextTemporaryResult(info.ip);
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
			const found = new Map<string, Item>();

			for (const { name, localizedName, url, isRunning } of apps) {
				if (name === "sol") {
					continue;
				}

				found.set(url, {
					id: url,
					type: ItemType.APPLICATION as ItemType.APPLICATION,
					url: decodeURI(url.replace("file://", "")),
					name: name,
					localizedName: localizedName,
					isRunning,
					alias: getInitials(name),
				});
			}

			// Another list means preparing the search and writing state.json again: only if it differs.
			const known = new Map(store.apps.map((app) => [app.id, app]));
			const isSame =
				found.size === store.apps.length &&
				[...found.values()].every((app) => {
					const before = known.get(app.id);
					return (
						before?.name === app.name &&
						before.localizedName === app.localizedName &&
						before.url === app.url &&
						before.alias === app.alias &&
						before.type === app.type
					);
				});
			runInAction(() => {
				if (!isSame) store.apps = [...found.values()];
				else {
					for (const app of store.apps) {
						app.isRunning = found.get(app.id)?.isRunning;
					}
				}
			});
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
			}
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
			// Let go once Sol is hidden, they would stay pressed: their key-up goes elsewhere.
			root.keystroke.commandPressed = false;
			root.keystroke.controlPressed = false;
			store.closeConfirm(); // Enter must not answer a question nobody sees
			root.shortcuts.closeKeyboardRecorder(); // nor a shortcut be recorded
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
		// shown again: that text stays (docs/fork/testing.md, "Races and traps in the app").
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
			const hasAccess = await solNative.hasFullDiskAccess();
			runInAction(() => {
				store.hasFullDiskAccess = hasAccess;
			});
			root.bookmarks.getBookmarks();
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

		setWindowHeight(e: LayoutChangeEvent) {
			solNative.setWindowHeight(e.nativeEvent.layout.height);
		},

		setShowInAppBrowserBookmarks: (v: boolean) => {
			store.showInAppBrowserBookMarks = v;
		},

		setHasDismissedGettingStarted: (v: boolean) => {
			store.hasDismissedGettingStarted = v;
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
		loadIfChanged,
		reloadJsonConfig,
		hydrate, // Fork: the e2e reset re-reads config.json and state.json (src/testing/)
	});

	hydrate();
	saveDisposers = savedJson.map((file) => autorun(() => persist(file)));
	store.readPermissions(); // Fork

	appareanceListener = Appearance.addChangeListener(store.onColorSchemeChange);
	onShowListener = solNative.addListener("onShow", store.onShow);
	onHideListener = solNative.addListener("onHide", store.onPanelHide);

	return store;
};
