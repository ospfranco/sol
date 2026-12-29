import clsx from "clsx";
import { Dropdown } from "components/Dropdown";
import { Input } from "components/Input";
import { MySwitch } from "components/MySwitch";
import {
	SettingsButton,
	SettingsCard,
	SettingsPage,
	SettingsRow,
} from "components/Settings";
import { emojiSkinToneOptions, normalizeEmojiSkinTone } from "lib/emojiSkinTones";
import { isValidCustomSearchEngineUrl } from "lib/searchEngines";
import { observer } from "mobx-react-lite";
import { useEffect } from "react";
import { View } from "react-native";
import { useStore } from "store";

const emojiSkinToneDropdownOptions = emojiSkinToneOptions.map(
	({ value, label, emoji }) => ({
		value,
		label: `${emoji} ${label}`,
	}),
);

export const General = observer(() => {
	const store = useStore();
	const { launchAtLogin, launchAtLoginStatus, opensAtLogin } = store.ui;

	// Hiding Sol closes Settings, so each show of this page mounts it anew.
	useEffect(() => {
		store.ui.getLaunchAtLoginStatus();
	}, [store]);

	let launchAtLoginNote: string | undefined;
	if (launchAtLogin && !opensAtLogin) {
		launchAtLoginNote =
			launchAtLoginStatus === "requiresApproval"
				? "Needs your approval in System Settings → General → Login Items"
				: "Not switched on: Sol tries that the next time it starts";
	}

	const hasValidSearchUrl = isValidCustomSearchEngineUrl(
		store.ui.customSearchUrl,
	);

	return (
		<SettingsPage title="General">
			<SettingsCard>
				<SettingsRow title="Open at login" note={launchAtLoginNote}>
					<MySwitch
						value={opensAtLogin}
						onValueChange={store.ui.setLaunchAtLogin}
						testID={opensAtLogin ? "launch-at-login-on" : "launch-at-login-off"}
					/>
				</SettingsRow>
				<SettingsRow title="Global shortcut">
					<Dropdown
						value={store.ui.globalShortcut}
						onValueChange={(v) => store.ui.setGlobalShortcut(v as any)}
						options={[
							{ label: "⌘ Space", value: "command" as const },
							{ label: "⌥ Space", value: "option" as const },
							{ label: "⌃ Space", value: "control" as const },
						]}
					/>
				</SettingsRow>
			</SettingsCard>

			<SettingsCard>
				<SettingsRow title="Search engine">
					<Dropdown
						value={store.ui.searchEngine}
						onValueChange={(v) => store.ui.setSearchEngine(v as any)}
						options={[
							{ label: "Google", value: "google" as const },
							{ label: "DuckDuckGo", value: "duckduckgo" as const },
							{ label: "Bing", value: "bing" as const },
							{ label: "Custom", value: "custom" as const },
						]}
					/>
				</SettingsRow>
				{store.ui.searchEngine === "custom" && (
					<SettingsRow title="Address" note="%s is the search term">
						<View
							className={clsx("w-[8px] h-[8px] rounded-full", {
								"bg-green-500": hasValidSearchUrl,
								"bg-red-500": !hasValidSearchUrl,
							})}
						/>
						<Input
							bordered
							className="w-[260px]"
							inputClassName="w-full"
							value={store.ui.customSearchUrl}
							onChangeText={(e) => store.ui.setCustomSearchUrl(e)}
							placeholder="https://google.com/search?q=%s"
						/>
					</SettingsRow>
				)}
				<SettingsRow title="Emoji skin tone">
					<Dropdown
						value={store.ui.emojiSkinTone}
						onValueChange={(value) => {
							store.ui.setEmojiSkinTone(normalizeEmojiSkinTone(value));
						}}
						options={emojiSkinToneDropdownOptions}
					/>
				</SettingsRow>
				<SettingsRow title="Show window on">
					<Dropdown
						value={store.ui.showWindowOn}
						onValueChange={(v) => store.ui.setShowWindowOn(v as any)}
						options={[
							{
								label: "Frontmost window",
								value: "screenWithFrontmost" as const,
							},
							{
								label: "Cursor screen",
								value: "screenWithCursor" as const,
							},
						]}
					/>
				</SettingsRow>
				<SettingsRow title="Browser bookmarks">
					<MySwitch
						value={store.ui.showInAppBrowserBookMarks}
						onValueChange={store.ui.setShowInAppBrowserBookmarks}
					/>
				</SettingsRow>
			</SettingsCard>

			<SettingsCard>
				<SettingsRow title="Reload config">
					<SettingsButton
						title="Reload"
						onPress={() => store.ui.reloadJsonConfig()}
					/>
				</SettingsRow>
			</SettingsCard>
		</SettingsPage>
	);
});
