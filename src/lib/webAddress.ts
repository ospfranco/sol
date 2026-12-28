// Tells whether the text in the search bar is a web address. In parts, each checked in linear
// time: one regular expression for all of it took seconds for some sentences with dots.

const SCHEME = /^https?:\/\//i;

// Letters outside ASCII count too: münchen.de
const LABEL = /^[a-z0-9\u00a1-\uffff-]+$/i;
const TOP_LEVEL = /^[a-z\u00a1-\uffff]{2,}$/i;

// Public addresses only: not 0.x, nor from 224 up, nor ending in 0 or 255 (network, broadcast)
const IPV4 =
	/^(?:[1-9]\d?|1\d\d|2[01]\d|22[0-3])(?:\.(?:1?\d{1,2}|2[0-4]\d|25[0-5])){2}\.(?:[1-9]\d?|1\d\d|2[0-4]\d|25[0-4])$/;
const PRIVATE_IPV4 =
	/^(?:10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./;

// The host, the port, and where the path starts
const HOST_AND_PORT = /^([^:/?#]+)(?::\d{2,5})?([/?#]|$)/;

function isHostName(host: string) {
	const labels = host.split(".");
	if (labels.at(-1) === "") labels.pop(); // example.com. is complete
	return (
		labels.length > 1 &&
		TOP_LEVEL.test(labels[labels.length - 1]) &&
		labels.every(
			(label) =>
				LABEL.test(label) && !label.startsWith("-") && !label.endsWith("-"),
		)
	);
}

function isHost(host: string) {
	return IPV4.test(host) ? !PRIVATE_IPV4.test(host) : isHostName(host);
}

/** `[user@]host[:port][/path]`. The user part and the path may hold more `@`s. */
function isAddress(text: string) {
	const parts = text.split("@");
	return parts.some((part, index) => {
		if (index === 1 && parts[0] === "") return false; // no user before the @
		const [, host, pathStart] = HOST_AND_PORT.exec(part) ?? [];
		// An @ after the host is only possible in a path
		if (!host || (!pathStart && index < parts.length - 1)) return false;
		return isHost(host);
	});
}

/** Whether `text` is a public web address, with or without `http(s)://`. */
export function isWebAddress(text: string) {
	if (/\s/.test(text)) return false;
	return isAddress(text) || isAddress(text.replace(SCHEME, ""));
}

/** What to open for a web address: `https://`, unless it says otherwise. */
export function toUrl(address: string) {
	return SCHEME.test(address) ? address : `https://${address}`;
}
