// The loop guard: per reply, counts tool calls against a step budget and notices the same call
// coming back with the same result, or failing the same way, again and again. A nudge goes into
// the result first; past the limit the call isn't run and the model is told to stop and ask the
// user. See docs/research/agent-reliability.md (fix 4): Agent-S's reflection on cycles,
// browser-use's loop detection and its delivery-only turn near the budget.
import type { AnyTool } from "./index.ts";

export interface RunLimits {
	/** Tool calls per reply; 0 for no budget. */
	maxSteps: number;
	/** The same call with the same result (or the same failure) this many times: a nudge. */
	nudgeAt: number;
	/** This many times: the call is refused and the model must stop and ask. */
	stopAt: number;
}

export const DEFAULT_LIMITS: RunLimits = { maxSteps: 80, nudgeAt: 3, stopAt: 5 };

/** Loop-guard sensitivity (Settings › Agent): how soon repeats are called out. */
export const SENSITIVITY: Record<"relaxed" | "normal" | "strict", Pick<RunLimits, "nudgeAt" | "stopAt">> = {
	relaxed: { nudgeAt: 4, stopAt: 7 },
	normal: { nudgeAt: 3, stopAt: 5 },
	strict: { nudgeAt: 2, stopAt: 3 },
};

export const BUDGET_NOTE = (steps: number) =>
	`Not run: this reply has used its budget of ${steps} tool calls. Don't call more tools. Reply to the user now: what you did, what is left, and ask whether to go on.`;

export const REPEAT_NUDGE = (times: number) =>
	`You have now made this exact call ${times} times and got the same result, so repeating it isn't making progress. ` +
	"Change approach (another control or tool, drill in, wait for something specific) or stop and ask the user.";

export const REPEAT_STOP = (times: number) =>
	`Not run: this exact call already came back the same way ${times - 1} times. Stop repeating it. ` +
	"Reply to the user: say what you tried and what happened, and ask how to go on.";

/** Snapshot ids and refs differ on every look; the same screen should read the same. */
export function normalize(text: string): string {
	return text
		.replace(/@[A-Za-z0-9]+:e\d+/g, "@ref")
		.replace(/\bsnapshot [A-Za-z0-9]+/g, "snapshot")
		.replace(/\s+/g, " ")
		.trim();
}

function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (value && typeof value === "object")
		return `{${Object.keys(value)
			.sort()
			.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
			.join(",")}}`;
	return JSON.stringify(value) ?? "null";
}

function resultText(result: { content?: { type: string; text?: string }[] } | undefined): string {
	return (result?.content ?? []).map((c) => (c.type === "text" ? (c.text ?? "") : `[${c.type}]`)).join("\n");
}

interface ReplyRun {
	steps: number;
	/** How often each call fingerprint ended with each outcome. */
	outcomes: Map<string, Map<string, number>>;
}

export class RunGuard {
	private run: { reply: string; state: ReplyRun } | undefined;

	constructor(
		private readonly replyId: () => string | undefined,
		private readonly limits: () => RunLimits = () => DEFAULT_LIMITS,
	) {}

	private current(): ReplyRun | undefined {
		const reply = this.replyId();
		if (reply === undefined) return undefined;
		if (this.run?.reply !== reply) this.run = { reply, state: { steps: 0, outcomes: new Map() } };
		return this.run.state;
	}

	/** Wrap a tool so each call is counted and checked. */
	wrap(tool: AnyTool): AnyTool {
		return {
			...tool,
			execute: async (toolCallId, params, signal, onUpdate, ctx) => {
				const run = this.current();
				if (!run) return tool.execute(toolCallId, params, signal, onUpdate, ctx);
				const limits = this.limits();
				const key = `${tool.name} ${canonical(params)}`;
				const seen = run.outcomes.get(key) ?? new Map<string, number>();
				// A call already stuck at the limit with one outcome isn't run again.
				const worst = Math.max(0, ...seen.values());
				if (limits.stopAt > 0 && worst >= limits.stopAt - 1) throw new Error(REPEAT_STOP(limits.stopAt));
				if (limits.maxSteps > 0 && run.steps >= limits.maxSteps) throw new Error(BUDGET_NOTE(limits.maxSteps));
				run.steps++;
				let outcome: string;
				let result: Awaited<ReturnType<AnyTool["execute"]>>;
				try {
					result = await tool.execute(toolCallId, params, signal, onUpdate, ctx);
					outcome = `ok ${normalize(resultText(result))}`;
				} catch (error) {
					if (signal?.aborted) throw error;
					outcome = `error ${normalize((error as Error)?.message ?? String(error))}`;
					const times = this.count(run, key, seen, outcome);
					if (limits.nudgeAt > 0 && times >= limits.nudgeAt) throw new Error(`${(error as Error)?.message ?? error}\n\n${REPEAT_NUDGE(times)}`);
					throw error;
				}
				const times = this.count(run, key, seen, outcome);
				if (limits.nudgeAt > 0 && times >= limits.nudgeAt) {
					const [first, ...rest] = result.content ?? [];
					const nudge = { type: "text" as const, text: REPEAT_NUDGE(times) };
					return { ...result, content: [nudge, ...(first ? [first] : []), ...rest] };
				}
				return result;
			},
		};
	}

	private count(run: ReplyRun, key: string, seen: Map<string, number>, outcome: string): number {
		const times = (seen.get(outcome) ?? 0) + 1;
		seen.set(outcome, times);
		run.outcomes.set(key, seen);
		return times;
	}
}
