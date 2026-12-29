import "./global.css";
import "config";
import { RootContainer } from "containers";
import { LegendList } from "@legendapp/list/react-native";
import { remapProps } from "nativewind";
import { LogBox, View } from "react-native";
import { root, StoreProvider } from "store";

LogBox.ignoreLogs(["Sending ", "[legend-list]"]);

remapProps(LegendList, {
	className: "style",
});

export const App = () => {
	return (
		<StoreProvider value={root}>
			<View>
				<RootContainer />
			</View>
		</StoreProvider>
	);
};
