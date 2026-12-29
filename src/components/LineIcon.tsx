import { useIconColor } from "lib/glass";
import type { FC } from "react";
import { Image } from "react-native";
import back from "../assets/line/back.png";
import check from "../assets/line/check.png";
import chevron from "../assets/line/chevron.png";
import close from "../assets/line/close.png";
import grid from "../assets/line/grid.png";
import info from "../assets/line/info.png";
import keyboard from "../assets/line/keyboard.png";
import language from "../assets/line/language.png";
import lock from "../assets/line/lock.png";
import sliders from "../assets/line/sliders.png";
import terminal from "../assets/line/terminal.png";

// One set, drawn with the same line, for Sol's own interface.
const LINES = {
	back,
	check,
	chevron,
	close,
	grid,
	info,
	keyboard,
	language,
	lock,
	sliders,
	terminal,
};

export type LineIconName = keyof typeof LINES;

export const LineIcon: FC<{
	name: LineIconName;
	size?: number;
	/** In the colour of the text instead of the quieter one. */
	strong?: boolean;
}> = ({ name, size = 16, strong = false }) => {
	const color = useIconColor(strong);
	return (
		<Image
			key={color} // a new tint alone is not drawn on macOS
			source={LINES[name]}
			style={{ width: size, height: size }}
			tintColor={color}
			resizeMode="contain"
		/>
	);
};
