// Fork: bookmark icons come from the browsers' files. Bookmarks are read again now and then, their
// icons aren't: a bookmark that was there before keeps what was found for it.

type WithIcon = {
	url?: string;
	iconFolder?: string;
	favicon?: string | null;
	iconFailedAt?: number;
};

/** How long a browser's files that couldn't be read are left alone. */
export const RETRY_AFTER_MS = 10 * 60 * 1000;

const key = ({ url, iconFolder }: WithIcon) => `${iconFolder}\n${url}`;

/** Gives `bookmarks` the icons (or the lack of one) already read for `previous`. */
export function keepIcons(bookmarks: WithIcon[], previous: WithIcon[]) {
	const known = new Map(previous.map((b) => [key(b), b]));
	for (const bookmark of bookmarks) {
		const before = known.get(key(bookmark));
		bookmark.favicon = before?.favicon;
		bookmark.iconFailedAt = before?.iconFailedAt;
	}
}

/** Whether to look for this bookmark's icon now. A damaged bookmark file may hold any `url`. */
export function canReadIcon(
	{ url, favicon, iconFailedAt }: WithIcon,
	now: number,
) {
	if (typeof url !== "string" || favicon !== undefined) return false;
	return iconFailedAt === undefined || now - iconFailedAt >= RETRY_AFTER_MS;
}
