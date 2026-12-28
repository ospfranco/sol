import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { Icons } from "assets";
import clsx from "clsx";
import Favicon from "components/Favicon";
import { FileIcon } from "components/FileIcon";
import { Key } from "components/Key";
import { LoadingBar } from "components/LoadingBar";
import { MainInput } from "components/MainInput";
import { renderToKeys } from "lib/shortcuts";
import { observer } from "mobx-react-lite";
import { type FC, useEffect, useRef } from "react";
import {
	Image,
	Platform,
	StyleSheet,
	Text,
	TouchableOpacity,
	View,
} from "react-native";
import { useStore } from "store";
import { type Item, ItemType, Widget } from "lib/item";
import type { TemporaryResult } from "stores/ui.store.helpers";

function TemporaryResultView({
	result,
	isActive,
}: {
	result: TemporaryResult;
	isActive: boolean;
}) {
	// Fork: testIDs are the e2e element identifiers (e2e/PROTOCOL.md).
	if (result.kind === "comparison") {
		return (
			<View className="flex-1 px-4" testID="search-temporary-result">
				<View className="flex-row items-center justify-between gap-4">
					<View className="flex-1">
						<Text
							className={clsx("text-xs uppercase darker-text", {
								"text-white dark:text-neutral-100": isActive,
							})}
						>
							{result.left.label}
						</Text>
						<Text className="text-2xl font-semibold">{result.left.value}</Text>
					</View>
					<Text className="text-lg darker-text">→</Text>
					<View className="flex-1 items-end">
						<Text
							className={clsx("text-xs uppercase darker-text", {
								"text-white dark:text-neutral-100": isActive,
							})}
						>
							{result.right.label}
						</Text>
						<Text className="text-2xl font-semibold">{result.right.value}</Text>
					</View>
				</View>
				{!!result.footer && (
					<Text className="mt-2 text-xs darker-text">{result.footer}</Text>
				)}
			</View>
		);
	}

	return (
		<View
			className={clsx("flex-1 px-4 flex-row items-center")}
			testID="search-temporary-result"
		>
			<Text className="text-4xl font-semibold flex-1">{result.value}</Text>
			{!!result.secondary && (
				<Text className="text-neutral-600 dark:text-neutral-400">
					{result.secondary}
				</Text>
			)}
		</View>
	);
}

