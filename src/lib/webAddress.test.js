import { describe, expect, test } from "bun:test";
import { isWebAddress, toUrl } from "./webAddress";

describe("isWebAddress", () => {
	for (const address of [
		"example.com",
		"EXAMPLE.COM",
		"www.example.co.uk",
		"example.com.",
		"my-site.example.com",
		"a--b.example.com",
		"1password.com",
		"münchen.de",
		"例え.テスト",
		"example.com/path?q=1#top",
		"example.com?q=1",
		"example.com#top",
		"example.com/a:b@c",
		"example.com:8080",
		"example.com:8080/path",
		"user@example.com",
		"user:secret@example.com:8080/path",
		"a@b@example.com",
		"8.8.8.8",
		"8.8.8.8:53",
		"user@8.8.8.8/path",
		"172.15.0.1",
		"172.32.0.1",
		"223.255.255.254",
		"https://example.com",
		"https://example.com/path?next=https://other.example",
		"HTTPS://example.com",
		"http://example.com:8080",
		"http://user@example.com",
		"https://8.8.8.8",
	]) {
		test(`${address} is one`, () => expect(isWebAddress(address)).toBe(true));
	}

	for (const text of [
		"",
		"example",
		"example.c",
		"example.c0m",
		"example..com",
		".example.com",
		"-example.com",
		"example-.com",
		"exa_mple.com",
		"example.com page",
		" example.com",
		"example.com/a b",
		"example.com\n",
		"example.com:8",
		"example.com:123456",
		"example.com:80a",
		"example.com:",
		"@example.com",
		"user@",
		"user@example",
		"3.14",
		"1.2.3",
		"0.8.8.8",
		"224.0.0.1",
		"8.8.8.0",
		"8.8.8.255",
		"8.8.256.8",
		"8.8.8.8.8",
		// Private and local networks
		"10.0.0.1",
		"127.0.0.1",
		"169.254.1.1",
		"192.168.1.1",
		"172.16.0.1",
		"172.31.255.1",
		"http://192.168.1.1",
		"https://",
		"https://example",
		"https:example.com",
		"ftp://example.com",
	]) {
		test(`${JSON.stringify(text)} is none`, () =>
			expect(isWebAddress(text)).toBe(false));
	}

	// With the regular expression used before, these took seconds at under a hundred characters.
	const long = (start, part, end) =>
		start + part.repeat(20_000 / part.length) + end;
	for (const [name, text] of [
		["words with dots", long("", "this.is.a.long.sentence.", "words_x")],
		["zeros with dots", long("0.", "00.", "")],
		["letters", long("", "a", "_")],
		["hyphens", long("a", "-", "_")],
		["at signs", long("", "@", "")],
		["user parts", long("", "a@", "_")],
		["hosts with a user part", long("", "a.example@", "_")],
		["slashes and at signs", long("", "/@", "_")],
		["ports", long("example.com", ":80", "")],
	]) {
		test(`20,000 characters of ${name} are told apart at once`, () => {
			const start = performance.now();
			expect(isWebAddress(text)).toBe(false);
			expect(performance.now() - start).toBeLessThan(500);
		});
	}
});

describe("toUrl", () => {
	for (const [address, url] of [
		["example.com", "https://example.com"],
		["user@example.com:8080/path", "https://user@example.com:8080/path"],
		["https://example.com", "https://example.com"],
		["http://example.com", "http://example.com"],
		["HTTP://example.com", "HTTP://example.com"],
	]) {
		test(`${address} opens ${url}`, () => expect(toUrl(address)).toBe(url));
	}
});
