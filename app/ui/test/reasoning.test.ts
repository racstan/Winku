import { expect, test } from "bun:test";
import { addReasoning, foldReasoning, MAX_REASONING, oneLine, type ReasoningState } from "../src/main/reasoning.ts";

test("reasoning collects while live and starts a new paragraph after a fold", () => {
	const reply: ReasoningState = {};
	addReasoning(reply, "First ");
	addReasoning(reply, "thought.");
	expect(reply).toEqual({ reasoning: "First thought.", reasoningLive: true });
	foldReasoning(reply);
	expect(reply.reasoningLive).toBe(false);
	addReasoning(reply, "Then more.");
	expect(reply.reasoning).toBe("First thought.\n\nThen more.");
	expect(reply.reasoningLive).toBe(true);
});

test("a reply without thinking_delta has no reasoning, and folding it changes nothing", () => {
	const reply: ReasoningState = {};
	addReasoning(reply, "");
	foldReasoning(reply);
	expect(reply).toEqual({});
});

test("only the newest part of a very long think is kept", () => {
	const reply: ReasoningState = {};
	addReasoning(reply, "a".repeat(MAX_REASONING));
	addReasoning(reply, "tail");
	expect(reply.reasoning?.length).toBe(MAX_REASONING);
	expect(reply.reasoning?.endsWith("tail")).toBe(true);
});

test("the folded line is the newest paragraph on one line", () => {
	expect(oneLine("  Let me\n\nthink   about it.\n")).toBe("think about it.");
	expect(oneLine("one\ntwo")).toBe("one two");
	expect(oneLine("")).toBe("");
});