const ItemRow = observer(({ item, index }: { item: Item; index: number }) => {
	const store = useStore();
	const isActive = index === store.ui.selectedIndex;
	const displayName =
		item.type === ItemType.APPLICATION && item.localizedName?.trim()
			? item.localizedName
			: item.name;

	// this is used for things like calculator results
	if (item.type === ItemType.TEMPORARY_RESULT) {
		if (store.ui.temporaryResult == null) {
			return null;
		}

		return (
			<View
				className={clsx("flex-row items-center rounded-lg py-6", {
					highlight: isActive,
				})}
				testID={`search-row-${index}`}
			>
				<TemporaryResultView
					result={store.ui.temporaryResult}
					isActive={isActive}
				/>
			</View>
		);
	}

	// Fork: a suggestion in emoji mode
	if (item.type === ItemType.EMOJI) {
		return (
			<TouchableOpacity
				testID={`search-row-${index}`}
				onPress={() => {
					store.ui.setSelectedIndex(index);
					store.keystroke.simulateEnter();
				}}
			>
				<View
					className={clsx("flex-1 flex-row items-center px-3 h-12 rounded-xl", {
						"bg-accent": isActive,
					})}
				>
					<Text className="text-2xl">{item.icon}</Text>
					<Text className={clsx("ml-3 text", { "text-white": isActive })}>
						{item.name}
					</Text>
					<Text
						numberOfLines={1}
						className={clsx("ml-3 flex-1 darker-text text-sm", {
							"text-white dark:text-neutral-200": isActive,
						})}
					>
						{item.subName}
					</Text>
				</View>
			</TouchableOpacity>
		);
	}

	return (
		<TouchableOpacity
			testID={`search-row-${index}`}
			onPress={() => {
				store.ui.setSelectedIndex(index);
				store.keystroke.simulateEnter();
			}}
		>
			<View
				className={clsx("flex-1 flex-row items-center px-3 h-12 rounded-xl", {
					"bg-accent": isActive,
				})}
			>
				{item.isRunning && (
					<View
						className={clsx(
							"absolute bottom-1 left-[19px] h-[3px] w-[3px] rounded-full bg-neutral-600 dark:bg-neutral-400",
						)}
					/>
				)}
				{!!item.url && item.type !== ItemType.BOOKMARK && (
					<FileIcon url={item.url} className={"w-6 h-6"} />
				)}
				{item.type !== ItemType.CUSTOM && !!item.icon && (
					<Text>{item.icon}</Text>
				)}
				{item.type === ItemType.CUSTOM && !!item.icon && (
					<View className="w-6 h-6 rounded items-center justify-center bg-white dark:bg-black">
						<Image
							// @ts-expect-error
							source={Icons[item.icon]}
							style={{
								tintColor: item.color,
								height: 16,
								width: 16,
							}}
						/>
					</View>
				)}
				{!!item.iconImage && (
					<Image
						source={item.iconImage}
						className="w-6 h-6"
						resizeMode="contain"
					/>
				)}

				{item.type === ItemType.BOOKMARK && !!item.url && (
					<Favicon icon={item.favicon} fallback={item.faviconFallback} />
				)}

				{(Platform.OS === "macos" || Platform.OS === "ios") &&
					!!item.IconComponent && <item.IconComponent />}
				<Text
					numberOfLines={1}
					className={clsx("ml-3 text max-w-xl", {
						"text-white": isActive,
					})}
				>
					{displayName}
				</Text>

				<View className="flex-1" />

				{item.type === ItemType.BOOKMARK && (
					<Text
						className={clsx("darker-text text-xs", {
							"text-white dark:text-neutral-200": isActive,
						})}
					>
						Browser Bookmark
					</Text>
				)}
				{item.type === ItemType.USER_SCRIPT && (
					<Text
						className={clsx("darker-text text-xs", {
							"text-white dark:text-neutral-200": isActive,
						})}
					>
						Script
					</Text>
				)}

				{item.type === ItemType.CUSTOM && (
					<Text
						className={clsx("darker-text text-xs", {
							"text-white dark:text-neutral-200": isActive,
						})}
					>
						Custom
					</Text>
				)}

				{!!item.subName && (
					<Text
						className={clsx("darker-text text-xs", {
							"text-white dark:text-white": isActive,
						})}
					>
						{item.subName}
					</Text>
				)}

				{!!store.ui.shortcuts[item.id] && (
					<View className="flex-row gap-1 items-center">
						{renderToKeys(store.ui.shortcuts[item.id])}
					</View>
				)}
				{item.type === ItemType.BOOKMARK && !!item.bookmarkFolder && (
					<Text className="flex-row gap-1 items-center">{`${item.bookmarkFolder.substring(
						0,
						16,
					)}${item.bookmarkFolder.length > 16 ? "..." : ""}`}</Text>
				)}
			</View>
		</TouchableOpacity>
	);
});

// Fork: without results, a row offers the web search that Enter runs.
const EmptyComponent = observer(() => {
	const store = useStore();
	if (store.ui.isEmojiMode) {
		return (
			<View className="px-3 h-12 justify-center" testID="search-row-0">
				<Text className="darker-text">{`No emoji for '${store.ui.query}'`}</Text>
			</View>
		);
	}
	return <ItemRow item={store.ui.webSearchItem} index={0} />;
});

