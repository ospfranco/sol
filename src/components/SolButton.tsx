import clsx from "clsx";
import { useBoolean } from "hooks";
import React, { type FC } from "react";
import {
	Text,
	TouchableOpacity,
	type TouchableOpacityProps,
} from "react-native";

interface Props extends TouchableOpacityProps {
	title: string;
	className?: string;
}

export const SolButton: FC<Props> = ({ title, className, ...props }) => {
	const [isHovered, hoverOn, hoverOff] = useBoolean();
	return (
		<TouchableOpacity
			// @ts-expect-error
			onMouseEnter={hoverOn}
			onMouseLeave={hoverOff}
			className={clsx(
				"primary rounded-lg px-4 h-8 justify-center items-center",
				{
					"opacity-80": isHovered,
				},
				className,
			)}
			{...props}
		>
			<Text className="font-medium text-sm on-primary">{title}</Text>
		</TouchableOpacity>
	);
};
