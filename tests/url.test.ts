import { describe, expect, it } from "vitest";
import { checkServerUrl, isLoopbackHost, resolveServerUrl, safeDocumentationUrl } from "../src/url";
import { DEFAULT_SETTINGS } from "../src/settings";

describe("checkServerUrl", () => {
	it("accepts https anywhere", () => {
		expect(checkServerUrl("https://grammalecte.example.org:8443/api/")).toEqual({
			status: "ok",
			url: "https://grammalecte.example.org:8443/api",
		});
	});

	it.each(["http://localhost:8080", "http://127.0.0.1:8080", "http://127.5.6.7", "http://[::1]:8080"])(
		"accepts plain http on %s",
		(raw) => {
			expect(checkServerUrl(raw).status).toBe("ok");
		},
	);

	it("flags plain http towards other hosts as needing consent", () => {
		for (const raw of ["http://example.org", "http://192.168.1.10:8080", "http://128.0.0.1", "http://localhost.evil.test"]) {
			expect(checkServerUrl(raw).status).toBe("insecure");
		}
	});

	it("rejects credentials without echoing them", () => {
		const check = checkServerUrl("https://user:s3cret@example.org");
		expect(check.status).toBe("invalid");
		expect(JSON.stringify(check)).not.toContain("s3cret");
	});

	it("rejects empty, relative, malformed and non-http values", () => {
		expect(checkServerUrl("  ")).toEqual({ status: "invalid", message: "No server URL configured." });
		for (const raw of ["/gc_text/fr", "localhost:8080", "not a url", "ftp://example.org", "file:///etc/passwd"]) {
			expect(checkServerUrl(raw).status).toBe("invalid");
		}
	});

	it("drops query and fragment", () => {
		expect(checkServerUrl("https://example.org/x?token=1#frag")).toEqual({ status: "ok", url: "https://example.org/x" });
	});
});

describe("isLoopbackHost", () => {
	it("recognises loopback names and ranges only", () => {
		expect(isLoopbackHost("localhost")).toBe(true);
		expect(isLoopbackHost("127.255.255.254")).toBe(true);
		expect(isLoopbackHost("[::1]")).toBe(true);
		expect(isLoopbackHost("126.0.0.1")).toBe(false);
		expect(isLoopbackHost("0.0.0.0")).toBe(false);
		expect(isLoopbackHost("[::2]")).toBe(false);
	});
});

describe("resolveServerUrl", () => {
	it("refuses plain http to another host unless allowed", () => {
		expect(() => resolveServerUrl("http://example.org", false)).toThrow(/plain HTTP/);
		expect(resolveServerUrl("http://example.org/", true)).toBe("http://example.org");
	});

	it("reports a missing URL readably", () => {
		expect(() => resolveServerUrl("", false)).toThrow("No server URL configured.");
	});
});

describe("safeDocumentationUrl", () => {
	it("keeps https links on grammalecte.net and its subdomains", () => {
		expect(safeDocumentationUrl("https://grammalecte.net/rules.php?prj=fr&lang=fr#x")).toBe(
			"https://grammalecte.net/rules.php?prj=fr&lang=fr#x",
		);
		expect(safeDocumentationUrl("https://www.grammalecte.net/")).toBe("https://www.grammalecte.net/");
	});

	it.each([
		undefined,
		"",
		"http://grammalecte.net/",
		"javascript:alert(1)",
		"https://evilgrammalecte.net/",
		"https://grammalecte.net.evil.test/",
		"https://grammalecte.net@evil.test/",
		"https://user:pw@grammalecte.net/",
		"https://grammalecte.net:8443/",
		"data:text/html,x",
		"not a url",
	])("rejects %s", (raw) => {
		expect(safeDocumentationUrl(raw)).toBeNull();
	});
});

describe("default settings", () => {
	it("do not send anything until asked and default to the local Grammalecte server", () => {
		expect(DEFAULT_SETTINGS.checkAsYouType).toBe(false);
		expect(DEFAULT_SETTINGS.localServerUrl).toBe("http://localhost:8080");
		expect(DEFAULT_SETTINGS.allowInsecureHttp).toBe(false);
	});
});
