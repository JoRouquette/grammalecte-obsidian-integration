import { afterEach } from "vitest";
import { resetNotices, resetRequestStub } from "./stubs/obsidian";

afterEach(() => {
	resetRequestStub();
	resetNotices();
});
