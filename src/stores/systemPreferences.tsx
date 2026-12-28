import plist from "@expo/plist";
import { Assets, Icons } from "assets";
import { FileIcon } from "components/FileIcon";
import { type Item, ItemType } from "lib/item";
import { solNative } from "lib/SolNative";
import { Image, type ImageSourcePropType, Linking } from "react-native";

const ignoreList = [
	"ClassKitPreferencePane.prefPane",
	"ClassroomSettings.prefPane",
	"DesktopScreenEffectsPref.prefPane",
	"DigiHubDiscs.prefPane",
	"EnergySaver.prefPane",
	"EnergySaverPref.prefPane",
	"Expose.prefPane",
	"PrintAndFax.prefPane",
	"Spotlight.prefPane",
	"Sound.prefPane",
	"UniversalAccessPref.prefPane",
	"TouchID.prefPane",
	"Displays.prefPane",
	"Battery.prefPane",
	"Network.prefPane",
	"Passwords.prefPane",
];

const nameMappings: Record<string, string> = {
	"Accounts.prefPane": "Users & Groups",
	"AppleIDPrefPane.prefPane": "Apple ID",
	"DateAndTime.prefPane": "Date & Time",
	"DesktopScreenEffectsPref.prefPane": "Desktop & Screen Saver",
	"FamilySharingPrefPane.prefPane": "Family",
	"PrintAndScan.prefPane": "Printers & Scanners",
	"PrivacyAndSecurity.prefPane": "Privacy & Security",
	"SharingPref.prefPane": "Sharing",
	"TouchID.prefPane": "Touch ID",
	"UniversalAccessPref.prefPane": "Accessibility",
};

const iconMap: Record<string, ImageSourcePropType> = {
	"Bluetooth.prefPane": Icons.Bluetooth,
};

const SYSTEM_PREFERENCE_PANES = "/System/Library/PreferencePanes";
const GLOBAL_PREFERENCE_PANES = "/Library/PreferencePanes";
const USER_PREFERENCE_PANES = `${solNative.homeDirectory}/Library/PreferencePanes`; // Fork: home from native

function extractObjectFromPrefPanePath(path: string, fileName: string) {
	if (ignoreList.includes(fileName)) {
		return null;
	}

	const panePath = `${path}/${fileName}`;
	const plistPath = `${panePath}/Contents/Info.plist`;

	let displayName: unknown;

	try {
		const plistContent = solNative.exists(plistPath)
			? solNative.readFile(plistPath)
			: null;

		// @expo/plist only understands XML plists; skip binary ones (e.g. some
		// third-party prefPanes) instead of letting the parser throw on them.
		if (plistContent?.trimStart().startsWith("<")) {
			displayName = plist.parse(plistContent)?.CFBundleDisplayName;
		}
	} catch {
		// A single unreadable or malformed pane must not prevent Sol from starting.
	}

	if (typeof displayName === "string" && displayName.trim()) {
		return {
			name: displayName,
			preferenceId: panePath,
			icon: iconMap[fileName],
		};
	}

	// We don't have a usable plist name, so we'll just use the filename (with mapping)
	let name = nameMappings[fileName];

	if (!name) {
		const tokens = fileName.split("/");
		name = tokens[tokens.length - 1]
			.replace(".prefPane", "")
			.split(/(?=[A-Z])/)
			.join(" ");
	}

	return {
		name,
		preferenceId: panePath,
		icon: iconMap[fileName],
	};
}

const systemPanes = solNative.exists(SYSTEM_PREFERENCE_PANES)
	? solNative
			.ls(SYSTEM_PREFERENCE_PANES)
			.filter((a) => a)
			.map((pane) =>
				extractObjectFromPrefPanePath(SYSTEM_PREFERENCE_PANES, pane),
			)
	: [];

const globalPanes = solNative.exists(GLOBAL_PREFERENCE_PANES)
	? solNative
			.ls(GLOBAL_PREFERENCE_PANES)
			.filter((a) => a)
			.map((pane) =>
				extractObjectFromPrefPanePath(GLOBAL_PREFERENCE_PANES, pane),
			)
	: [];

const userPanes = solNative.exists(USER_PREFERENCE_PANES)
	? solNative
			.ls(USER_PREFERENCE_PANES)
			.filter((a) => a)
			.map((pane) => extractObjectFromPrefPanePath(USER_PREFERENCE_PANES, pane))
	: [];

const panes: { name: string; preferenceId: string }[] = [
	...systemPanes,
	...globalPanes,
	...userPanes,
].filter((a) => a) as any;

