import { describe, expect, test } from "bun:test";
import { readInfoPlistString } from "./infoPlist";

const plist = (body) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleName</key>
	<string>Other</string>
	${body}
</dict>
</plist>`;
const displayName = (body) =>
	readInfoPlistString(plist(body), "CFBundleDisplayName");

describe("readInfoPlistString", () => {
	test("reads the string of its key", () => {
		expect(
			displayName("<key>CFBundleDisplayName</key>\n\t<string>Java</string>"),
		).toBe("Java");
	});

	test("reads entities", () => {
		expect(
			displayName(
				"<key>CFBundleDisplayName</key><string>Users &amp; Groups &#233;&#xE9; &lt;1&gt;</string>",
			),
		).toBe("Users & Groups éé <1>");
	});

	test("leaves out comments", () => {
		expect(
			displayName(
				"<!-- <key>CFBundleDisplayName</key><string>Old</string> --><key>CFBundleDisplayName</key><!-- x --><string>New</string>",
			),
		).toBe("New");
	});

	test("is undefined without the key, for another type and for a binary plist", () => {
		expect(displayName("")).toBeUndefined();
		expect(
			displayName("<key>CFBundleDisplayName</key><integer>1</integer>"),
		).toBeUndefined();
		expect(
			readInfoPlistString("bplist00\u0001", "CFBundleDisplayName"),
		).toBeUndefined();
	});
});
