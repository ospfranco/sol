import clsx from "clsx";
import { useBoolean } from "hooks";
import { useSelection } from "lib/glass";
import type { FC } from "react";
import { Text, TouchableWithoutFeedback, View } from "react-native";
import { LineIcon, type LineIconName } from "./LineIcon";

interface Props {
	selected: boolean;
	title: string;
	icon: LineIconName;
	onPress: () => void;
}

export const SelectableButton: FC<Props> = ({
	selected,
	title,
	icon,
	onPress,
}) => {
	const [hovered, hoverOn, hoverOff] = useBoolean();
	const selection = useSelection();
	const strong = selected || hovered;
	return (
		<TouchableWithoutFeedback
			// @ts-expect-error
			onMouseEnter={hoverOn}
			onMouseLeave={hoverOff}
			enableFocusRing={false}
			onPress={onPress}
		>
			<View
				className="h-[34px] px-[11px] flex-row items-center gap-[10px]"
				style={[selection(selected), { borderRadius: 11 }]}
			>
				<LineIcon name={icon} strong={selected} />
				<Text
					className={clsx("text-[14px]", {
						text: strong,
						"darker-text": !strong,
					})}
				>
					{title}
				</Text>
			</View>
		</TouchableWithoutFeedback>
	);
};
