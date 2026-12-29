import { observer } from "mobx-react-lite";
import type { FC } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import { useStore } from "store";
import { Key } from "./Key";

export const PermissionsBar: FC = observer(() => {
	const store = useStore();

	if (store.ui.query) {
		return null;
	}

	// Fork: one bar for all missing access; it opens the page that asks for each.
	if (store.ui.isMissingAccess) {
		return (
			<TouchableOpacity onPress={store.ui.showAccess} testID="access-bar">
				<View className="flex-row items-center justify-end gap-1 pb-3.5 pt-1 px-6">
					<Text className={"text-xs darker-text mr-1"}>
						Sol needs access to work fully
					</Text>
					<Key symbol={"⏎"} />
				</View>
			</TouchableOpacity>
		);
	}

	if (!store.ui.hasDismissedGettingStarted) {
		return (
			<View className="flex-row justify-end items-center gap-1 pb-3.5 pt-1 px-6">
				<Text className={"text-xs darker-text mr-1"}>
					Seems you just installed Sol, check out the getting started
				</Text>
				<Key symbol={"⏎"} primary />
			</View>
		);
	}

	return null;
});
