// What every page of the settings is made of: a title, and cards of rows of the same height.

import clsx from "clsx";
import { useBoolean } from "hooks";
import { Children, type FC, isValidElement, type ReactNode } from "react";
import { ScrollView, Text, TouchableOpacity, View } from "react-native";

// An open dropdown hangs over what comes after it, so what comes first lies on top.
const stacked = (children: ReactNode, wrap: (child: ReactNode, first: boolean) => ReactNode) =>
	Children.toArray(children).map((child, i, all) => (
		<View key={isValidElement(child) ? child.key : i} style={{ zIndex: all.length - i }}>
			{wrap(child, i === 0)}
		</View>
	));

export const SettingsTitle: FC<{ title: string; children?: ReactNode }> = ({
	title,
	children,
}) => (
	<View className="h-[28px] mb-[8px] pl-[4px] flex-row items-center">
		<Text className="flex-1 text text-[14px] font-semibold">{title}</Text>
		{children}
	</View>
);

export const SettingsPage: FC<{ title: string; children: ReactNode }> = ({
	title,
	children,
}) => (
	<ScrollView
		showsVerticalScrollIndicator={false}
		className="flex-1"
		contentContainerClassName="pt-[14px] pr-[18px] pb-[18px] pl-[8px]"
	>
		<SettingsTitle title={title} />
		<View className="gap-[12px]">{stacked(children, (child) => child)}</View>
	</ScrollView>
);

export const SettingsCard: FC<{ children: ReactNode }> = ({ children }) => (
	<View className="card">
		{stacked(children, (child, first) => (
			<View className={clsx({ "border-t-[0.5px] border-color": !first })}>
				{child}
			</View>
		))}
	</View>
);

export const SettingsRow: FC<{
	title: string;
	/** Behind the title, for a word such as "Optional". */
	mark?: string;
	note?: ReactNode;
	children?: ReactNode;
	testID?: string;
}> = ({ title, mark, note, children, testID }) => (
	<View
		className="flex-row items-center gap-[12px] px-[14px] py-[6px] min-h-[48px]"
		testID={testID}
	>
		<View className="flex-1">
			<View className="flex-row items-baseline gap-[8px]">
				<Text className="text text-[14px]">{title}</Text>
				{!!mark && <Text className="darker-text text-xs">{mark}</Text>}
			</View>
			{!!note && <Text className="darker-text text-xs">{note}</Text>}
		</View>
		{children}
	</View>
);

export const SettingsButton: FC<{ title: string; onPress: () => void }> = ({
	title,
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
			className={clsx("control", { "opacity-80": hovered })}
		>
			<Text className="text text-[12.5px]">{title}</Text>
		</TouchableOpacity>
	);
};
