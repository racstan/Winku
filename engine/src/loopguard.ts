// Loop guards inside a reply (docs/research/self-learning.md, from Hermes's tool_guardrails):
// the same failing call twice gets a warning in its result, five times (or eight failures of one
// tool) a steer to change approach or answer. It also counts what the review looks at: tool steps,
// failures the model worked around, and guards that fired.
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { DECLINED } from "./tools/permission.ts";

/** The same call failing this many times: warn. */
export const REPEAT_WARN = 2;
/** The same call failing this many times: steer. */
export const REPEAT_STEER = 5;
/** Failures of one tool, whatever the arguments: steer. */
export const TOOL_FAILS_STEER = 8;

export const WARN_NOTE = "\n\nThis same call has now failed twice with the same arguments. Don't send it again unchanged: try a different approach.";
export const STEER_NOTE = "\n\nSTOP: this approach keeps failing. Change approach (another tool or another way), or give the user your answer or say what is blocking you. Don't repeat this call.";

/** What happened since the last review. */
export interface ReviewSignals {
	/** Tool calls run. */
	steps: number;
	/** Tool calls that failed. */
	failed: number;
	/** A call succeeded after an earlier failure: the model worked around it. */
	recovered: boolean;
	/** A guard fired (warning or steer). */
	fired: boolean;
	/** Winku stopped a runaway reply. */
	stopped: boolean;
}

const fresh = (): ReviewSignals => ({ steps: 0, failed: 0, recovered: false, fired: false, stopped: false });

function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (value && typeof value === "object")
		return `{${Object.keys(value)
			.sort()
			.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
			.join(",")}}`;
	return JSON.stringify(value) ?? "null";
}

export class LoopGuard {
	/** Failures by exact call, in the current reply. */
	private byCall = new Map<string, number>();
	/** Failures by tool, in the current reply. */
	private byTool = new Map<string, number>();
	signals: ReviewSignals = fresh();

	/** A new reply starts: failures counted so far no longer apply. */
	newReply(): void {
		this.byCall.clear();
		this.byTool.clear();
	}

	/** The signals so far, and start counting again. */
	take(): ReviewSignals {
		const taken = this.signals;
		this.signals = fresh();
		return taken;
	}

	/** The error text to give the model for a failure of `tool` with `args`, with a warning or steer when it is a loop. */
	failure(tool: string, args: unknown, message: string): string {
		const key = `${tool}:${canonical(args)}`;
		const calls = (this.byCall.get(key) ?? 0) + 1;
		const tools = (this.byTool.get(tool) ?? 0) + 1;
		this.byCall.set(key, calls);
		this.byTool.set(tool, tools);
		this.signals.failed++;
		if (calls >= REPEAT_STEER || tools >= TOOL_FAILS_STEER) {
			this.signals.fired = true;
			return message + STEER_NOTE;
		}
		if (calls >= REPEAT_WARN) {
			this.signals.fired = true;
			return message + WARN_NOTE;
		}
		return message;
	}

	success(tool: string, args: unknown): void {
		this.byCall.delete(`${tool}:${canonical(args)}`);
		if (this.signals.failed > 0) this.signals.recovered = true;
	}

	wrap<T extends ToolDefinition<any, any, any>>(tool: T): T {
		return {
			...tool,
			execute: async (toolCallId: string, params: unknown, signal: AbortSignal | undefined, onUpdate: unknown, ctx: unknown) => {
				this.signals.steps++;
				try {
					const result = await tool.execute(toolCallId, params, signal, onUpdate as never, ctx as never);
					this.success(tool.name, params);
					return result;
				} catch (error) {
					// A call stopped by the user or an abort isn't a failure of the approach.
					if (signal?.aborted) throw error;
					const text = error instanceof Error ? error.message : String(error);
					if (text === DECLINED) throw error;
					const noted = this.failure(tool.name, params, text);
					if (noted === text) throw error;
					throw new Error(noted);
				}
			},
		} as T;
	}
}
