import axios from "axios";

export type CurrencyRatesSnapshot = {
	// Units of each currency per 1 USD. Always includes USD: 1.
	rates: Record<string, number>;
	// ISO date when the rates were published.
	date: string;
	// Epoch milliseconds when the rates were fetched.
	fetchedAt: number;
	source: string;
};

export type CurrencyQuery = {
	value: number;
	from: string;
	to: string;
};

export const CURRENCY_RATES_TTL_MS = 12 * 60 * 60 * 1000;

const OPEN_ER_API_URL = "https://open.er-api.com/v6/latest/USD";
const FRANKFURTER_URL = "https://api.frankfurter.dev/v1/latest?base=USD";
const REQUEST_TIMEOUT_MS = 6000;

// Map lowercase ISO codes, names, and symbols to ISO 4217 codes.
const CURRENCY_ALIASES: Record<string, string> = {
	usd: "USD",
	dollar: "USD",
	dollars: "USD",
	$: "USD",
	eur: "EUR",
	euro: "EUR",
	euros: "EUR",
	"€": "EUR",
	gbp: "GBP",
	pound: "GBP",
	pounds: "GBP",
	sterling: "GBP",
	"£": "GBP",
	jpy: "JPY",
	yen: "JPY",
	"¥": "JPY",
	chf: "CHF",
	franc: "CHF",
	francs: "CHF",
	cad: "CAD",
	aud: "AUD",
	nzd: "NZD",
	cny: "CNY",
	yuan: "CNY",
	rmb: "CNY",
	renminbi: "CNY",
	hkd: "HKD",
	sgd: "SGD",
	twd: "TWD",
	inr: "INR",
	rupee: "INR",
	rupees: "INR",
	"₹": "INR",
	krw: "KRW",
	won: "KRW",
	"₩": "KRW",
	brl: "BRL",
	real: "BRL",
	reais: "BRL",
	mxn: "MXN",
	zar: "ZAR",
	rand: "ZAR",
	sek: "SEK",
	krona: "SEK",
	nok: "NOK",
	krone: "NOK",
	dkk: "DKK",
	pln: "PLN",
	zloty: "PLN",
	czk: "CZK",
	huf: "HUF",
	forint: "HUF",
	try: "TRY",
	lira: "TRY",
	ils: "ILS",
	shekel: "ILS",
	"₪": "ILS",
	rub: "RUB",
	ruble: "RUB",
	rubles: "RUB",
	"₽": "RUB",
	vnd: "VND",
	dong: "VND",
	"₫": "VND",
	aed: "AED",
	dirham: "AED",
	thb: "THB",
	baht: "THB",
	myr: "MYR",
	ringgit: "MYR",
	idr: "IDR",
	rupiah: "IDR",
	php: "PHP",
	sar: "SAR",
};

const CURRENCY_CODES = new Set(Object.values(CURRENCY_ALIASES));

let inFlightRatesRequest: Promise<CurrencyRatesSnapshot | null> | null = null;

export function resolveCurrency(raw: string): string | null {
	const normalized = raw.trim().toLowerCase();
	if (!normalized) {
		return null;
	}

	const alias = CURRENCY_ALIASES[normalized];
	if (alias != null) {
		return alias;
	}

	const code = normalized.toUpperCase();
	return CURRENCY_CODES.has(code) ? code : null;
}

// Parses queries such as "100 usd to eur", "usd in eur", "$100 to eur",
// and "usd 100 to euros". Returns null when one side is not a currency.
export function parseCurrencyQuery(query: string): CurrencyQuery | null {
	const normalized = query.trim().replace(/,/g, "");
	const match = normalized.match(/^(.*?)\s+(?:to|in)\s+(.+)$/i);
	if (match == null) {
		return null;
	}

	const [, leftRaw, rightRaw] = match;
	const to = resolveCurrency(rightRaw);
	if (to == null) {
		return null;
	}

	let amount = 1;
	let fromRaw = leftRaw.trim();

	const prefixMatch = fromRaw.match(/^(-?\d*\.?\d+)\s*(.*)$/);
	if (prefixMatch != null) {
		amount = Number.parseFloat(prefixMatch[1]);
		fromRaw = prefixMatch[2];
	} else {
		const suffixMatch = fromRaw.match(/^(.*?)\s*(-?\d*\.?\d+)$/);
		if (suffixMatch != null) {
			fromRaw = suffixMatch[1];
			amount = Number.parseFloat(suffixMatch[2]);
		}
	}

	if (!Number.isFinite(amount)) {
		return null;
	}

	const from = resolveCurrency(fromRaw);
	if (from == null) {
		return null;
	}

	return { value: amount, from, to };
}

export function convertCurrency(
	amount: number,
	from: string,
	to: string,
	rates: Record<string, number>,
): number | null {
	const fromRate = rates[from];
	const toRate = rates[to];
	if (
		fromRate == null ||
		toRate == null ||
		!Number.isFinite(fromRate) ||
		!Number.isFinite(toRate) ||
		fromRate <= 0 ||
		toRate <= 0
	) {
		return null;
	}

	return (amount * toRate) / fromRate;
}

