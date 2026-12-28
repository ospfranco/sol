import { describe, expect, test } from "bun:test";
import { fillInQuickLink } from "./quickLink";

const fields = {
	name: "Wiki",
	text: "https://wiki.example.com",
	icon: "Star",
	color: "#5e6ad2",
};

describe("fillInQuickLink", () => {
	test("keeps what the form doesn't show", () => {
		const item = {
			id: "1",
			type: "CUSTOM",
			name: "Old",
			text: 'say "hi"',
			icon: "Apple",
			color: "#ffffff",
			alias: "w",
			isApplescript: true,
		};
		expect(fillInQuickLink(item, { ...fields, text: 'say "ho"' })).toEqual({
			id: "1",
			type: "CUSTOM",
			name: "Wiki",
			text: 'say "ho"',
			icon: "Star",
			color: "#5e6ad2",
			alias: "w",
			isApplescript: true,
		});
	});

	for (const [name, empty] of [
		["name", { name: "" }],
		["name of spaces", { name: "  " }],
		["link", { text: "" }],
		["link of spaces", { text: " \n" }],
	]) {
		test(`accepts no empty ${name}`, () => {
			expect(fillInQuickLink({ id: "1" }, { ...fields, ...empty })).toBeNull();
		});
	}
});
