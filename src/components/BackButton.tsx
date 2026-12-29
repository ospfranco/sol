import clsx from "clsx";
import { useBoolean } from "hooks";
import React, { type FC } from "react";
import {
	TouchableOpacity,
	type TouchableOpacityProps,
	View,
} from "react-native";
import { observer } from "mobx-react-lite";
import { useStore } from "store";
import { LineIcon } from "./LineIcon";

type Props = {} & TouchableOpacityProps;

export const BackButton: FC<Props> = observer((props) => {
	const [hovered, hoverOn, hoverOff] = useBoolean();
	return (
		<TouchableOpacity
			className="w-[30px]"
			onMouseEnter={hoverOn}
			onMouseLeave={hoverOff}
			{...props}
			// @ts-ignore
			enableFocusRing={false}
		>
			<View
				className={clsx("h-[30px] w-[30px] items-center justify-center rounded-lg", {
					"bg-transparent": !hovered,
					chip: hovered,
				})}
			>
				<LineIcon name="back" size={18} strong />
			</View>
		</TouchableOpacity>
	);
});
