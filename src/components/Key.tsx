import clsx from "clsx";
import type { FC } from "react";
import { Text, View, type ViewStyle } from "react-native";

interface IProps {
	title?: string;
	symbol?: string;
	primary?: boolean;
	style?: ViewStyle;
	brRounded?: boolean;
	className?: string;
}

export const Key: FC<IProps> = ({ title, primary = false, style, symbol }) => {
	return (
		<View className="items-center gap-2 flex-row" style={style}>
			{!!title && (
				<Text
					className={clsx(
						"text-center font-semibold darker-text",
					)}
				>
					{title.trim()}
				</Text>
			)}

			{!!symbol && (
				<View
					className={clsx(
						"min-w-[20px] h-[20px] px-1 items-center justify-center rounded-md",
						{
							chip: !primary,
							primary,
						},
					)}
				>
					<Text
						className={clsx("text-xxs font-medium text-center", {
							"darker-text": !primary,
							"on-primary": primary,
						})}
					>
						{symbol}
					</Text>
				</View>
			)}
		</View>
	);
};
