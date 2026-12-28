import clsx from "clsx";
import { MainInput } from "components/MainInput";
import { solNative } from "lib/SolNative";
import { observer } from "mobx-react-lite";
import { type FC, useEffect } from "react";
import { type StyleProp, Text, View, type ViewStyle } from "react-native";
import { useStore } from "store";

interface Props {
	style?: StyleProp<ViewStyle>;
	className?: string;
}

export const TranslationWidget: FC<Props> = observer(({ style }) => {
	const store = useStore();

	useEffect(() => {
		solNative.turnOnHorizontalArrowsListeners();

		return () => {
			solNative.turnOffHorizontalArrowsListeners();
		};
	}, []);

	const {
		selectedIndex,
		translationFailed,
		translationLanguages,
		translationResults,
	} = store.ui;

	return (
		<View className="flex-1" style={style}>
			<View className="flex-row px-3">
				<MainInput placeholder="Translate..." showBackButton />
			</View>

			{!translationResults.length && (
				<View className="flex-1 p-3 items-center justify-center">
					<Text className="text-xs darker-text">
						{translationFailed
							? "Couldn't get a translation from Google Translate. Check your internet connection and press Enter to try again."
							: "Translating..."}
					</Text>
				</View>
			)}

			{!!translationResults.length && (
				<View className="flex-1">
					{translationResults.map((translation, index) => (
						<View
							// biome-ignore lint/suspicious/noArrayIndexKey: two languages can be the same
							key={index}
							className={clsx(
								"flex-1 p-3 m-2 flex-row items rounded overflow-hidden",
								{
									highlight: index === selectedIndex,
								},
							)}
						>
							<Text
								className="flex-1 text"
								style={{ fontFamily: "Andale Mono" }}
							>
								{translation}
							</Text>
							<Text className="absolute bottom-2 right-2 opacity-50">
								{translationLanguages[index]}
							</Text>
						</View>
					))}
				</View>
			)}
		</View>
	);
});
