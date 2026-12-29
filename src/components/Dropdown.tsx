import clsx from "clsx";
import { useBoolean } from "hooks";
import { filterOptions } from "lib/filterOptions";
import { useTextSelectionColor } from "lib/glass";
import { type FC, useState } from "react";
import {
	ScrollView,
	Text,
	TextInput,
	TouchableOpacity,
	useColorScheme,
	View,
} from "react-native";
import { useStore } from "store";
import { LineIcon } from "./LineIcon";

interface Props<T> {
	value: T;
	onValueChange: (t: T) => void;
	options: Array<{
		label: string;
		value: T;
	}>;
}

const Option: FC<{ label: string; chosen: boolean; onPress: () => void }> = ({
	label,
	chosen,
	onPress,
}) => {
	const [hovered, hoverOn, hoverOff] = useBoolean();
	return (
		<TouchableOpacity
			// @ts-expect-error
			onMouseEnter={hoverOn}
			onMouseLeave={hoverOff}
			enableFocusRing={false}
			onPress={onPress}
			testID={chosen ? "dropdown-chosen" : undefined}
			className={clsx(
				"h-[30px] px-[10px] rounded-[8px] flex-row items-center gap-[8px]",
				{ chip: hovered },
			)}
		>
			<Text className="flex-1 text text-[13px]" numberOfLines={1}>
				{label}
			</Text>
			{chosen && <LineIcon name="check" size={14} strong />}
		</TouchableOpacity>
	);
};

// A menu that shows all its options at once needs no filter.
const FILTER_FROM = 7;

/** A button as wide as what is chosen; its menu hangs under it, from the right edge. */
export const Dropdown = ({
	value,
	options,
	onValueChange,
}: Props<string | number>) => {
	const store = useStore();
	const [isOpen, open, close] = useBoolean();
	const [isHovered, hoverOn, hoverOff] = useBoolean();
	const colorScheme = useColorScheme();
	const textSelectionColor = useTextSelectionColor();
	const [searchQuery, setSearchQuery] = useState("");

	const filteredOptions = filterOptions(options, searchQuery);

	return (
		<View>
			<TouchableOpacity
				// @ts-expect-error
				onMouseEnter={hoverOn}
				onMouseLeave={hoverOff}
				enableFocusRing={false}
				onPress={() => {
					if (isOpen) {
						close();
						setSearchQuery("");
					} else {
						open();
					}
				}}
				className={clsx("control", { "opacity-80": isHovered && !isOpen })}
			>
				<Text className="text text-[12.5px]">
					{options.find((o) => o.value === value)?.label ?? ""}
				</Text>
				<LineIcon name="chevron" size={12} strong />
			</TouchableOpacity>
			{isOpen && (
				<View className="sheet absolute top-[32px] right-0 w-[200px] rounded-[12px]">
					{options.length >= FILTER_FROM && (
						<View className="h-[36px] px-[4px] justify-center border-b-[0.5px] border-color">
							<TextInput
								className="px-[10px] text-[13px] text"
								placeholder="Search..."
								selectionColor={textSelectionColor}
								placeholderTextColor={
									colorScheme === "dark" ? "#FFFFFF70" : "#00000066"
								}
								value={searchQuery}
								onChangeText={(text) => {
									// A question in view leaves what is behind it as it is
									if (!store.ui.confirmDialogShown) setSearchQuery(text);
								}}
								autoFocus
							/>
						</View>
					)}
					<ScrollView
						className="max-h-[190px]"
						contentContainerClassName="p-[4px]"
						showsVerticalScrollIndicator={false}
					>
						{filteredOptions.map((o) => (
							<Option
								key={o.label}
								label={o.label}
								chosen={o.value === value}
								onPress={() => {
									onValueChange(o.value);
									setSearchQuery("");
									close();
								}}
							/>
						))}
					</ScrollView>
				</View>
			)}
		</View>
	);
};
