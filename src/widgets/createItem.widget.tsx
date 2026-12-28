import { Icons } from "assets";
import clsx from "clsx";
import { BackButton } from "components/BackButton";
import { Input } from "components/Input";
import { MySwitch } from "components/MySwitch";
import { SolButton } from "components/SolButton";
import { QUICK_LINK_COLORS } from "lib/quickLink";
import { solNative } from "lib/SolNative";
import { observer } from "mobx-react-lite";
import React, { type FC, useEffect, useRef, useState } from "react";
import {
	Image,
	Text,
	type TextInput,
	TouchableOpacity,
	View,
	type ViewStyle,
} from "react-native";
import { useStore } from "store";

interface Props {
	style?: ViewStyle;
	className?: string;
}

export const CreateItemWidget: FC<Props> = observer(({ style }) => {
	const store = useStore();
	const { icon, color, name, text } = store.ui.quickLinkForm ?? {};
	const isEditing = store.ui.quickLinkForm?.original != null;

	const [iconSelectorOpen, setIconSelectorOpen] = useState(false);
	const [focusedField, setFocusedField] = useState(0);

	const nameInputRef = useRef<TextInput>(null);
	const textInputRef = useRef<TextInput>(null);

	useEffect(() => {
		const subscription = solNative.addListener("keyDown", (e) => {
			// Tab key
			if (
				e.keyCode === 48 &&
				!iconSelectorOpen &&
				!store.ui.confirmDialogShown
			) {
				e.preventDefault?.();
				if (focusedField === 0) {
					// Move from name to text field
					setFocusedField(1);
					textInputRef.current?.focus();
				} else {
					// Move from text back to name field
					setFocusedField(0);
					nameInputRef.current?.focus();
				}
				return;
			}
		});
		return () => {
			subscription.remove();
		};
	}, [store, iconSelectorOpen, focusedField]);

	return (
		<View className="flex-1" style={style}>
			<BackButton onPress={store.ui.closeQuickLinkForm} className="p-4" />
			{!iconSelectorOpen && (
				<View className={clsx(`flex-1 p-12`)}>
					<View className="flex-row items-center py-2">
						<Text className="w-24 font-bold text-right mr-2">Icon</Text>
						<View className="flex-[1.5]">
							<TouchableOpacity
								onPress={() => setIconSelectorOpen(!iconSelectorOpen)}
								className={clsx(
									`h-6 w-6 justify-center items-center border border-lightBorder dark:border-darkBorder rounded`,
									{
										"bg-blue-500": iconSelectorOpen,
									},
								)}
							>
								{icon ? (
									<Image
										// @ts-expect-error
										source={Icons[icon]}
										className={clsx(`h-4 w-4`)}
										style={{
											tintColor: color,
										}}
									/>
								) : (
									<View className="h-2 w-2 bg-white" />
								)}
							</TouchableOpacity>
						</View>
					</View>
					<View className="flex-row items-center py-2">
						<Text className="w-24 font-bold text-right mr-2">Name</Text>
						<View className="flex-1">
							<Input
								inputRef={nameInputRef}
								placeholder="My Quick Link"
								bordered
								value={name}
								onChangeText={(name) => store.ui.fillQuickLinkForm({ name })}
								onFocus={() => setFocusedField(0)}
								autoFocus
								testID="quick-link-name" // Fork: e2e element identifier
							/>
						</View>
					</View>
					<View className="flex-row py-2 items-center">
						<Text className="mr-2 w-24 text-right font-bold">Link</Text>

						<Input
							inputRef={textInputRef}
							placeholder="https://google.com"
							bordered
							className={"flex-1"}
							value={text}
							onChangeText={(text) => store.ui.fillQuickLinkForm({ text })}
							onFocus={() => setFocusedField(1)}
							testID="quick-link-link" // Fork: e2e element identifier
						/>
					</View>
				</View>
			)}
			{iconSelectorOpen && (
				<View className="flex-1 px-10 items-center justify-center">
					<View className="w-full border-lightBorder dark:border-darkBorder flex-row px-2">
						{QUICK_LINK_COLORS.map((c) => (
							<TouchableOpacity
								onPress={() => {
									store.ui.fillQuickLinkForm({ color: c });
								}}
								className={clsx(
									"p-2 rounded hover:bg-gray-100 dark:hover:bg-gray-700",
									{
										"bg-gray-100 dark:bg-gray-700": c === color,
									},
								)}
								key={c}
							>
								<View
									className={clsx(`w-4 h-4 rounded-full`)}
									style={{
										backgroundColor: c,
									}}
								/>
							</TouchableOpacity>
						))}
					</View>
					<View className="flex-wrap flex-row p-2">
						{Object.entries(Icons).map(([key, icon], idx) => {
							return (
								<TouchableOpacity
									key={key}
									onPress={() => {
										setIconSelectorOpen(false);
										store.ui.fillQuickLinkForm({ icon: key });
									}}
									className="p-2"
								>
									<Image
										source={icon}
										className={clsx(`h-6 w-6`)}
										style={{
											tintColor: color,
										}}
										resizeMode="contain"
									/>
								</TouchableOpacity>
							);
						})}
					</View>
				</View>
			)}
			<View className="border-t border-lightBorder dark:border-darkBorder items-end px-3 py-2 bg-gray-100 dark:bg-neutral-700">
				<SolButton
					title={isEditing ? "Update" : "Create"}
					onPress={store.ui.saveQuickLink}
				/>
			</View>
		</View>
	);
});
