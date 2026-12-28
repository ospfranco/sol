import { Dropdown } from "components/Dropdown";
import { Input } from "components/Input";
import { MySwitch } from "components/MySwitch";
import { emojiSkinToneOptions, normalizeEmojiSkinTone } from "lib/emojiSkinTones";
import { isValidCustomSearchEngineUrl } from "lib/searchEngines";
import { observer } from "mobx-react-lite";
import { useEffect } from "react";
import { ScrollView, Text, TouchableOpacity, View } from "react-native";
import { useStore } from "store";

const emojiSkinToneDropdownOptions = emojiSkinToneOptions.map(
	({ value, label, emoji }) => ({
		value,
		label: `${emoji} ${label}`,
	}),
);

export const General = observer(() => {
	const store = useStore();
	const {
		launchAtLogin,
		appliedLaunchAtLogin,
		launchAtLoginStatus,
		opensAtLogin,
	} = store.ui;

	// Hiding Sol closes Settings, so each show of this page mounts it anew.
	useEffect(() => {
		store.ui.getLaunchAtLoginStatus();
	}, [store]);

	let launchAtLoginNote = "Launch Sol when your computer starts";
	if (launchAtLogin && !opensAtLogin) {
		if (launchAtLoginStatus === "requiresApproval") {
			launchAtLoginNote =
				"Needs your approval in System Settings → General → Login Items";
		} else if (appliedLaunchAtLogin == null) {
			launchAtLoginNote =
				"Not switched on yet: Sol does that the next time it starts";
		}
	}

	return (
		<ScrollView
			showsVerticalScrollIndicator={false}
			automaticallyAdjustContentInsets
			className="flex-1"
			contentContainerClassName="p-5 gap-2"
		>
			<View className="flex-row items-center p-3 subBg rounded-lg border border-lightBorder dark:border-darkBorder">
				<View className="flex-1">
					<Text className="text-sm text">Open at Login</Text>
					<Text className="text-xxs text-neutral-500 dark:text-neutral-400">
						{launchAtLoginNote}
					</Text>
				</View>
				<MySwitch
					value={opensAtLogin}
					onValueChange={store.ui.setLaunchAtLogin}
					testID={opensAtLogin ? "launch-at-login-on" : "launch-at-login-off"}
				/>
			</View>
			<View className="z-20 p-3 subBg gap-3 rounded-lg border border-lightBorder dark:border-darkBorder">
				<View className="flex-row items-center z-30">
					<Text className="flex-1 text-sm">Global Shortcut</Text>
					<Dropdown
						className="w-64"
						value={store.ui.globalShortcut}
						onValueChange={(v) => {
							store.ui.setGlobalShortcut(v as any);
						}}
						options={[
							{ label: "⌘ + ␣", value: "command" as const },
							{ label: "⌥ + ␣", value: "option" as const },
							{ label: "⌃ + ␣", value: "control" as const },
						]}
					/>
				</View>
				<View className="border-t border-lightBorder dark:border-darkBorder" />
				<View className="flex-row items-center z-20">
					<Text className="flex-1">Search Engine</Text>
					<Dropdown
						className="w-64"
						value={store.ui.searchEngine}
						onValueChange={(v) => {
							store.ui.setSearchEngine(v as any);
						}}
						options={[
							{ label: "Google", value: "google" as const },
							{ label: "DuckDuckGo", value: "duckduckgo" as const },
							{ label: "Bing", value: "bing" as const },
							{ label: "Custom", value: "custom" as const },
						]}
					/>
				</View>
				{store.ui.searchEngine === "custom" && (
					<View className="items-end z-10">
						<View className="w-80 flex-row items-center gap-1">
							{store.ui.searchEngine === "custom" &&
								(isValidCustomSearchEngineUrl(store.ui.customSearchUrl) ? (
									<View className="w-2 h-2 rounded-full bg-green-500" />
								) : (
									<View className="w-2 h-2 rounded-full bg-red-500" />
								))}
							<Input
								bordered
								className="w-full text-xs rounded border border-lightBorder dark:border-darkBorder px-1"
								inputClassName="w-full"
								readOnly={store.ui.searchEngine !== "custom"}
								value={store.ui.customSearchUrl}
								onChangeText={(e) => store.ui.setCustomSearchUrl(e)}
								placeholder="https://google.com/search?q=%s"
							/>
						</View>
						<Text className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 ml-1">
							Use %s in place of the search term
						</Text>
					</View>
				)}
				<View className="border-t border-lightBorder dark:border-darkBorder" />
				<View className="flex-row items-center z-10">
					<View className="flex-1">
						<Text>Emoji Skin Tone</Text>
						<Text className="text-xxs text-neutral-500 dark:text-neutral-400">
							Applies wherever supported.
						</Text>
					</View>
					<Dropdown
						className="w-64"
						value={store.ui.emojiSkinTone}
						onValueChange={(value) => {
							store.ui.setEmojiSkinTone(normalizeEmojiSkinTone(value));
						}}
						options={emojiSkinToneDropdownOptions}
					/>
				</View>
			</View>

			{/* Fork: z-10, so the open dropdown lies over the box below */}
			<View className="z-10 p-3 subBg gap-3 rounded-lg border border-lightBorder dark:border-darkBorder">
				<View className="flex-row items-center z-20">
					<Text className="flex-1">Show Window on Screen with</Text>
					<Dropdown
						className="w-64"
						value={store.ui.showWindowOn}
						onValueChange={(v) => {
							store.ui.setShowWindowOn(v as any);
						}}
						options={[
							{
								label: "Frontmost Window",
								value: "screenWithFrontmost" as const,
							},
							{ label: "Cursor Screen", value: "screenWithCursor" as const },
						]}
					/>
				</View>
				<View className="border-t border-lightBorder dark:border-darkBorder z-0" />
				<View className="flex-row items-center">
					<Text className="flex-1">Show Browser Bookmarks</Text>
					<MySwitch
						value={store.ui.showInAppBrowserBookMarks}
						onValueChange={store.ui.setShowInAppBrowserBookmarks}
					/>
				</View>
			</View>
			<View className="flex-row items-center p-3 subBg rounded-lg border border-lightBorder dark:border-darkBorder">
				<View className="flex-1">
					<Text className="text-sm text">Reload Config</Text>
					<Text className="text-xxs text-neutral-500 dark:text-neutral-400">
						Re-read ~/.config/sol/config.json
					</Text>
				</View>
				<TouchableOpacity onPress={() => store.ui.reloadJsonConfig()}>
					<Text className="text-blue-500">Reload</Text>
				</TouchableOpacity>
			</View>
		</ScrollView>
	);
});
