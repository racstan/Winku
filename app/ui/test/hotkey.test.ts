import { expect, test } from "bun:test";
import { duplicates } from "../src/lib/hotkey.ts";

test("a binding used twice is a clash, in any case", () => {
	expect(duplicates(["Ctrl+Alt+B", "ctrl+alt+b", "Ctrl+Alt+Q"])).toEqual(new Set(["ctrl+alt+b"]));
});

test("cleared (empty) bindings never clash with each other", () => {
	expect(duplicates(["", "", " ", "Ctrl+Alt+Q"]).size).toBe(0);
});
