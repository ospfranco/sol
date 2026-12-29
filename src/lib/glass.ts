// The parts of the glass look that Tailwind classes can't do. The colours are in global.css, the panel
// itself is native (GlassView.swift).

import { useColorScheme, type ViewStyle } from "react-native";

const shape: ViewStyle = {
	borderRadius: 14,
	borderCurve: "continuous",
	borderWidth: 0.5,
};

const light: ViewStyle = {
	...shape,
	backgroundColor: "rgba(255, 255, 255, 0.68)",
	borderColor: "rgba(255, 255, 255, 0.95)",
	boxShadow: "0px 3px 10px -3px rgba(0, 0, 0, 0.16)",
};

const dark: ViewStyle = {
	...shape,
	backgroundColor: "rgba(255, 255, 255, 0.13)",
	borderColor: "rgba(255, 255, 255, 0.2)",
	boxShadow:
		"inset 0px 1px 0px rgba(255, 255, 255, 0.12), 0px 5px 14px -5px rgba(0, 0, 0, 0.5)",
};

// The same border as a selected row, so that nothing moves when the selection does.
const none: ViewStyle = { ...shape, borderColor: "transparent" };

/** The style of a row, tile or result that is `selected`: a second piece of glass on the panel. */
export function useSelection() {
	const lit = useColorScheme() === "dark" ? dark : light;
	return (selected: boolean) => (selected ? lit : none);
}

/** For icons, which take their colour from a style. */
export function useIconColor(strong = false) {
	const dark = useColorScheme() === "dark";
	if (strong) return dark ? "#F8F8FA" : "#0F1013";
	return dark ? "#CDCFD8" : "#474A53";
}

/** What selected text in a field lies on. Without it, macOS uses its accent colour. */
export function useTextSelectionColor() {
	return useColorScheme() === "dark" ? "#FFFFFF38" : "#00000024";
}
