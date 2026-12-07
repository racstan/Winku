import { expect, test } from "bun:test";
import { Actions, type ActionSetup, CUT_OFF_ACTION, type OneOffAction } from "../src/action.ts";
import type { Event } from "../src/protocol.ts";

function run(stopReason: string, delta = "the first half") {
	const events: Event[] = [];
	const recorded: unknown[] = [];
	const stream = {
		async *[Symbol.asyncIterator]() {
			yield { type: "text_delta", delta };
		},
		result: async () => ({ stopReason }),
	};
	const setup = {
		runtime: { streamSimple: () => stream },
		model: {},
		thinking: "off",
		assistantStyle: "",
		voiceProfile: () => undefined,
		transcript: () => [],
		record: (line: unknown) => recorded.push(line),
	} as unknown as ActionSetup;
	const command: OneOffAction = { id: "a1", action: { name: "Rewrite", prompt: "Rewrite", output: "replace", useThreadContext: false, useVoice: false }, selection: "text" };
	return new Actions((e) => events.push(e)).start(command, setup).then(() => ({ events, recorded }));
}

test("a reply cut off by the output limit is an error, never pasted or recorded", async () => {
	const { events, recorded } = await run("length");
	expect(events.find((e) => e.type === "error")).toMatchObject({ message: CUT_OFF_ACTION });
	expect(events.at(-1)).toMatchObject({ type: "action_end", text: "", aborted: true });
	expect(recorded).toEqual([]);
});

test("a normal stop is pasted and recorded", async () => {
	const { events, recorded } = await run("stop");
	expect(events.at(-1)).toMatchObject({ type: "action_end", text: "the first half", aborted: false });
	expect(recorded).toHaveLength(1);
});

test("the selection fence is longer than any run of quotes in the selection", async () => {
	const { fenceSelection } = await import("../src/nowline.ts");
	expect(fenceSelection("plain")).toBe('"""\nplain\n"""');
	expect(fenceSelection('def f():\n    """doc"""')).toBe('""""\ndef f():\n    """doc"""\n""""');
	expect(fenceSelection('x """"" y')).toBe('""""""\nx """"" y\n""""""');
});