// Fork: what Enter does in emoji mode. Margins, not empty spacers: see the footer.
const EmojiHints = () => (
	<>
		<Text className="text-xs darker-text mr-1">Copy Shortcode</Text>
		<Key symbol={"⌥"} />
		<Key symbol={"⏎"} />
		<Text className="text-xs darker-text ml-5 mr-1">Copy</Text>
		<Key symbol={"⌘"} />
		<Key symbol={"⏎"} />
		<Text className="text-xs ml-5 mr-1 font-semibold">Paste</Text>
		<Key symbol={"⏎"} primary />
	</>
);

export const SearchWidget: FC = observer(() => {
	const store = useStore();
	const focused = store.ui.focusedWidget === Widget.SEARCH;
	const selectedIndex = store.ui.selectedIndex;
	const listRef = useRef<LegendListRef | null>(null);
	const items = store.ui.searchItems;
	const isEmojiMode = store.ui.isEmojiMode; // Fork

	useEffect(() => {
		if (focused && items.length && selectedIndex < items.length) {
			listRef.current?.scrollToIndex({
				index: selectedIndex,
				viewOffset: 80,
			});
		}
	}, [focused, selectedIndex, items]);

	return (
		<View
			className={clsx({
				"flex-1": !!store.ui.query,
			})}
		>
			<View className="flex-row items-center gap-2 px-3">
				<MainInput className="flex-1" hideIcon testID="search-input" />
			</View>

			{!!store.ui.query && (
				<>
					<LoadingBar />
					<LegendList
						style={STYLES.list}
						contentContainerStyle={STYLES.contentContainer}
						ref={listRef}
						data={items}
						// Fork: an item keeps its identity between searches, and the list only draws a
						// row again for a new item or new extraData: without this a moved row keeps
						// its old index (two rows selected, a click runs another item).
						extraData={items}
						keyExtractor={(item) => item.id}
						renderItem={ItemRow}
						showsVerticalScrollIndicator={false}
						ListEmptyComponent={EmptyComponent}
						recycleItems
						maintainVisibleContentPosition={false}
					/>

					<View
						className="py-2 px-4 flex-row items-center justify-end gap-1 subBg border-t border-color"
						testID="search-footer"
					>
						{store.ui.currentItem?.type === ItemType.CUSTOM && (
							<>
								<Text className="text-xs darker-text mr-1">Edit</Text>
								<Key symbol={"⌘"} />
								<Key symbol={"E"} />
								<View className="mx-2" />
								<Text className="text-xs darker-text mr-1">Delete</Text>
								<Key symbol={"⇧"} />
								<Key symbol={"⌫"} />
								<View className="mx-2" />
							</>
						)}
						{isEmojiMode && <EmojiHints />}
						{!isEmojiMode && (
							<>
								<Text className="text-xs darker-text mr-1">Translate</Text>
								<Key symbol={"⇧"} />
								<Key symbol={"⏎"} />
							</>
						)}
						{/* Fork: without results Enter runs the web-search row. (Margins from here on, not
						    empty spacers: a recycled one can show a speck of its old background.) */}
						{!items.length && !isEmojiMode && (
							<>
								<Text className="text-xs ml-5 mr-1 font-semibold">Search</Text>
								<Key symbol={"⏎"} primary />
							</>
						)}
						{!!items.length && !isEmojiMode && (
							<>
								<Text className="text-xs darker-text ml-5 mr-1">
									Browser Search
								</Text>
								<Key symbol={"⌘"} />
								<Key symbol={"⏎"} />
								<Text
									className={clsx("text-xs ml-5 mr-1", {
										"font-semibold": !!items.length,
									})}
								>
									Select
								</Text>
								<Key symbol={"⏎"} primary />
							</>
						)}
					</View>
				</>
			)}
		</View>
	);
});

const STYLES = StyleSheet.create({
	list: {
		flex: 1,
		marginTop: 4,
	},
	contentContainer: {
		flexGrow: 1,
		paddingHorizontal: 8,
		paddingVertical: 8,
	},
});
