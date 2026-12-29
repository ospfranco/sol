import { expect, test } from "bun:test";
import { ItemType } from "./item";
import { itemKind } from "./itemKind";

const kindOf = (type) => itemKind({ id: "x", name: "x", type });

for (const [type, kind] of [
	[ItemType.APPLICATION, "Application"],
	[ItemType.CONFIGURATION, "Command"],
	[ItemType.PREFERENCE_PANE, "System Settings"],
	[ItemType.CUSTOM, "Quick Link"],
	[ItemType.USER_SCRIPT, "Script"],
	[ItemType.BOOKMARK, "Browser Bookmark"],
]) {
	test(`a row calls ${type} "${kind}"`, () => {
		expect(kindOf(type)).toBe(kind);
	});
}

test("an answer and an emoji have no kind: they say what they are themselves", () => {
	expect(kindOf(ItemType.TEMPORARY_RESULT)).toBeUndefined();
	expect(kindOf(ItemType.EMOJI)).toBeUndefined();
});

test("the rows that open the browser are no commands", () => {
	for (const id of ["open_url", "web_search"]) {
		expect(itemKind({ id, name: id, type: ItemType.CONFIGURATION })).toBe("Web");
	}
});