export function isCurrencyRatesFresh(
	snapshot: CurrencyRatesSnapshot | null | undefined,
	now = Date.now(),
): snapshot is CurrencyRatesSnapshot {
	return snapshot != null && now - snapshot.fetchedAt < CURRENCY_RATES_TTL_MS;
}

function collectPositiveRates(
	rawRates: Record<string, unknown>,
): Record<string, number> {
	const rates: Record<string, number> = {};
	for (const [code, rate] of Object.entries(rawRates)) {
		if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) {
			rates[code.toUpperCase()] = rate;
		}
	}
	return rates;
}

function rebaseRatesToUsd(
	rates: Record<string, number>,
	usdRate: number,
): Record<string, number> {
	const normalized: Record<string, number> = {};
	for (const [code, rate] of Object.entries(rates)) {
		normalized[code] = rate / usdRate;
	}
	normalized.USD = 1;
	return normalized;
}

function normalizeRatesToUsd(
	base: string,
	rawRates: Record<string, unknown>,
): Record<string, number> | null {
	const rates = collectPositiveRates(rawRates);
	if (base.toUpperCase() === "USD") {
		return rebaseRatesToUsd(rates, 1);
	}

	const usdRate = rates.USD;
	if (usdRate == null) {
		return null;
	}
	return rebaseRatesToUsd(rates, usdRate);
}

export function normalizeCurrencyRatesSnapshot(
	input: unknown,
): CurrencyRatesSnapshot | null {
	if (input == null || typeof input !== "object") {
		return null;
	}

	const candidate = input as Partial<CurrencyRatesSnapshot>;
	if (
		candidate.rates == null ||
		typeof candidate.rates !== "object" ||
		typeof candidate.date !== "string" ||
		typeof candidate.source !== "string" ||
		typeof candidate.fetchedAt !== "number" ||
		!Number.isFinite(candidate.fetchedAt)
	) {
		return null;
	}

	const collectedRates = collectPositiveRates(candidate.rates);
	const usdRate = collectedRates.USD;
	if (usdRate == null) {
		return null;
	}

	return {
		rates: rebaseRatesToUsd(collectedRates, usdRate),
		date: candidate.date,
		fetchedAt: candidate.fetchedAt,
		source: candidate.source,
	};
}

function formatIsoDate(date: Date): string {
	return Number.isNaN(date.getTime())
		? new Date().toISOString().slice(0, 10)
		: date.toISOString().slice(0, 10);
}

async function fetchOpenErApiRates(): Promise<CurrencyRatesSnapshot> {
	const response = await axios.get(OPEN_ER_API_URL, {
		timeout: REQUEST_TIMEOUT_MS,
	});
	const data = response.data;
	if (
		data == null ||
		data.result !== "success" ||
		data.rates == null ||
		typeof data.rates !== "object"
	) {
		throw new Error("Unexpected exchange rate response");
	}

	const rates = normalizeRatesToUsd(data.base_code ?? "USD", data.rates);
	if (rates == null) {
		throw new Error("Exchange rate response is missing USD");
	}

	const updatedAt =
		typeof data.time_last_update_unix === "number"
			? new Date(data.time_last_update_unix * 1000)
			: new Date();

	return {
		rates,
		date: formatIsoDate(updatedAt),
		fetchedAt: Date.now(),
		source: "open.er-api.com",
	};
}

async function fetchFrankfurterRates(): Promise<CurrencyRatesSnapshot> {
	const response = await axios.get(FRANKFURTER_URL, {
		timeout: REQUEST_TIMEOUT_MS,
	});
	const data = response.data;
	if (data == null || data.rates == null || typeof data.rates !== "object") {
		throw new Error("Unexpected exchange rate response");
	}

	const rates = normalizeRatesToUsd(data.base ?? "USD", data.rates);
	if (rates == null) {
		throw new Error("Exchange rate response is missing USD");
	}

	return {
		rates,
		date: typeof data.date === "string" ? data.date : formatIsoDate(new Date()),
		fetchedAt: Date.now(),
		source: "frankfurter.dev",
	};
}

// Fetches rates from open.er-api.com. If that request fails, fetches rates from
// Frankfurter (ECB). Returns null when both requests fail. Concurrent calls
// share one request.
export function fetchCurrencyRates(): Promise<CurrencyRatesSnapshot | null> {
	if (inFlightRatesRequest != null) {
		return inFlightRatesRequest;
	}

	inFlightRatesRequest = (async () => {
		try {
			return await fetchOpenErApiRates();
		} catch {
			try {
				return await fetchFrankfurterRates();
			} catch {
				return null;
			}
		} finally {
			inFlightRatesRequest = null;
		}
	})();

	return inFlightRatesRequest;
}
