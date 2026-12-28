/// <reference types="nativewind/types" />

declare module "*.png" {
	const value: import("react-native").ImageSourcePropType;
	export default value;
}

declare module "*.jpeg" {
	const value: import("react-native").ImageSourcePropType;
	export default value;
}

declare module "*.css" {
	const value: Record<string, string>;
	export default value;
}

type LocationAuthorizationStatus =
	| "notDetermined"
	| "restricted"
	| "denied"
	| "authorized";

declare const global: {
	__SolProxy: {
		setHeight: (height: number) => void;
		resetWindowSize: () => void;
		hideWindow: (emptyField: boolean, keepTyped: boolean) => void;
		typedSinceHide: () => boolean; // Fork
		getLocationAuthorizationStatus: () => LocationAuthorizationStatus;
		requestLocationAccess: () => Promise<void>;
		ls: (path: string) => string[];
		exists: (path: string) => boolean;
		/** `strict`: null for a file that isn't valid UTF-8, instead of replacing what is wrong. */
		readFile: (path: string, strict?: boolean) => string | null;
		writeFile: (path: string, contents: string) => boolean;
		userName: () => string;
		getWifiPassword: () => { password: string; ssid: string } | null;
		getWifiInfo: () => { ip: string | undefined };
		showWindow: () => void;
		log: (message: string) => void;
		getApplications: () => Promise<
			Array<{
				name: string;
				localizedName: string;
				url: string;
				isRunning: boolean;
			}>
		>;
		mkdir: (path: string) => boolean;
		/** Copies `<name>.json` to `<name>.backup-<time>.json` next to it (FS.swift). */
		keepCopy: (path: string, time: string) => string | null;
		createFolderWatcher: (
			path: string,
			callback: (
				path: string,
				changeType: "modified" | "created" | "deleted",
			) => void,
			// biome-ignore lint/complexity/noBannedTypes: reason
		) => Object;
	};
};

interface Notification {
	title: string | undefined;
	text: string | undefined;
	app: string | undefined;
	url: string | undefined;
	date: number;
	iden: string | undefined;
	subt: string | undefined;
}

interface IPeriod {
	id: number;
	start: number;
	end?: number;
}

interface FileDescription {
	id: string;
	filename: string;
	path: string;
	kind: string;
	location: string;
}

interface ITrackingProject {
	id: string;
	name: string;
	periods: IPeriod[];
}

type OnboardingStep =
	| "v1_start"
	| "v1_shortcut"
	| "v1_quick_actions"
	| "v1_skipped"
	| "v1_completed";
