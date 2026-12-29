import { BackButton } from "components/BackButton";
import type { LineIconName } from "components/LineIcon";
import { SelectableButton } from "components/SelectableButton";
import { Widget } from "lib/item";
import { View } from "react-native";
import { useStore } from "store";

const PAGES: [page: string, title: string, icon: LineIconName][] = [
	["GENERAL", "General", "sliders"],
	["TRANSLATE", "Translation", "language"],
	["ITEMS", "Items", "grid"],
	["SCRIPTS", "Scripts", "terminal"],
	["ACCESS", "Access", "lock"],
	["ABOUT", "About", "info"],
];

export const Sidebar = ({
	selected,
	setSelected,
}: {
	selected: string;
	setSelected: (selected: string) => unknown;
}) => {
	const store = useStore();

	return (
		<View className="w-[196px] px-[10px] py-[14px] gap-[2px]">
			<BackButton
				onPress={() => store.ui.focusWidget(Widget.SEARCH)}
				className="w-[30px] ml-[4px] mb-[10px]"
			/>
			{PAGES.map(([page, title, icon]) => (
				<SelectableButton
					key={page}
					icon={icon}
					title={title}
					selected={selected === page}
					onPress={() => setSelected(page)}
				/>
			))}
		</View>
	);
};