export function buildSystemPreferenceItem({
	preferenceId,
	name,
	icon,
}: {
	preferenceId: string;
	name?: string;
	icon?: ImageSourcePropType;
}): Item {
	const fallbackName = preferenceId.split(".").pop() ?? preferenceId;
	name = name || fallbackName;

	return {
		id: preferenceId,
		name: name,
		IconComponent: (props: any[]) => {
			if (icon != null) {
				return <Image source={icon} className="w-6 h-6" {...props} />;
			}

			return (
				<FileIcon
					className="w-6 h-6"
					url={
						solNative.OSVersion >= 13
							? "/System/Applications/System Settings.app"
							: "/System/Applications/System Preferences.app"
					}
					{...props}
				/>
			);
		},
		type: ItemType.PREFERENCE_PANE,
		callback: () => {
			if (solNative.OSVersion >= 13) {
				Linking.openURL(preferenceId);
			} else {
				solNative.executeAppleScript(`tell application "System Preferences"
        activate
        set current pane to pane "${preferenceId}"
       end tell
       `);
			}
		},
	};
}

const manualPanes: Item[] = [
	{
		id: "wallpaper_settings",
		name: "Wallpaper",
		IconComponent: (props: any[]) => {
			return <Image source={Assets.wallpaper} className="w-6 h-6" {...props} />;
		},
		type: ItemType.PREFERENCE_PANE,
		callback: () => {
			solNative.executeBashScript(
				"open x-apple.systempreferences:com.apple.Wallpaper-Settings.extension",
			);
		},
	},
	{
		id: "siri_settings",
		name: "Siri & Spotlight",
		IconComponent: (props: any[]) => {
			return <Image source={Assets.siri} className="w-6 h-6" {...props} />;
		},
		type: ItemType.PREFERENCE_PANE,
		callback: () => {
			Linking.openURL("/System/Library/PreferencePanes/Spotlight.prefPane");
		},
	},
	{
		id: "wifi_settings",
		name: "Wi-Fi",
		IconComponent: (props: any[]) => {
			return <Image source={Assets.wifi} className="w-6 h-6" {...props} />;
		},
		alias: "wifi",
		type: ItemType.PREFERENCE_PANE,
		callback: () => {
			solNative.executeBashScript(
				"open x-apple.systempreferences:com.apple.wifi-settings-extension",
			);
		},
	},
	{
		id: "sound_settings",
		name: "Sound",
		IconComponent: (props: any[]) => {
			return <Image source={Assets.sound} className="w-6 h-6" {...props} />;
		},
		type: ItemType.PREFERENCE_PANE,
		callback: () => {
			Linking.openURL("/System/Library/PreferencePanes/Sound.prefPane");
		},
	},
	{
		id: "accessibility_settings",
		name: "Accessibility",
		IconComponent: (props: any[]) => {
			return (
				<Image source={Assets.accessibility} className="w-6 h-6" {...props} />
			);
		},
		type: ItemType.PREFERENCE_PANE,
		callback: () => {
			Linking.openURL(
				"/System/Library/PreferencePanes/UniversalAccessPref.prefPane",
			);
		},
	},
	{
		id: "password_settings",
		name: "Touch ID & Password",
		IconComponent: (props: any[]) => {
			return <Image source={Assets.touch} className="w-6 h-6" {...props} />;
		},
		type: ItemType.PREFERENCE_PANE,
		callback: () => {
			Linking.openURL("/System/Library/PreferencePanes/TouchID.prefPane");
		},
	},
	{
		id: "display_settings",
		name: "Display",
		IconComponent: (props: any[]) => {
			return <Image source={Assets.display} className="w-6 h-6" {...props} />;
		},
		type: ItemType.PREFERENCE_PANE,
		callback: () => {
			Linking.openURL("/System/Library/PreferencePanes/Displays.prefPane");
		},
	},
	{
		id: "battery_settings",
		name: "Battery",
		IconComponent: (props: any[]) => {
			return <Image source={Assets.battery} className="w-6 h-6" {...props} />;
		},
		type: ItemType.PREFERENCE_PANE,
		callback: () => {
			solNative.executeBashScript(
				"open x-apple.systempreferences:com.apple.preference.battery",
			);
		},
	},
	{
		id: "network_settings",
		name: "Network",
		IconComponent: (props: any[]) => {
			return <Image source={Assets.network} className="w-6 h-6" {...props} />;
		},
		type: ItemType.PREFERENCE_PANE,
		callback: () => {
			Linking.openURL("/System/Library/PreferencePanes/Network.prefPane");
		},
	},
];

export const systemPreferenceItems = [
	...panes.map(buildSystemPreferenceItem),
	...manualPanes,
];
