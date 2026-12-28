import { Assets } from "assets";
import clsx from "clsx";
import { solNative } from "lib/SolNative";
import { observer } from "mobx-react-lite";
import { useEffect } from "react";
import { DevSettings, Image, Text, TouchableOpacity, View } from "react-native";
import { TextInput } from "react-native-macos";
import { useStore } from "store";
import { Widget } from "lib/item";
import { BackButton } from "./BackButton";

type Props = {
	placeholder?: string;
	showBackButton?: boolean;
	style?: any;
	className?: string;
	hideIcon?: boolean;
	testID?: string; // Fork: e2e element identifier (e2e/PROTOCOL.md)
};

export const MainInput = observer<Props>(
	({ placeholder = "Search your mac...", showBackButton, hideIcon, testID }) => {
		const store = useStore();
		const isDarkMode = store.ui.isDarkMode;

		// Fork: hiding Sol empties this field, unless it shows a result (as ui.onHide does). Only the
		// search's field is still there after the hide, so only its new text can be kept.
		useEffect(() => {
			solNative.fieldOnHide = () => ({
				empty: store.ui.temporaryResult == null,
				keepTyped: store.ui.focusedWidget === Widget.SEARCH,
			});
			return () => {
				solNative.fieldOnHide = null;
			};
		}, [store]);

		const reloadApp = async () => {
			DevSettings.reload();
		};

		let leftButton = null;
		if (showBackButton) {
			leftButton = (
				<BackButton
					onPress={() => {
						store.ui.setQuery("");
						store.ui.focusWidget(Widget.SEARCH);
					}}
				/>
			);
		}

		if (!showBackButton) {
			leftButton = (
				<TouchableOpacity onPress={reloadApp}>
					<Image
						source={isDarkMode ? Assets.logoMinimal : Assets.logoMinimalWhite}
						style={{ width: 20, height: 20 }}
					/>
				</TouchableOpacity>
			);
		}

		if (hideIcon) {
			leftButton = null;
		}

		return (
			<View className="min-h-[42px] flex-row items-center gap-2 my-1 flex-1 px-2">
				{leftButton}
				<TextInput
					testID={testID}
					autoFocus
					enableFocusRing={false}
					value={store.ui.query}
					onChangeText={(text) => {
						// A question in view leaves the search behind it as it is
						if (!store.ui.confirmDialogShown) store.ui.setQuery(text);
					}}
					className={clsx("text-lg flex-1", {
						"text-white": isDarkMode,
						"text-black": !isDarkMode,
					})}
					placeholder={placeholder}
				/>
				{__DEV__ && (
					<TouchableOpacity onPress={reloadApp}>
						<Text>Debug</Text>
					</TouchableOpacity>
				)}
			</View>
		);
	},
);
