import { MainInput } from "components/MainInput";
import { useSelection } from "lib/glass";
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
	const selection = useSelection();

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
							? "Couldn't get a translation. Press Enter to try again."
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
							className="flex-1 px-4 py-3 mx-2 mb-2 flex-row"
							style={selection(index === selectedIndex)}
						>
							<Text
								className="flex-1 text"
							>
								{translation}
							</Text>
							<Text className="absolute bottom-3 right-4 darker-text text-xs">
								{translationLanguages[index]}
							</Text>
						</View>
					))}
				</View>
			)}
		</View>
	);
});
