export type SearchEngine =
	| "google"
	| "bing"
	| "duckduckgo"
	| "perplexity"
	| "custom";

const SEARCH_URLS: Record<Exclude<SearchEngine, "custom">, string> = {
	google: "https://google.com/search?q=%s",
	bing: "https://bing.com/search?q=%s",
	duckduckgo: "https://duckduckgo.com/?q=%s",
	perplexity: "https://perplexity.ai/search/new?q=%s",
};

export function getSearchUrl(
	engine: SearchEngine,
	query: string,
	customSearchUrl: string,
): string {
	const template = engine === "custom" ? customSearchUrl : SEARCH_URLS[engine];

	return template.replace("%s", encodeURIComponent(query));
}

export function isValidCustomSearchEngineUrl(url: string): boolean {
	if (url.trim() === "") return false;
	const searchPatternRegex =
		/^https?:\/\/(?:(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?|localhost|\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})(:\d+)?(\/[^\s?#]*)?\?[\w-]+=%s$/;
	return searchPatternRegex.test(url);
}

const ENGINE_NAMES: Record<Exclude<SearchEngine, "custom">, string> = {
	google: "Google",
	bing: "Bing",
	duckduckgo: "DuckDuckGo",
	perplexity: "Perplexity",
};

// Fits the row on one line for ordinary text.
const MAX_LABEL_QUERY_LENGTH = 40;

/** Fork: the engine's name; a custom one is named by its host. */
export function getSearchEngineName(
	engine: SearchEngine,
	customSearchUrl: string,
): string {
	if (engine !== "custom") return ENGINE_NAMES[engine];
	// Not `new URL()`: React Native's own URL doesn't parse hosts.
	const host = customSearchUrl.match(
		/^https?:\/\/(?:www\.)?([\w.-]+)(?::\d+)?(?:[/?#]|$)/i,
	)?.[1];
	return host ?? "the web";
}

/** Fork: the no-results row's text, with a long query cut by an ellipsis. */
export function getWebSearchLabel(
	engine: SearchEngine,
	query: string,
	customSearchUrl: string,
): string {
	const characters = Array.from(query); // code points, so an emoji isn't cut in half
	const shown =
		characters.length > MAX_LABEL_QUERY_LENGTH
			? `${characters.slice(0, MAX_LABEL_QUERY_LENGTH - 1).join("").trimEnd()}…`
			: query;
	return `Search ${getSearchEngineName(engine, customSearchUrl)} for "${shown}"`;
}
