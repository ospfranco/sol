import { expect, test } from "bun:test";
import { filterOptions } from "./filterOptions";

const options = ["None", "Chinese (Simplified)", "Dutch", "Danish"].map(
	(label) => ({ label, value: label }),
);

for (const [query, labels] of [
	["", ["None", "Chinese (Simplified)", "Dutch", "Danish"]],
	["  ", ["None", "Chinese (Simplified)", "Dutch", "Danish"]],
	["dutch", ["Dutch"]],
	["ISH", ["Danish"]],
	["(simp", ["Chinese (Simplified)"]],
	[" d", ["Chinese (Simplified)", "Dutch", "Danish"]],
	["dutsh", []],
]) {
	test(`"${query}" leaves ${labels.join(", ") || "nothing"}`, () => {
		expect(filterOptions(options, query).map(({ label }) => label)).toEqual(
			labels,
		);
	});
}
