/** Where the string that starts at `start` ends: the index after its closing quote. */
function endOfString(json: string, start: number) {
	let index = start + 1;
	while (json[index] !== '"') index += json[index] === "\\" ? 2 : 1;
	return index + 1;
}

/**
 * The JSON text with two spaces of indentation, as `JSON.stringify` lays it out; throws when it
 * isn't valid JSON. Only the whitespace changes: written again from its parsed value, 1.10 would
 * become 1.1, and a long number would lose digits.
 */
export function formatJson(text: string): string {
	JSON.parse(text); // so the rest can count on valid JSON

	const output: string[] = [];
	let depth = 0;
	let justOpened = false; // no line break yet: an empty {} or [] stays on one line
	const newLine = () => output.push("\n", "  ".repeat(depth));

	for (let index = 0; index < text.length; index++) {
		const char = text[index];
		if (/\s/.test(char)) continue;

		if (char === "}" || char === "]") {
			depth--;
			if (!justOpened) newLine();
			justOpened = false;
			output.push(char);
			continue;
		}

		if (justOpened) newLine();
		justOpened = false;

		if (char === '"') {
			const end = endOfString(text, index);
			output.push(text.slice(index, end));
			index = end - 1;
		} else if (char === "{" || char === "[") {
			output.push(char);
			depth++;
			justOpened = true;
		} else if (char === ",") {
			output.push(char);
			newLine();
		} else {
			output.push(char === ":" ? ": " : char);
		}
	}

	return output.join("");
}
