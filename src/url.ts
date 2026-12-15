/** Outcome of checking a user-supplied Grammalecte server address. */
export type ServerUrlCheck =
	| { status: "ok"; url: string }
	/** Plain HTTP towards a host that is not this machine: needs explicit consent. */
	| { status: "insecure"; url: string }
	| { status: "invalid"; message: string };

const NO_URL_MESSAGE = "No server URL configured.";

/** True for `localhost`, 127.0.0.0/8 and `[::1]`, the hosts where plain HTTP never leaves the machine. */
export function isLoopbackHost(hostname: string): boolean {
	const host = hostname.toLowerCase();
	if (host === "localhost" || host === "[::1]" || host === "::1") return true;
	const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
	if (!octets) return false;
	return Number(octets[1]) === 127 && octets.slice(1).every((part) => Number(part) <= 255);
}

/**
 * Parses a server address and classifies it. The returned `url` is normalised:
 * no query, no fragment, no trailing slash. Error messages never echo the
 * input, because it may contain credentials.
 */
export function checkServerUrl(raw: string): ServerUrlCheck {
	const trimmed = raw.trim();
	if (trimmed === "") return { status: "invalid", message: NO_URL_MESSAGE };

	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		return { status: "invalid", message: "The server URL is not a valid address (expected e.g. https://host:port)." };
	}
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		return { status: "invalid", message: "The server URL must start with https:// or http://." };
	}
	if (parsed.username !== "" || parsed.password !== "") {
		return { status: "invalid", message: "The server URL must not contain a username or a password." };
	}
	if (parsed.hostname === "") {
		return { status: "invalid", message: "The server URL has no host." };
	}

	const url = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
	if (parsed.protocol === "http:" && !isLoopbackHost(parsed.hostname)) {
		return { status: "insecure", url };
	}
	return { status: "ok", url };
}

/**
 * Returns the URL requests may be sent to, or throws a readable error.
 * Plain HTTP towards a non-local host is refused unless `allowInsecureHttp`.
 */
export function resolveServerUrl(raw: string, allowInsecureHttp: boolean): string {
	const check = checkServerUrl(raw);
	if (check.status === "invalid") throw new Error(check.message);
	if (check.status === "insecure" && !allowInsecureHttp) {
		throw new Error(
			"This server uses plain HTTP over the network, so your text would travel unencrypted. " +
				"Use https://, or confirm the risk in the plugin settings.",
		);
	}
	return check.url;
}

const DOCUMENTATION_HOST = "grammalecte.net";

/**
 * Returns the link to open for a rule's "Learn more" entry, or null when it
 * is not an https address on grammalecte.net (or one of its subdomains).
 */
export function safeDocumentationUrl(raw: string | undefined): string | null {
	if (!raw) return null;
	let parsed: URL;
	try {
		parsed = new URL(raw);
	} catch {
		return null;
	}
	if (parsed.protocol !== "https:") return null;
	if (parsed.username !== "" || parsed.password !== "" || parsed.port !== "") return null;
	const host = parsed.hostname.toLowerCase();
	if (host !== DOCUMENTATION_HOST && !host.endsWith(`.${DOCUMENTATION_HOST}`)) return null;
	return parsed.href;
}
