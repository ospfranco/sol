import clsx from "clsx";
import React, { type FC } from "react";
import { TouchableOpacity, View } from "react-native";

interface Props {
	value: boolean;
	onValueChange: (v: boolean) => void;
	disabled?: boolean;
	testID?: string;
}

export const MySwitch: FC<Props> = ({
	value,
	onValueChange,
	disabled,
	testID,
}) => {
	return (
		<TouchableOpacity
			disabled={disabled}
			testID={testID}
			// @ts-expect-error
			enableFocusRing={false}
			onPress={() => {
				onValueChange(!value);
			}}
			className={clsx("w-[34px] h-[20px] rounded-full", {
				primary: !!value,
				"bg-[#00000029] dark:bg-[#FFFFFF30]": !value,
			})}
		>
			<View
				className={clsx(
					"w-[16px] h-[16px] top-[2px] rounded-full bg-white absolute",
					{
						"right-[2px] dark:bg-[#141519]": !!value,
						"left-[2px]": !value,
					},
				)}
			/>
		</TouchableOpacity>
	);
};
