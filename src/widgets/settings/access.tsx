// Fork: everything Sol needs access to, what for, and how to give it.

import {
	SettingsButton,
	SettingsCard,
	SettingsPage,
	SettingsRow,
} from "components/Settings";
import { solNative } from "lib/SolNative";
import { observer } from "mobx-react-lite";
import { type FC, useEffect } from "react";
import { Linking, Text, View } from "react-native";
import { useStore } from "store";

const PRIVACY_PANE =
	"x-apple.systempreferences:com.apple.preference.security?Privacy_";

/** Hides Sol, then runs `ask`: the panel would cover the macOS prompt or System Settings. */
function onceHidden(ask: () => void) {
	const hidden = solNative.addListener("onHide", () => {
		hidden.remove();
		ask();
	});
	solNative.hideWindow();
}

function openPrivacyPane(pane: string) {
	Linking.openURL(`${PRIVACY_PANE}${pane}`).catch((e) => {
		solNative.showToast(`Could not open System Settings: ${e}`, "error");
	});
}

const AccessRow: FC<{
	id: string;
	title: string;
	use: string;
	granted: boolean;
	optional?: boolean;
	action: string;
	onPress: () => void;
}> = ({ id, title, use, granted, optional, action, onPress }) => (
	<SettingsRow
		title={title}
		mark={optional ? "Optional" : undefined}
		note={use}
		testID={`access-${id}`}
	>
		{granted ? (
			<Text className="darker-text text-[12.5px]">Granted</Text>
		) : (
			<SettingsButton title={action} onPress={onPress} />
		)}
	</SettingsRow>
);

export const Access: FC = observer(() => {
	const store = useStore();
	const location = store.ui.locationAuthorizationStatus;

	// Hiding Sol closes Settings, so each show of this page mounts it anew.
	useEffect(() => store.ui.getLocationAccess(), [store]);

	return (
		<SettingsPage title="Access">
			<SettingsCard>
				<AccessRow
					id="accessibility"
					title="Accessibility"
					use="Pastes into other apps."
					granted={store.ui.isAccessibilityTrusted}
					action="Grant accessibility access"
					onPress={() => {
						onceHidden(async () => {
							// Asking puts Sol in the list of System Settings. macOS can leave its prompt
							// out (it skips one it showed recently), so the list opens as well.
							await solNative.requestAccessibilityAccess().catch(() => {});
							await store.ui.getAccessibilityStatus();
							if (!store.ui.isAccessibilityTrusted) openPrivacyPane("Accessibility");
						});
					}}
				/>
				<AccessRow
					id="full-disk-access"
					title="Full Disk Access"
					use="Safari bookmarks, after a restart."
					granted={store.ui.hasFullDiskAccess}
					optional
					action="Open disk access settings"
					onPress={() => onceHidden(() => openPrivacyPane("AllFiles"))}
				/>
				<AccessRow
					id="location"
					title="Location"
					use="Name and password of your Wi-Fi."
					granted={location === "authorized"}
					optional
					action={
						location === "notDetermined"
							? "Grant location access"
							: "Open location settings"
					}
					onPress={() => {
						if (location !== "notDetermined") {
							onceHidden(() => openPrivacyPane("LocationServices"));
							return;
						}
						onceHidden(() => {
							void solNative
								.requestLocationAccess()
								.finally(store.ui.getLocationAccess);
						});
					}}
				/>
			</SettingsCard>
			<View className="flex-row justify-end">
				<SettingsButton title="Restart Sol" onPress={() => solNative.relaunch()} />
			</View>
		</SettingsPage>
	);
});
