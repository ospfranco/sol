import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { parseTranslation, translate } from "./translator";

/** An answer as Google Translate sends it, with `translation` where the translation is. */
function answer(translation) {
	const inner = JSON.stringify([null, [[translation], null, null, "nl"], "nl"]);
	const first = `\n${JSON.stringify([["wrb.fr", "MkEWBc", inner, null, "generic"]])}\n`;
	return `)]}'\n\n${first.length}${first}25\n[["e",4,null,null,237]]\n`;
}
const sentences = (...texts) => [
	"",
	null,
	null,
	null,
	null,
	texts.map((text) => [text]),
];

describe("parseTranslation", () => {
	test("joins the sentences", () => {
		expect(parseTranslation(answer(sentences("One. ", null, "Two.")))).toBe(
			"One. Two.",
		);
	});

	test("takes the text itself when there are no sentences, as for a link", () => {
		expect(parseTranslation(answer(["https://example.com"]))).toBe(
			"https://example.com",
		);
	});

	for (const [name, response] of [
		["nothing", ""],
		["a web page", "<html>Sorry</html>"],
		["an error", `)]}'\n\n32[["wrb.fr","MkEWBc",null,null,1]]`],
		["no text", answer(sentences(""))],
		["no translation", answer([])],
	]) {
		test(`throws for an answer with ${name}`, () => {
			expect(() => parseTranslation(response)).toThrow();
		});
	}
});

describe("translate", () => {
	let fetchSpy;
	afterEach(() => fetchSpy.mockRestore());

	/** Never the real service: `respond` gets each request. */
	const serve = (respond) => {
		fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
			async (url, init) => respond(url, init),
		);
	};
	const page = '<script>{"FdrFJe":"-123","cfb2h":"boq_1"}</script>';

	test("asks for every language, in order", async () => {
		serve((_url, init) => {
			if (!init?.body) return new Response(page);
			const [[[, request]]] = JSON.parse(
				new URLSearchParams(init.body).get("f.req"),
			);
			const [[text, from, to]] = JSON.parse(request);
			return new Response(answer(sentences(`${text} ${from}-${to}`)));
		});
		expect(await translate("één & twee", ["en", "de", "fr"])).toEqual([
			"één & twee auto-en",
			"één & twee auto-de",
			"één & twee auto-fr",
		]);
		const [url] = fetchSpy.mock.calls.at(-1);
		expect(url).toStartWith(
			"https://translate.google.com/_/TranslateWebserverUi/data/batchexecute?",
		);
		expect(url).toContain("f.sid=-123&bl=boq_1&");
	});

	test("fails without a network", async () => {
		serve(() => {
			throw new TypeError("Network request failed");
		});
		await expect(translate("hallo", ["en"])).rejects.toThrow();
	});

	test("fails when one of the languages fails", async () => {
		serve((_url, init) => {
			if (!init?.body) return new Response(page);
			return init.body.includes("%22de%5C")
				? new Response("Too many requests", { status: 429 })
				: new Response(answer(sentences("hello")));
		});
		await expect(translate("hallo", ["en", "de"])).rejects.toThrow();
	});

	test("stops waiting after the time limit, and ends the request", async () => {
		let signal;
		serve((_url, init) => {
			signal = init.signal;
			return new Promise(() => {});
		});
		await expect(translate("hallo", ["en"], 10)).rejects.toThrow("10 ms");
		expect(signal.aborted).toBe(true);
	});
});
