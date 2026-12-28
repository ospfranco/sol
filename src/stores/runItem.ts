import { type Item, ItemType } from "lib/item";
import { solNative } from "lib/SolNative";
import { Linking } from "react-native";

/**
 * Does what an item is for, chosen in the search or by its global shortcut. The caller has recorded
 * that and hidden Sol, if it must. `isMeta`: with ⌘, for the items that do something else then.
 */
export async function runItem(item: Item, isMeta = false) {
	if (isMeta && item.metaCallback) {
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

	if (item.type !== ItemType.CUSTOM || !item.text) return;

	if (item.isApplescript) {
		solNative.executeAppleScript(item.text);
		return;
	}
	try {
		const canOpenURL = await Linking.canOpenURL(item.text);
		if (canOpenURL) {
			await Linking.openURL(item.text);
		} else {
			solNative.showToast(`Could not open URL: ${item.text}`, "error");
		}
	} catch (_e) {
		solNative.showToast(`Could not open URL: ${item.text}`, "error");
	}
}
