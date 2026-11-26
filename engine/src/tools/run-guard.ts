// The loop guard: per reply, counts tool calls against a step budget and notices the same call
// coming back with the same result, or failing the same way, again and again. A nudge goes into
// the result first; past the limit the call isn't run and the model is told to stop and ask the
// user. See docs/research/agent-reliability.md (fix 4): Agent-S's reflection on cycles,
// browser-use's loop detection and its delivery-only turn near the budget.
import type { AgentSettings } from "../protocol.ts";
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

/** The limits Settings › Agent asks for (absent fields: the defaults). */
export function limitsFrom(agent: AgentSettings | undefined): RunLimits {
	const steps = agent?.maxSteps;
	const maxSteps = typeof steps === "number" && Number.isFinite(steps) && steps >= 0 ? Math.round(steps) : DEFAULT_LIMITS.maxSteps;
	const guard = agent?.loopGuard ?? "normal";
	const repeats = guard === "off" ? { nudgeAt: 0, stopAt: 0 } : (SENSITIVITY[guard] ?? SENSITIVITY.normal);
	return { maxSteps, ...repeats };
}

export const BUDGET_NOTE = (steps: number) =>
	`Not run: this reply has used its budget of ${steps} tool calls. Don't call more tools. Reply to the user now: what you did, what is left, and ask whether to go on.`;

export const REPEAT_NUDGE = (times: number) =>
	`You have now made this exact call ${times} times with the same result and nothing else changing in between, so repeating it isn't making progress. ` +
	"Change approach (another control or tool, drill in, wait for something specific) or stop and ask the user.";

export const REPEAT_STOP = (times: number) =>
	`Not run: this exact call already came back the same way ${times - 1} times with nothing changing in between. Stop repeating it. ` +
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

/**
 * The result as text for comparing outcomes. An image counts by a hash of its data, so a screenshot
 * of a changed screen is a new outcome (look, act, look again is progress, not a repeat).
 */
export function resultText(result: { content?: { type: string; text?: string; data?: string }[] } | undefined): string {
	return (result?.content ?? [])
		.map((c) => (c.type === "text" ? (c.text ?? "") : `[${c.type} ${Bun.hash(c.data ?? "").toString(36)}]`))
		.join("\n");
}

interface ReplyRun {
	steps: number;
	/** Every call-and-outcome pair this reply has produced. */
	seen: Set<string>;
	/**
	 * Per call fingerprint, how often each outcome came back since the last progress. Progress is
	 * any call producing an outcome this reply hasn't seen: a page that is still loading, a field
	 * that took a value. It clears these counts, so a poll repeated while things change never
	 * builds up; only repeats with nothing changing in between do.
	 */
	streaks: Map<string, Map<string, number>>;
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
		if (this.run?.reply !== reply) this.run = { reply, state: { steps: 0, seen: new Set(), streaks: new Map() } };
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
				// A call already stuck at the limit with one outcome, nothing changing since, isn't run again.
				const worst = Math.max(0, ...(run.streaks.get(key)?.values() ?? []));
				if (limits.stopAt > 0 && worst >= limits.stopAt - 1) throw new Error(REPEAT_STOP(limits.stopAt));
				if (limits.maxSteps > 0 && run.steps >= limits.maxSteps) throw new Error(BUDGET_NOTE(limits.maxSteps));
				run.steps++;
				let result: Awaited<ReturnType<AnyTool["execute"]>>;
				try {
					result = await tool.execute(toolCallId, params, signal, onUpdate, ctx);
				} catch (error) {
					if (signal?.aborted) throw error;
					const message = (error as Error)?.message ?? String(error);
					const times = this.count(run, key, `error ${normalize(message)}`);
					if (limits.nudgeAt > 0 && times >= limits.nudgeAt) throw new Error(`${message}\n\n${REPEAT_NUDGE(times)}`);
					throw error;
				}
				const times = this.count(run, key, `ok ${normalize(resultText(result))}`);
				if (limits.nudgeAt > 0 && times >= limits.nudgeAt) {
					const [first, ...rest] = result.content ?? [];
					const nudge = { type: "text" as const, text: REPEAT_NUDGE(times) };
					return { ...result, content: [nudge, ...(first ? [first] : []), ...rest] };
				}
				return result;
			},
		};
	}

	/** Record an outcome; returns how often this call came back this way since the last progress. */
	private count(run: ReplyRun, key: string, outcome: string): number {
		const pair = `${key}\u0000${outcome}`;
		if (!run.seen.has(pair)) {
			run.seen.add(pair);
			run.streaks.clear();
		}
		const streak = run.streaks.get(key) ?? new Map<string, number>();
		const times = (streak.get(outcome) ?? 0) + 1;
		streak.set(outcome, times);
		run.streaks.set(key, streak);
		return times;
	}
}
