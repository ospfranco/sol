import { KeyboardShortcutRecorderView } from "components/KeyboardShortcutRecorderView";
import { observer } from "mobx-react-lite";
import { type FC, useEffect, useState } from "react";
import { View } from "react-native";
import { useStore } from "store";
import { About } from "./settings/about";
import { Access } from "./settings/access";
import { General } from "./settings/general";
import { Items } from "./settings/items";
import { Scripts } from "./settings/scripts";
import { Sidebar } from "./settings/sidebar";
import { Translate } from "./settings/translate";

type ITEM =
	| "ABOUT"
	| "GENERAL"
	| "TRANSLATE"
	| "ITEMS"
	| "SCRIPTS"
	| "ACCESS"; // Fork

export const SettingsWidget: FC = observer(() => {
	const store = useStore();
	const showKeyboardRecorder = store.shortcuts.showKeyboardRecorder;
	// Fork: the access bar opens Settings on Access
	const [selected, setSelected] = useState<ITEM>(store.ui.settingsPage);
	// Leaving the settings, as when Sol is hidden, closes the recorder too
	useEffect(() => () => store.shortcuts.closeKeyboardRecorder(), [store]);
	return (
		<View className="flex-1 flex-row">
			<Sidebar setSelected={setSelected as any} selected={selected} />
			<View className="flex-1 h-full bg-neutral-100 dark:bg-neutral-800">
				{selected === "GENERAL" && <General />}
				{selected === "ITEMS" && <Items />}
				{selected === "TRANSLATE" && <Translate />}
				{selected === "SCRIPTS" && <Scripts />}
				{selected === "ACCESS" && <Access />}
				{selected === "ABOUT" && <About />}
			</View>
			{showKeyboardRecorder && (
				<View className="absolute top-0 bottom-0 left-0 right-0 bg-black/80 items-center justify-center">
					<KeyboardShortcutRecorderView
						className={"w-80 h-24"}
						onShortcutChange={(e) => {
							store.shortcuts.setShortcutFromUI(e.nativeEvent.shortcut);
						}}
						onCancel={() => {
							store.shortcuts.closeKeyboardRecorder();
						}}
					/>
				</View>
			)}
		</View>
	);
});
