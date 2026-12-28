import { ItemType, Widget } from "lib/item";
import { getSearchUrl, isValidCustomSearchEngineUrl } from "lib/searchEngines";
import { solNative } from "lib/SolNative";
import { makeAutoObservable } from "mobx";
import { Clipboard, type EmitterSubscription, Linking } from "react-native";
import type { IRootStore } from "store";
import { EMOJI_ROW_SIZE } from "./emoji.store";
import { formatTemporaryResultForClipboard } from "./ui.store.helpers";

let keyDownListener: EmitterSubscription | undefined;
let keyUpListener: EmitterSubscription | undefined;

export type KeystrokeStore = ReturnType<typeof createKeystrokeStore>;

export const createKeystrokeStore = (root: IRootStore) => {
	// Escape closed a question and hasn't been pressed anew since
	let escapeClosedQuestion = false;

	const store = makeAutoObservable({
		commandPressed: false,
		controlPressed: false,

		simulateEnter: () => {
			// A click on a row runs it; it never answers the question of the click before.
			if (root.ui.confirmDialogShown) return;
			store.keyDown({ keyCode: 36, meta: false, shift: false });
		},
		keyDown: async ({
			keyCode,
			meta,
			shift,
			alt,
			repeat,
		}: {
			keyCode: number;
			meta: boolean;
			shift: boolean;
			alt?: boolean; // Fork
			repeat?: boolean; // the key is held down
		}) => {
			// Only Enter and Escape answer a question; what is behind it stays as it is.
			if (
				root.ui.confirmDialogShown &&
				![36, 53, 55, 59].includes(keyCode) // Enter, Escape, ⌘ and ⌃
			) {
				return;
			}

			switch (keyCode) {
				// "j" / "n" keys - simulate a down key press
				case 38:
				case 45: {
					if (store.controlPressed) {
						store.keyDown({ keyCode: 125, meta: false, shift: false });
					}
					break;
				}
				// "k" / "p" keys - simulate an up key press
				case 40:
				case 35: {
					if (store.controlPressed) {
						store.keyDown({ keyCode: 126, meta: false, shift: false });
					}
					break;
				}
				// delete key
				case 51: {
					const item = root.ui.selectedQuickLink;
					if (shift && item) {
						root.ui.confirm(`Delete "${item.name}"`, () => {
							root.ui.deleteCustomItem(item.id);
							// The last row may be gone
							root.ui.setSelectedIndex(
								Math.min(
									root.ui.selectedIndex,
									Math.max(0, root.ui.searchItems.length - 1),
								),
							);
						});
					}
					break;
				}
				// "e" key
				case 14: {
					const item = root.ui.selectedQuickLink;
					if (meta && item) root.ui.openQuickLinkForm(item);
					break;
				}

				// enter key
				case 36: {
					// Holding the Enter that asked must not answer too, nor the one that answered run what
					// is behind the question.
					if (repeat) return;

					if (root.ui.confirmDialogShown) {
						root.ui.executeConfirmCallback();
						return;
					}

					root.ui.setHistoryPointer(0);
					switch (root.ui.focusedWidget) {
						case Widget.EMOJIS: {
							// Fork: ⌘ and ⌥ copy
							root.emoji.insert(root.ui.selectedIndex, { meta, alt });
							break;
						}

						case Widget.ONBOARDING: {
							switch (root.ui.onboardingStep) {
								case "v1_start": {
									root.ui.onboardingStep = "v1_shortcut";
									break;
								}

								case "v1_shortcut": {
									if (shift) {
										root.ui.openKeyboardSettings();
										return;
									}

									root.ui.onboardingStep = "v1_quick_actions";
									break;
								}

								case "v1_quick_actions": {
									root.ui.onboardingStep = "v1_completed";
									break;
								}
							}
							break;
						}

						case Widget.TRANSLATION: {
							if (root.ui.translationFailed) {
								if (root.ui.query) root.ui.translateQuery();
							} else if (root.ui.selectedTranslation) {
								Clipboard.setString(root.ui.selectedTranslation);
								solNative.hideWindow();
								root.ui.translationResults = [];
							}
							break;
						}

						case Widget.SEARCH: {
							// Fork: in emoji mode every Enter is about the selected emoji, if any
							if (root.ui.isEmojiMode) {
								const emoji = root.emoji.suggestions[root.ui.selectedIndex];
								if (emoji) {
									root.ui.addToHistory(root.ui.query);
									root.emoji.run(emoji, { meta, alt });
								}
								return;
							}

							// Fork: Enter asks for nothing itself; the Access page does (PermissionsBar).
							if (!root.ui.query && root.ui.isMissingAccess) {
								root.ui.showAccess();
								return;
							}

							if (!root.ui.query) {
								if (!root.ui.hasDismissedGettingStarted) {
									Linking.openURL(
										"https://sol.ospfranco.com/getting_started",
									).catch((e) => {
										solNative.showToast(
											`Could not open URL: https://sol.ospfranco.com/getting_started, error: ${e}`,
											"error",
										);
									});
									solNative.hideWindow();
									root.ui.setHasDismissedGettingStarted(true);
									return;
								}

								return;
							}

							//    ____  _    _ ______ _______     __  ______ _   _ _______ ______ _____  ______ _____
							//   / __ \| |  | |  ____|  __ \ \   / / |  ____| \ | |__   __|  ____|  __ \|  ____|  __ \
							//  | |  | | |  | | |__  | |__) \ \_/ /  | |__  |  \| |  | |  | |__  | |__) | |__  | |  | |
							//  | |  | | |  | |  __| |  _  / \   /   |  __| | . ` |  | |  |  __| |  _  /|  __| | |  | |
							//  | |__| | |__| | |____| | \ \  | |    | |____| |\  |  | |  | |____| | \ \| |____| |__| |
							//   \___\_\\____/|______|_|  \_\ |_|    |______|_| \_|  |_|  |______|_|  \_\______|_____/

							root.ui.addToHistory(root.ui.query);

							if (shift) {
								root.ui.translateQuery();
								return;
							}

							// If there are no visible items, or if the query is a meta (⌘ is pressed) query, open a browser search
							if (!root.ui.searchItems.length || meta) {
								if (
									root.ui.searchEngine === "custom" &&
									!isValidCustomSearchEngineUrl(root.ui.customSearchUrl)
								) {
									solNative.showToast(
										`Invalid search URL. Please ensure the URL is a valid search engine URL and includes a query parameter. Example: https://google.com/search?q=%s`,
										"error",
									);
								} else {
									Linking.openURL(
										getSearchUrl(
											root.ui.searchEngine,
											root.ui.query,
											root.ui.customSearchUrl,
										),
									).catch((e) => {
										solNative.showToast(
											`Could not open URL: ${root.ui.query}, error: ${e}`,
											"error",
										);
									});
								}

								solNative.hideWindow();
								return;
							}

							const item = root.ui.searchItems[root.ui.selectedIndex];

							if (item == null) {
								return;
							}

							if (
								item.type === ItemType.TEMPORARY_RESULT &&
								root.ui.temporaryResult
							) {
								Clipboard.setString(
									formatTemporaryResultForClipboard(root.ui.temporaryResult),
								);
								solNative.showToast("Copied to clipboard", "success");
								solNative.hideWindow();
								return;
							}

							root.ui.recordItemSelection(item);

							// close window
							if (!item.preventClose) {
								solNative.hideWindow();
							}

							if (store.commandPressed && item.metaCallback) {
								item.metaCallback();
								return;
							}

							if (item.callback) {
								item.callback();
								return;
							}

							if (item.url) {
								solNative.openFile(item.url);
								return;
							}

							if (item.type === ItemType.CUSTOM) {
								if (!item.text) {
									return;
								}

								if (item.isApplescript) {
									solNative.executeAppleScript(item.text);
								} else {
									try {
										const canOpenURL = await Linking.canOpenURL(item.text);
										if (canOpenURL) {
											await Linking.openURL(item.text);
										} else {
											solNative.showToast(
												`Could not open URL: ${item.text}`,
												"error",
											);
										}
									} catch (e) {
										solNative.showToast(
											`Could not open URL: ${item.text}`,
											"error",
										);
									}
								}
							}

							break;
						}
					}
					break;
				}

				// esc key
				case 53: {
					if (root.ui.confirmDialogShown) {
						root.ui.closeConfirm();
						escapeClosedQuestion = true;
						return;
					}
					// Holding that Escape must not close what is behind the question too.
					if (repeat && escapeClosedQuestion) return;
					escapeClosedQuestion = false;

					switch (root.ui.focusedWidget) {
						case Widget.SEARCH:
						case Widget.EMOJIS:
						case Widget.GOOGLE_MAP:
							solNative.hideWindow();
							break;

						case Widget.CREATE_ITEM:
							root.ui.closeQuickLinkForm();
							return;

						default:
							root.ui.setQuery("");
							break;
					}

					// Fork: the search field that now appears must not show the old text: onHide may
					// only clear it after Sol is shown again. A calculator result stays, as there.
					if (
						root.ui.focusedWidget !== Widget.SEARCH &&
						root.ui.temporaryResult == null
					) {
						root.ui.setQuery("");
					}
					root.ui.focusWidget(Widget.SEARCH);
					break;
				}

				// left key
				case 123: {
					switch (root.ui.focusedWidget) {
						case Widget.TRANSLATION: {
							root.ui.selectedIndex = Math.max(0, root.ui.selectedIndex - 1);
							break;
						}

						case Widget.EMOJIS: {
							if (root.emoji.emojis.length === 0) {
								return;
							}

							const totalSize =
								(root.emoji.emojis.length - 1) * EMOJI_ROW_SIZE +
								root.emoji.emojis[root.emoji.emojis.length - 1].length;

							if (root.ui.selectedIndex === 0) {
								if (root.emoji.emojis.length > EMOJI_ROW_SIZE - 1) {
									root.ui.selectedIndex = EMOJI_ROW_SIZE - 1;
								} else {
									root.ui.selectedIndex = totalSize - 1;
								}
							} else {
								root.ui.selectedIndex = root.ui.selectedIndex - 1;
							}

							break;
						}
					}
					break;
				}

				// right key
				case 124: {
					switch (root.ui.focusedWidget) {
						case Widget.TRANSLATION: {
							// The cards shown: a language can be added meanwhile
							const count = root.ui.translationResults.length;
							if (count > 0) {
								root.ui.selectedIndex = (root.ui.selectedIndex + 1) % count;
							}
							break;
						}

						case Widget.EMOJIS: {
							if (root.emoji.emojis.length === 0) {
								return;
							}

							const totalSize =
								(root.emoji.emojis.length - 1) * EMOJI_ROW_SIZE +
								root.emoji.emojis[root.emoji.emojis.length - 1].length;

							if (root.ui.selectedIndex + 1 === totalSize) {
								root.ui.selectedIndex = 0;
							} else {
								root.ui.selectedIndex += 1;
							}
							break;
						}
					}
					break;
				}

				// up key
				case 126: {
					switch (root.ui.focusedWidget) {
						case Widget.EMOJIS:
							root.ui.selectedIndex = Math.max(
								root.ui.selectedIndex - EMOJI_ROW_SIZE,
								0,
							);
							break;

						case Widget.ONBOARDING:
							root.ui.selectedIndex = Math.max(0, root.ui.selectedIndex - 1);

							if (root.ui.selectedIndex === 0) {
								root.ui.setGlobalShortcut("option");
							} else if (root.ui.selectedIndex === 1) {
								root.ui.setGlobalShortcut("control");
							} else {
								root.ui.setGlobalShortcut("command");
							}
							break;

						default:
							if (
								root.ui.focusedWidget === Widget.SEARCH &&
								root.ui.selectedIndex === 0 &&
								root.ui.history.length > 0 &&
								// Fork: never over typed text; again Up goes on to older queries
								(root.ui.query === "" ||
									root.ui.query === root.ui.recalledQuery)
							) {
								// Fork: from an emptied field, the last query again
								if (root.ui.query !== root.ui.recalledQuery) {
									root.ui.historyPointer = 0;
								}
								root.ui.setQuery(
									root.ui.history[
										root.ui.history.length - 1 - root.ui.historyPointer
									],
								);
								root.ui.recalledQuery = root.ui.query; // Fork

								root.ui.setHistoryPointer(
									Math.min(root.ui.history.length, root.ui.historyPointer + 1),
								);
								return;
							}

							root.ui.selectedIndex = Math.max(0, root.ui.selectedIndex - 1);
							break;
					}
					break;
				}

				// down key
				case 125: {
					switch (root.ui.focusedWidget) {
						case Widget.ONBOARDING:
							root.ui.selectedIndex = Math.min(2, root.ui.selectedIndex + 1);

							if (root.ui.selectedIndex === 0) {
								root.ui.setGlobalShortcut("option");
							} else if (root.ui.selectedIndex === 1) {
								root.ui.setGlobalShortcut("control");
							} else {
								root.ui.setGlobalShortcut("command");
							}
							break;

						case Widget.EMOJIS: {
							const rowIndex = Math.floor(
								root.ui.selectedIndex / EMOJI_ROW_SIZE,
							);
							const columnIndex = root.ui.selectedIndex % EMOJI_ROW_SIZE;

							if (
								rowIndex + 1 < root.emoji.emojis.length &&
								columnIndex < root.emoji.emojis[rowIndex + 1].length
							) {
								root.ui.selectedIndex = root.ui.selectedIndex + EMOJI_ROW_SIZE;
							} else {
								root.ui.selectedIndex = columnIndex;
							}
							break;
						}

						case Widget.SEARCH: {
							// Fork: without results the web-search row stays selected.
							if (!root.ui.searchItems.length) break;
							root.ui.selectedIndex = Math.min(
								root.ui.searchItems.length - 1,
								root.ui.selectedIndex + 1,
							);
							break;
						}

						case Widget.TRANSLATION: {
							// The cards shown: a language can be added meanwhile
							const count = root.ui.translationResults.length;
							if (count > 0) {
								root.ui.selectedIndex = (root.ui.selectedIndex + 1) % count;
							}
							break;
						}
					}
					break;
				}

				// "1"
				// case 18: {
				//   if (meta) {
				//     if (root.ui.query) {
				//       Linking.openURL(`https://google.com/search?q=${root.ui.query}`)
				//       root.ui.query = ''
				//     }
				//   }
				//   break
				// }

				// // "2"
				// case 19: {
				//   if (meta) {
				//     if (root.ui.query) {
				//       root.ui.translateQuery()
				//     }
				//   }
				//   break
				// }

				// // "3"
				// case 20: {
				//   if (meta) {
				//     if (root.ui.query) {
				//       root.ui.focusedWidget = Widget.GOOGLE_MAP
				//     } else {
				//       root.ui.runFavorite(2)
				//     }
				//   }
				//   break
				// }

				// "4"
				// case 21: {
				//   if (meta) {
				//     root.ui.runFavorite(3)
				//   }
				//   break
				// }

				// // "5"
				// case 23: {
				//   if (meta) {
				//     root.ui.runFavorite(4)
				//   }
				//   break
				// }

				// meta key
				case 55: {
					store.commandPressed = true;
					break;
				}

				// control key
				case 59: {
					store.controlPressed = true;
					break;
				}
			}
		},
		keyUp: async ({
			keyCode,
		}: {
			key: string;
			keyCode: number;
			meta: boolean;
		}) => {
			switch (keyCode) {
				case 55:
					store.commandPressed = false;
					break;

				case 59: {
					store.controlPressed = false;
					break;
				}

				default:
					break;
			}
		},
		cleanUp: () => {
			keyDownListener?.remove();
			keyUpListener?.remove();
		},
	});

	keyDownListener = solNative.addListener("keyDown", store.keyDown);
	keyUpListener = solNative.addListener("keyUp", store.keyUp);

	return store;
};
