import clsx from "clsx";
import { useBoolean } from "hooks";
import { cssInterop } from "nativewind";
import { type FC, forwardRef, type MutableRefObject } from "react";
import {
	TextInput,
	type TextInputProps,
	View,
	type ViewStyle,
} from "react-native";
import { useStore } from "store";
import colors from "tailwindcss/colors";

interface Props extends TextInputProps {
	inputRef?: MutableRefObject<TextInput | null>;
	style?: ViewStyle;
	inputStyle?: ViewStyle;
	inputClassName?: string;
	bordered?: boolean;
	className?: string;
	autoFocus?: boolean;
}

// NativeWind passes a ref on to a component made with forwardRef, but drops the one of a function
// component, which React Native's TextInput is. So this one gets the classes instead.
const TextInputWithRef = cssInterop(
	forwardRef<TextInput, TextInputProps>((props, ref) => (
		<TextInput {...props} ref={ref} cssInterop={false} />
	)),
	// As NativeWind does for TextInput
	{ className: { target: "style", nativeStyleToProp: { textAlign: true } } },
);

export const Input: FC<Props> = ({
	inputRef,
	style,
	inputStyle,
	bordered = false,
	autoFocus,
	inputClassName,
	className,
	onFocus,
	onBlur,
	...props
}) => {
	const store = useStore();
	const [focused, focusOn, focusOff] = useBoolean(autoFocus);
	const [hovered, hoverOn, hoverOff] = useBoolean(false);
	const defaultStyles = "flex align-center justify-center px-2 py-1 h-8";

	return (
		<View
			//@ts-ignore
			onMouseEnter={hoverOn}
			onMouseLeave={hoverOff}
			style={style}
			className={clsx(`${defaultStyles} ${className}`, {
				"border border-color rounded": bordered && !focused && !hovered,
				"border border-accent rounded": bordered && !!focused,
				"border border-neutral-500 dark:border-white rounded":
					bordered && !focused && !!hovered,
			})}
		>
			<TextInputWithRef
				// @ts-ignore
				enableFocusRing={false}
				ref={inputRef}
				onFocus={(event) => {
					focusOn();
					onFocus?.(event);
				}}
				onBlur={(event) => {
					focusOff();
					onBlur?.(event);
				}}
				className={`text-sm flex-1 ${inputClassName}`}
				style={inputStyle}
				autoFocus={autoFocus}
				placeholderTextColor={colors.neutral[400]}
				placeholder={props.placeholder}
				value={props.value}
				onChangeText={(text) => {
					// A question in view leaves what is behind it as it is
					if (!store.ui.confirmDialogShown) props.onChangeText?.(text);
				}}
				readOnly={props.readOnly}
				textAlign={props.textAlign}
				// Fork: e2e element identifier (e2e/PROTOCOL.md)
				testID={props.testID}
			/>
		</View>
	);
};
