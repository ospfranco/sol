import { Assets } from "assets";
import { FileIcon } from "components/FileIcon";
import { type Item, ItemType, Widget } from "lib/item";
import { solNative } from "lib/SolNative";
import { Clipboard, Linking } from "react-native";
import type { IRootStore } from "store";
import { systemPreferenceItems } from "./systemPreferences";

export function createBaseItems(store: IRootStore) {
	const items: Item[] = [
		{
			id: "toggle_appearance",
			iconImage: Assets.toggle,
			name: "Toggle system appearance",
			alias: "dark",
			type: ItemType.CONFIGURATION,
			callback: () => {
				solNative.toggleDarkMode();
			},
		},
		{
			id: "sleep",
			iconImage: Assets.SleepIcon,
			name: "Sleep",
			type: ItemType.CONFIGURATION,
			callback: async () => {
				try {
					await solNative.executeAppleScript(
						'tell application "Finder" to sleep',
					);
				} catch (e) {
					solNative.showToast(`Could not sleep: ${e}`, "error");
				}
			},
		},
		{
			id: "restart",
			iconImage: Assets.restart,
			name: "Restart",
			preventClose: true,
			type: ItemType.CONFIGURATION,
			callback: async () => {
				store.ui.confirm("Restart Computer", async () => {
					try {
						await solNative.executeAppleScript(
							'tell application "Finder" to restart',
						);
						solNative.showToast("Restarting", "success");
					} catch (e) {
						solNative.showToast(`Could not restart: ${e}`, "error");
					}
				});
			},
		},
		{
			id: "shut_down",
			iconImage: Assets.power,
			name: "Shut Down",
			type: ItemType.CONFIGURATION,
			preventClose: true,
			callback: async () => {
				try {
					store.ui.confirm("Shut Down", async () => {
						await solNative.executeAppleScript(
							'tell application "Finder" to shut down',
						);
						solNative.showToast("Shutting down", "success");
					});
				} catch (e) {
					solNative.showToast(`Could not power off: ${e}`, "error");
				}
			},
		},
		{
			id: "airdrop",
			iconImage: Assets.Airdrop,
			name: "AirDrop",
			type: ItemType.CONFIGURATION,
			callback: () => {
				solNative.executeAppleScript(`tell application "Finder"
          if exists window "AirDrop" then
                  tell application "System Events" to ¬
                          tell application process "Finder" to ¬
                                  perform action "AXRaise" of ¬
                                          (windows whose title is "AirDrop")
          else if (count Finder windows) > 0 then
                  make new Finder window
                  tell application "System Events" to ¬
                          click menu item "AirDrop" of menu 1 of menu bar item ¬
                                  "Go" of menu bar 1 of application process "Finder"
          else
                  tell application "System Events" to ¬
                          click menu item "AirDrop" of menu 1 of menu bar item ¬
                                  "Go" of menu bar 1 of application process "Finder"
          end if
          activate
        end tell`);
			},
		},
		{
			id: "lock",
			iconImage: Assets.LockIcon,
			name: "Lock",
			type: ItemType.CONFIGURATION,
			callback: async () => {
				try {
					await solNative.executeAppleScript(
						`tell application "System Events" to keystroke "q" using {control down, command down}`,
					);
				} catch (e) {
					solNative.showToast(`Could not lock: ${e}`, "error");
				}
			},
		},
		{
			id: "settings",
			iconImage: Assets.SettingsIcon,
			name: "Sol Settings",
			alias: "preferences",
			type: ItemType.CONFIGURATION,
			callback: () => {
				store.ui.showSettings();
			},
			preventClose: true,
		},
		{
			id: "create_shorcut",
			icon: "🔗",
			name: "Create Quick Link",
			type: ItemType.CONFIGURATION,
			callback: () => {
				store.ui.focusWidget(Widget.CREATE_ITEM);
			},
			preventClose: true,
		},
		{
			id: "emoji_picker",
			icon: "😎",
			name: "Emoji Picker",
			preventClose: true,
			type: ItemType.CONFIGURATION,
			callback: () => {
				store.ui.showEmojiPicker();
			},
		},
		{
			id: "downloads_folder",
			IconComponent: (...props: any[]) => (
				<FileIcon {...props} url="~/Downloads" className="w-6 h-6" />
			),
			name: "Downloads",
			type: ItemType.CONFIGURATION,
			callback: () => {
				Linking.openURL("~/Downloads");
			},
		},
		{
			id: "desktop_folder",
			IconComponent: (...props: any[]) => {
				return <FileIcon {...props} url="~/Desktop" className="w-6 h-6" />;
			},
			type: ItemType.CONFIGURATION,
			name: "Desktop",
			callback: () => {
				Linking.openURL("~/Desktop");
			},
		},
		{
			id: "applications_folder",
			IconComponent: (...props: any[]) => (
				<FileIcon {...props} url="/Applications" className="w-6 h-6" />
			),
			name: "Applications",
			alias: "application",
			type: ItemType.CONFIGURATION,
			callback: () => {
				Linking.openURL("/Applications");
			},
		},
		{
			id: "pictures_folder",
			IconComponent: (...props: any[]) => (
				<FileIcon {...props} url="~/Pictures" className="w-6 h-6" />
			),
			name: "Pictures",
			type: ItemType.CONFIGURATION,
			callback: () => {
				Linking.openURL("~/Pictures");
			},
		},
		{
			id: "documents_folder",
			IconComponent: (...props: any[]) => (
				<FileIcon {...props} url="~/Documents" className="w-6 h-6" />
			),
			name: "Documents",
			type: ItemType.CONFIGURATION,
			callback: () => {
				Linking.openURL("~/Documents");
			},
		},
		{
			id: "quit_sol",
			icon: "💀",
			name: "Quit/Exit Sol",
			alias: "exit",
			type: ItemType.CONFIGURATION,
			callback: async () => {
				solNative.quit();
			},
		},
		// Fork: the whole app, not just its JS
		{
			id: "relaunch_sol",
			icon: "🔄",
			name: "Restart Sol",
			alias: "relaunch",
			type: ItemType.CONFIGURATION,
			callback: async () => {
				solNative.relaunch();
			},
		},
		{
			id: "paste_as_json",
			icon: "📟",
			name: "Paste as JSON",
			type: ItemType.CONFIGURATION,
			callback: async () => {
				let latestString = await Clipboard.getString();
				if (latestString)
					try {
						latestString = JSON.parse(latestString);
						solNative.pasteToFrontmostApp(
							JSON.stringify(latestString, null, 2),
						);
						solNative.showToast("Pasted!", "success");
					} catch (e) {
						solNative.pasteToFrontmostApp(latestString);
						solNative.showToast("Not a valid JSON", "error");
					}
			},
		},
		...systemPreferenceItems,
		{
			id: "copy_wifi_password",
			icon: "🔑",
			name: "Copy Wi-Fi Password to Clipboard",
			type: ItemType.CONFIGURATION,
			alias: "wifi",
			callback: async () => {
				try {
					const res = await solNative.getWifiPassword();
					if (!res) {
						solNative.showToast(`No password found`, "error");
						return;
					}
					// Fork: concealed from clipboard managers
					solNative.copyPassword(res.password);
					solNative.showToast("Password copied to clipboard", "success");
				} catch (e) {
					solNative.showToast(`Could not retrieve password: ${e}`, "error");
				}
			},
		},
		{
			id: "reveal_wifi_password",
			icon: "📶",
			name: "Reveal Wi-Fi Password",
			type: ItemType.CONFIGURATION,
			alias: "wifi",
			callback: async () => {
				try {
					const res = await solNative.getWifiPassword();
					if (!res) {
						solNative.showToast(`No password found`, "error");
						return;
					}

					// Fork: concealed from clipboard managers
					solNative.copyPassword(res.password);
					solNative.showWifiQR(res.ssid, res.password);
				} catch (e) {
					solNative.showToast(`Could not retrieve password: ${e}`, "error");
				}
			},
		},
		{
			id: "empty_trash",
			icon: "🗑️",
			name: "Empty Trash",
			type: ItemType.CONFIGURATION,
			preventClose: true,
			alias: "trash",
			callback: async () => {
				store.ui.confirm("Clear Trash", async () => {
					try {
						await solNative.executeAppleScript(
							`tell application "Finder" to empty trash`,
						);
						solNative.showToast("Trash emptied", "success");
					} catch (e) {
						solNative.showToast(`Could not empty trash: ${e}`, "error");
					}
				});
			},
		},
		// {
		//   icon: '⌨️',
		//   name: 'Add VSCode bindings to Xcode',
		//   type: ItemType.CONFIGURATION,
		//   callback: async () => {
		//     await solNative.executeBashScript(
		//       `touch ~/Library/Developer/Xcode/UserData/KeyBindings/VSCodeKeyBindings.idekeybindings`,
		//     )

		//     solNative.showToast('✅ Added bindings. Select them from the Xcode preferences')
		//   },
		// }
	];

	if (__DEV__) {
		items.push({
			id: "restart_onboarding",
			icon: "🐣",
			name: "[DEV] Restart onboarding",
			type: ItemType.CONFIGURATION,
			callback: () => {
				store.ui.onboardingStep = "v1_start";
				store.ui.focusWidget(Widget.ONBOARDING);
				store.ui.setHasDismissedGettingStarted(false);
			},
			preventClose: true,
		});

		items.push({
			id: "sucess_toast",
			icon: "🍞",
			name: "Success toast",
			type: ItemType.CONFIGURATION,
			preventClose: true,
			callback: () => {
				solNative.showToast(
					"This is a Toast test with a long test to make sure everything fits! 🍞",
					"success",
				);
			},
		});
		items.push({
			id: "error_toast",
			icon: "🍞",
			name: "error toast",
			type: ItemType.CONFIGURATION,
			callback: () => {
				solNative.showToast(
					"This is a Toast test with a long test to make sure everything fits! 🍞",
					"error",
				);
			},
		});
	}

	return items;
}
