import { Assets } from "assets";
import clsx from "clsx";
import { useBoolean } from "hooks";
import { filterOptions } from "lib/filterOptions";
import {
	Image,
	ScrollView,
	Text,
	TouchableOpacity,
	useColorScheme,
	View,
	type ViewStyle,
	TextInput,
} from "react-native";
import { SelectableButton } from "./SelectableButton";
import { useState } from "react";
import { useStore } from "store";

interface Props<T> {
	value: T;
	style?: ViewStyle;
	className?: string;
	onValueChange: (t: T) => void;
	options: Array<{
		label: string;
		value: T;
	}>;
	upward?: boolean;
}

export const Dropdown = ({
	value,
	style,
	options,
	onValueChange,
	upward = false,
}: Props<string | number>) => {
	const store = useStore();
	const [isOpen, open, close] = useBoolean();
	const [isHovered, hoverOn, hoverOff] = useBoolean();
	const colorScheme = useColorScheme();
	const [x, setX] = useState(0);
	const [y, setY] = useState(0);
	const [width, setWidth] = useState(0);
	const [height, setHeight] = useState(0);
	const [searchQuery, setSearchQuery] = useState("");

	const filteredOptions = filterOptions(options, searchQuery);

	return (
		<View>
			<TouchableOpacity
				onLayout={(e) => {
					const {
						x: layoutX,
						y: layoutY,
						width: layoutWidth,
						height: layoutHeight,
					} = e.nativeEvent.layout;
					setX(layoutX);
					setY(layoutY);
					setHeight(layoutHeight);
					setWidth(layoutWidth);
				}}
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
				className={clsx(
					"w-48 rounded justify-center items-center border flex-row py-1 border-neutral-300 dark:border-neutral-700",
					{
						"dark:bg-neutral-700": isHovered,
						"border-accent": isOpen,
					},
				)}
				style={style}
			>
				<Text className="flex-1 text-sm ml-2">
					{options.find((o) => o.value === value)?.label ?? ""}
				</Text>
				<Image
					source={isOpen ? Assets.ChevronUp : Assets.ChevronDown}
					className="h-4 w-4 mr-2"
					style={{
						tintColor: colorScheme === "dark" ? "#777" : "black",
					}}
				/>
			</TouchableOpacity>
			{isOpen && (
				<View
					className={clsx(
						"w-48 mt-0.5 rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 absolute",
					)}
					style={{
						top: y + height + 1,
						left: x,
						width: width,
					}}
				>
					<TextInput
						className="px-3 py-2 text-sm border-b border-neutral-300 dark:border-neutral-700 dark:text-white"
						placeholder="Search..."
						placeholderTextColor={colorScheme === "dark" ? "#777" : "#999"}
						value={searchQuery}
						onChangeText={(text) => {
							// A question in view leaves what is behind it as it is
							if (!store.ui.confirmDialogShown) setSearchQuery(text);
						}}
						autoFocus
					/>
					<ScrollView
						className="max-h-32"
						contentContainerClassName="gap-1 py-1 px-1.5"
						showsVerticalScrollIndicator={false}
					>
						{filteredOptions.map((o, i) => (
							<SelectableButton
								title={o.label}
								key={o.label}
								selected={false}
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
