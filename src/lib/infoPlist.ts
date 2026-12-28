const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
};

/** The text of an XML string: with its entities (`&amp;`, `&#233;`, `&#xE9;`) read. */
function decode(text: string): string {
	return text.replace(
		/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi,
		(entity, hex, decimal, name) => {
			if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));
			if (decimal) return String.fromCodePoint(Number.parseInt(decimal, 10));
			return ENTITIES[name] ?? entity;
		},
	);
}

/**
 * A string from an XML Info.plist, by its key. Undefined if it isn't there, isn't a string, or the
 * file is a binary plist.
 */
export function readInfoPlistString(
	content: string,
	key: string,
): string | undefined {
	const xml = content.replace(/<!--[\s\S]*?-->/g, "");
	const value = xml.match(
		new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`),
	)?.[1];
	return value === undefined ? undefined : decode(value);
}
