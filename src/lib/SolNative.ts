import { NativeEventEmitter, NativeModules } from "react-native";
import type { Bookmark } from "./bookmarks";

/**
 * Sol as a login item, in macOS' words. `requiresApproval`: it doesn't open until the user allows it
 * in System Settings.
 */
export type LaunchAtLoginStatus =
	| "enabled"
	| "requiresApproval"
	| "notRegistered"
	| "notFound";

class SolNative extends NativeEventEmitter {
	openFile: (path: string) => void;
	hideWindow: () => void;
	// Fork: what a hide does with the field on screen: empty it at once, and keep what is typed next
	// although onHide comes later. Set by MainInput while there is one.
	fieldOnHide: (() => { empty: boolean; keepTyped: boolean }) | null = null;
	typedSinceHide: typeof global.__SolProxy.typedSinceHide;
	toggleDarkMode: () => void;
	executeAppleScript: (source: string) => void;
	setGlobalShortcut: (key: "command" | "option" | "control") => void;
	requestAccessibilityAccess: () => Promise<void>;
	// The status after it, and why macOS refused if it did
	setLaunchAtLogin: (
		v: boolean,
	) => Promise<{ status: LaunchAtLoginStatus; error: string | null }>;
	getLaunchAtLoginStatus: () => Promise<LaunchAtLoginStatus>;
	getAccessibilityStatus: () => Promise<boolean>;
	pasteToFrontmostApp: (content: string) => void;
	copyPassword: (password: string) => void; // Fork
	insertToFrontmostApp: (content: string) => void;

	turnOnHorizontalArrowsListeners: () => void;
	turnOffHorizontalArrowsListeners: () => void;
	setWindowHeight: typeof global.__SolProxy.setHeight;
	setShowWindowOn: (on: "screenWithFrontmost" | "screenWithCursor") => void;
	executeBashScript: (script: string) => Promise<void>;
	showToast: (
		text: string,
		variant: "success" | "error",
		timeout?: number,
	) => Promise<void>;
	ls: typeof global.__SolProxy.ls;
	exists: typeof global.__SolProxy.exists;
	readFile: typeof global.__SolProxy.readFile;
	writeFile: typeof global.__SolProxy.writeFile;
	userName: typeof global.__SolProxy.userName;
	hasFullDiskAccess: () => Promise<boolean>;
	// Null if the file can't be read
	getSafariBookmarks: () => Promise<Omit<Bookmark, "bookmarkFolder">[] | null>;
	// By path: differs once the file was written again; null without a file
	getFileStamps: (paths: string[]) => Promise<(string | null)[]>;
	// Fork: icons on disk, as data URIs by page address; not complete if the files couldn't be read
	getBookmarkIcons: (
		folder: string,
		pages: string[],
	) => Promise<{ icons: Record<string, string>; complete: boolean }>;
	quit: () => void;
	relaunch: () => void; // Fork: quits and opens the app again
	getLocationAuthorizationStatus: typeof global.__SolProxy.getLocationAuthorizationStatus;
	requestLocationAccess: typeof global.__SolProxy.requestLocationAccess;
	getWifiPassword: typeof global.__SolProxy.getWifiPassword;
	getWifiInfo: typeof global.__SolProxy.getWifiInfo;
	restart: () => void;
	showWindow: typeof global.__SolProxy.showWindow;
	showWifiQR: (ssid: string, password: string) => void;
	updateHotkeys: (v: Record<string, string>) => void;
	getApplications: typeof global.__SolProxy.getApplications;
	mkdir: typeof global.__SolProxy.mkdir;
	keepCopy: typeof global.__SolProxy.keepCopy;

	// Constants
	accentColor: string;
	OSVersion: number;
	// Fork: where Sol persists everything and the user's home; temp dirs in the E2E build.
	configRoot: string;
	homeDirectory: string;

	constructor(module: any) {
		super(module);

		if (global.__SolProxy == null) {
			const installed = module.install();

			if (!installed || global.__SolProxy == null) {
				throw new Error("Error installing JSI bindings!");
			}
		}

		this.openFile = module.openFile;
		this.toggleDarkMode = module.toggleDarkMode;
		this.executeBashScript = module.executeBashScript;
		this.executeAppleScript = module.executeAppleScript;
		this.setGlobalShortcut = module.setGlobalShortcut;
		this.requestAccessibilityAccess = module.requestAccessibilityAccess;
		this.setLaunchAtLogin = module.setLaunchAtLogin;
		this.getLaunchAtLoginStatus = module.getLaunchAtLoginStatus;
		this.getAccessibilityStatus = module.getAccessibilityStatus;
		this.pasteToFrontmostApp = module.pasteToFrontmostApp;
		this.copyPassword = module.copyPassword;
		// Fork: this hides Sol too, so the field is emptied as hideWindow does
		this.insertToFrontmostApp = (content) => {
			const field = this.fieldOnHide?.();
			module.insertToFrontmostApp(
				content,
				!!field?.empty,
				!!field?.keepTyped,
			);
		};
		this.turnOnHorizontalArrowsListeners =
			module.turnOnHorizontalArrowsListeners;
		this.turnOffHorizontalArrowsListeners =
			module.turnOffHorizontalArrowsListeners;
		this.setWindowHeight = module.setWindowHeight;

		this.setWindowHeight = global.__SolProxy.setHeight;
		this.hideWindow = () => {
			const field = this.fieldOnHide?.();
			global.__SolProxy.hideWindow(!!field?.empty, !!field?.keepTyped);
		};
		this.typedSinceHide = global.__SolProxy.typedSinceHide;
		this.setShowWindowOn = module.setShowWindowOn;

		this.showToast = (text: string, variant = "success", timeout = 4) =>
			module.showToast(text, variant, timeout);

		this.ls = global.__SolProxy.ls;
		this.exists = global.__SolProxy.exists;
		this.readFile = global.__SolProxy.readFile;
		this.writeFile = global.__SolProxy.writeFile;
		this.userName = global.__SolProxy.userName;
		this.mkdir = global.__SolProxy.mkdir;
		this.keepCopy = global.__SolProxy.keepCopy;

		const constants = module.getConstants();

		this.accentColor = constants.accentColor;
		this.OSVersion = constants.OSVersion;
		this.configRoot = constants.configRoot;
		this.homeDirectory = constants.homeDirectory;

		this.hasFullDiskAccess = module.hasFullDiskAccess;
		this.getSafariBookmarks = module.getSafariBookmarks;
		this.getFileStamps = module.getFileStamps;
		this.getBookmarkIcons = module.getBookmarkIcons;

		this.quit = module.quit;
		this.relaunch = module.relaunch;
		this.getLocationAuthorizationStatus =
			global.__SolProxy.getLocationAuthorizationStatus;
		this.requestLocationAccess = global.__SolProxy.requestLocationAccess;

		this.getWifiPassword = global.__SolProxy.getWifiPassword;
		this.getWifiInfo = global.__SolProxy.getWifiInfo;

		this.restart = module.restart;

		this.showWindow = global.__SolProxy.showWindow;

		this.showWifiQR = module.showWifiQR;
		this.updateHotkeys = module.updateHotkeys;
		this.getApplications = global.__SolProxy.getApplications;
	}
}

export const solNative = new SolNative(NativeModules.SolNative);
