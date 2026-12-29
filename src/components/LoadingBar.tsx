import { observer } from "mobx-react-lite";
import { useEffect, useRef } from "react";
import { Animated } from "react-native";
import { useStore } from "store";

/** A thin line under the field while Sol waits for an answer. It takes no room. */
export const LoadingBar = observer(() => {
	const store = useStore();
	const opacityRef = useRef(new Animated.Value(0));
	const isActive = store.ui.isLoading;

	useEffect(() => {
		Animated.timing(opacityRef.current, {
			toValue: isActive ? 0.45 : 0,
			duration: 500,
			// Fork: native driver. On the JS driver every frame went through setNativeProps, whose
			// write races the main thread's layout in React Native 0.81 and crashed the app.
			useNativeDriver: true,
		}).start();
	}, [isActive]);

	return (
		<Animated.View
			style={{
				height: 1,
				marginTop: -1,
				marginHorizontal: 24,
				backgroundColor: store.ui.isDarkMode ? "white" : "black",
				opacity: opacityRef.current,
			}}
		/>
	);
});
