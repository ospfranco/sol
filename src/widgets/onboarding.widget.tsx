import { Assets } from "assets";
import { Fade } from "components/Fade";
import { Key } from "components/Key";
import { useFullSize } from "hooks/useFullSize";
import { useSelection } from "lib/glass";
import { observer } from "mobx-react-lite";
import { type FC, useEffect, useState } from "react";
import { Image, Text, View, type ViewStyle } from "react-native";
import { useStore } from "store";
import { Widget } from "lib/item";

interface Props {
	style?: ViewStyle;
	className?: string;
}

const SHORTCUTS = [
	{
		key: "option",
		label: ({ style }: { style?: any }) => (
			<Text className="text" style={style}>
				<Text className="text font-bold text-base" style={style}>
					⌥
				</Text>{" "}
				then{" "}
				<Text className="text font-bold" style={style}>
					Space
				</Text>
			</Text>
		),
	},
	{
		key: "control",
		label: ({ style }: { style?: any }) => (
			<Text className="text" style={style}>
				<Text className="text font-bold text-base" style={style}>
					⌃
				</Text>{" "}
				then{" "}
				<Text className="text font-bold" style={style}>
					Space
				</Text>
			</Text>
		),
	},
	{
		key: "command",
		label: ({ style }: { style?: any }) => (
			<Text className="text" style={style}>
				<Text className="text font-bold text-base" style={style}>
					⌘
				</Text>{" "}
				then{" "}
				<Text className="text font-bold" style={style}>
					Space
				</Text>
			</Text>
		),
		subLabel: () => {
			return (
				<View className="w-96 absolute bottom-[-90]">
					<Text className="text-xs darker-text mt-8 text-center">
						Unbind the Spotlight shortcut via
					</Text>
					<Text className="text-xs text mt-2 text-center">
						System Settings → Keyboard Shortcuts → Spotlight
					</Text>
					<Text className="text-xs darker-text mt-2 text-center">
						Open this panel again with ⌘ then Space
					</Text>
				</View>
			);
		},
	},
];

export const OnboardingWidget: FC<Props> = observer(({ style }) => {
	const store = useStore();
	const selection = useSelection();
	useFullSize();
	const [visible, setVisible] = useState(true);
	const [onboardingStep, setOnboardingStep] = useState(store.ui.onboardingStep);

	useEffect(() => {
		if (store.ui.onboardingStep === "v1_completed") {
			setTimeout(() => {
				store.ui.focusWidget(Widget.SEARCH);
			}, 350);
		}
		if (store.ui.onboardingStep !== "v1_start") {
			setVisible(false);
		}
		setTimeout(() => {
			setVisible(true);
			setOnboardingStep(store.ui.onboardingStep);
		}, 500);
	}, [store.ui.onboardingStep, store.ui.focusWidget]);

	return (
		<View className="flex-1" style={style}>
			{onboardingStep === "v1_start" && (
				<Fade visible={visible} className="items-center flex-1" duration={250}>
					<View className="flex-1" />
					<View className="flex-row items-center">
						<Image
							source={Assets.logoMinimal}
							style={{
								height: 120,
								width: 120,
							}}
						/>
					</View>

					<Text className="mt-6 text">Welcome to your new launcher</Text>
					<Text className="mt-2 darker-text">Press return to continue</Text>

					<View className="flex-1" />
					<View className="w-full flex-row items-center justify-end px-6 pb-4 pt-2 gap-1">
						<Text className="text text-sm">Continue</Text>
						<Key symbol="⏎" className="mx-2" />
					</View>
				</Fade>
			)}

			{onboardingStep === "v1_shortcut" && (
				<Fade visible={visible} className="items-center flex-1" duration={250}>
					<View className="flex-1 justify-center relative">
						<Text className="darker-text mb-4 self-center">
							Pick a global shortcut
						</Text>

						{SHORTCUTS.map((item, index) => {
							const Label = item.label;
							const SubLabel = item.subLabel;
							const selected = store.ui.selectedIndex === index;

							return (
								<View key={item.key} className="items-center">
									<View
										className="flex-row items-center px-5 py-2.5"
										style={selection(selected)}
									>
										<Label />
									</View>
									{!!SubLabel && store.ui.selectedIndex === index && (
										<SubLabel />
									)}
								</View>
							);
						})}
					</View>

					<View className="w-full flex-row items-center justify-end px-6 pb-4 pt-2 gap-1">
						<Text className="text-sm darker-text">Open System Settings</Text>
						<Key symbol="⇧" className="mx-2" />
						<Key symbol="⏎" className="mx-2" />
						<View className="mx-2" />
						<Text className="text-sm darker-text">Select</Text>
						<Key symbol="⏎" className="mx-2" />
					</View>
				</Fade>
			)}

			{onboardingStep === "v1_quick_actions" && (
				<Fade visible={visible} className="items-center flex-1" duration={250}>
					<View className="flex-1" />
					<View className="flex-1 justify-center items-center">
						<Text className="darker-text">
							Here are some shortcuts to get you started
						</Text>

						<View className="flex-row gap-2 mt-10 items-center">
							<Text className="flex-1 text-right text">Emoji Picker</Text>
							<View className="flex-1 flex-row items-center gap-1">
								<Key symbol="⌘" className="ml-2" />
								<Key symbol="⌃" className="ml-1" />
								<Key symbol="␣" className="ml-1" />
							</View>
						</View>
					</View>
					<View className="flex-1" />

					<View className="w-full flex-row items-center justify-end px-6 pb-4 pt-2 gap-1">
						<Text className="text text-sm">Continue</Text>
						<Key symbol="⏎" className="mx-2" />
					</View>
				</Fade>
			)}
		</View>
	);
});
