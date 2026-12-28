// Google Translate, through the requests its own web page makes.

const SERVICE = "https://translate.google.com";
const TIME_LIMIT_MS = 10_000;

async function request(url: string, init: RequestInit) {
	const response = await fetch(url, init);
	if (!response.ok) {
		throw new Error(`Google Translate answered ${response.status}`);
	}
	return response.text();
}

/** The value of `key` in the data the web page holds. */
function extract(key: string, page: string) {
	return new RegExp(`"${key}":"(.*?)"`).exec(page)?.[1] ?? "";
}

/** The translation in an answer of the service; throws when there is none. */
export function parseTranslation(answer: string): string {
	const body = answer.slice(6); // after )]}' and an empty line
	// The length of the first part, then that part
	const length = /^\d+/.exec(body)?.[0] ?? "";
	const part = body.slice(length.length, length.length + Number(length));
	const translation = JSON.parse(JSON.parse(part)[0][2])[1][0][0];

	// Per sentence, or only a text: for a link, for example
	const sentences: [string | null][] | undefined = translation[5];
	const text = sentences
		? sentences.map(([sentence]) => sentence ?? "").join("")
		: translation[0];
	if (!text) throw new Error("Google Translate sent no translation");
	return text;
}

async function requestTranslations(
	text: string,
	languages: string[],
	signal: AbortSignal,
) {
	const page = await request(SERVICE, { signal });
	const session = `f.sid=${extract("FdrFJe", page)}&bl=${extract("cfb2h", page)}`;

	return Promise.all(
		languages.map(async (language) => {
			const query = JSON.stringify([[text, "auto", language, true], [null]]);
			const body = JSON.stringify([[["MkEWBc", query, null, "generic"]]]);
			const requestId = Math.floor(1000 + Math.random() * 9000);
			const answer = await request(
				`${SERVICE}/_/TranslateWebserverUi/data/batchexecute?rpcids=MkEWBc&${session}&hl=en-US&soc-app=1&soc-platform=1&soc-device=1&_reqid=${requestId}&rt=c`,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
					},
					body: `f.req=${encodeURIComponent(body)}&`,
					signal,
				},
			);
			return parseTranslation(answer);
		}),
	);
}

/** `text` in each of the languages, in that order. Fails when one of them does. */
export async function translate(
	text: string,
	languages: string[],
	timeLimitMs = TIME_LIMIT_MS,
): Promise<string[]> {
	const controller = new AbortController();
	let timer = 0;
	const timeLimit = new Promise<never>((_, reject) => {
		timer = setTimeout(() => {
			reject(new Error(`No translation within ${timeLimitMs} ms`));
			controller.abort();
		}, timeLimitMs);
	});

	try {
		return await Promise.race([
			requestTranslations(text, languages, controller.signal),
			timeLimit,
		]);
	} finally {
		clearTimeout(timer);
	}
}
