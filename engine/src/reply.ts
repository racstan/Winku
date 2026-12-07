// One prompt → thinking / text_delta / tool_* / reply_end events. Follows the session's events,
// so the session can be swapped underneath (call attach again).
import type { ImageContent } from "@earendil-works/pi-ai";
import type { AgentSession, AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { MoodStripper, stripMood } from "./mood.ts";
import { formatNow } from "./nowline.ts";
import type { Command, ErrorKind, Event, Mood, ScheduledRun } from "./protocol.ts";
import { classifyError, errorOf } from "./runtime.ts";
import { formatScheduled } from "./scheduled.ts";
import { SayStripper } from "./say.ts";
import { toolSummary } from "./thread.ts";

type PromptCommand = Extract<Command, { type: "prompt" }>;

interface ActiveReply {
	id: string;
	text: string;
	mood: Mood | undefined;
	stripper: MoodStripper | undefined;
	/** The prompt asked for a spoken reply: <say> blocks are split off (prompt `speak`). */
	speak: boolean;
	/** Splits <say> blocks off the current assistant message, when `speak`. */
	say: SayStripper | undefined;
	/** The last block said; the reply's text if nothing was written. */
	lastSaid: string | undefined;
	/** The current assistant message has shown text. */
	shown: boolean;
	/** Last model error; cleared when a later attempt succeeds (retries). */
	error: { message: string; kind: ErrorKind } | undefined;
	tools: Map<string, string>;
	/** The title last sent in a drawing event, by tool call: a show call being written. */
	drawing: Map<string, string>;
	/** The prompt was a scheduled run (prompt `scheduled`). */
	scheduled: ScheduledRun | undefined;
	/** The prompt was dictated (prompt `spoken`). */
	promptSpoken: boolean;
	/** Winku stopped the run itself (cut-off tool call, thinking too long): it ends with `error`, not as aborted. */
	stopped?: boolean;
	/** Characters streamed so far into each tool call of the current assistant message, by content index. */
	toolChars?: Map<number, number>;
}

/**
 * The user message as the model sees it: the text, the recalled notes (recall.ts), then the now
 * line. `stopped`: the previous request was stopped before it finished, so the model doesn't
 * pick it up again on an unrelated message.
 */
export function userMessageText(command: Pick<PromptCommand, "text" | "now" | "spoken" | "speak" | "scheduled">, recalled = "", stopped = false): string {
	const text = command.scheduled ? formatScheduled(command.scheduled, command.text) : command.text;
	return `${text}${recalled}${formatNow(command.now, command.spoken === true, command.speak, stopped)}`;
}

/** Whether the thread's last answer was stopped before it finished (by the user, or cut off at the output limit). */
export function lastTurnStopped(messages: readonly { role: string; stopReason?: string }[]): boolean {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i];
		if (message?.role === "assistant") return message.stopReason === "aborted" || message.stopReason === "length";
	}
	return false;
}

/** Appended to a chat reply the model's output limit cut short. */
export const CUT_OFF_NOTE = "_(The reply was cut off.)_";

/** The error when the output limit cut off a tool call: pi would ask the model again, and it may loop. */
export const OUT_OF_ROOM = "The model ran out of room before finishing. Try a lower thinking level or a shorter request.";

/** One model call may think this long with nothing written and no tool called before Winku stops it. */
export const THINK_CAP_MS = 10 * 60_000;

/** The error when a model call hit THINK_CAP_MS. */
export const THOUGHT_TOO_LONG = "The model thought for 10 minutes without answering, so Winku stopped it. Try a lower thinking level.";

/** Shell tools: no real command is anywhere near RUNAWAY_COMMAND_CHARS long. */
const SHELL_TOOLS = new Set(["powershell", "bash"]);

/**
 * A shell command still streaming past this many characters is a model stuck repeating itself
 * (seen: one PowerShell line repeated for 130k tokens, 20 minutes, until the output limit).
 */
export const RUNAWAY_COMMAND_CHARS = 20_000;

/** The same for any other tool call: a file being written may be long, but not this long. */
export const RUNAWAY_TOOL_CHARS = 400_000;

/** The error when a tool call ran away. */
export const RAN_AWAY = "The model got stuck repeating itself while writing a command, so Winku stopped it. Try again, or pick another model.";

/**
 * The history as the model should see it: a tool call the output limit cut off is left out with
 * its "not executed" result. pi drops stopped and failed replies the same way, but keeps these,
 * so each later message resent the cut-off call (often tens of thousands of tokens of a model
 * repeating itself) and pi's "Re-issue the tool call" note, and the model went straight back to
 * the stopped request, even on "hi". The assistant message stays when it also wrote text.
 */
export function dropCutOffToolCalls<T extends { role: string }>(messages: T[]): T[] {
	const dropped = new Set<string>();
	const out: T[] = [];
	for (const message of messages) {
		const m = message as unknown as { role: string; stopReason?: string; content?: unknown; toolCallId?: string };
		if (m.role === "assistant" && m.stopReason === "length" && Array.isArray(m.content)) {
			const blocks = m.content as { type: string; id?: string }[];
			const calls = blocks.filter((b) => b.type === "toolCall");
			if (calls.length > 0) {
				for (const call of calls) if (call.id) dropped.add(call.id);
				const kept = blocks.filter((b) => b.type === "text");
				if (kept.length > 0) out.push({ ...message, content: kept });
				continue;
			}
		}
		if (m.role === "toolResult" && m.toolCallId && dropped.has(m.toolCallId)) continue;
		out.push(message);
	}
	return out;
}

/** Apply dropCutOffToolCalls to every request the session sends, after its other transforms. */
export function installCutOffDrop(session: AgentSession): void {
	const agent = session.agent;
	const previous = agent.transformContext;
	agent.transformContext = async (messages, signal) => dropCutOffToolCalls(previous ? await previous(messages, signal) : messages);
}

export class Replies {
	private session: AgentSession | undefined;
	/** Prompt ids sent to pi whose user message hasn't started yet, in order. */
	private queue: string[] = [];
	private active: ActiveReply | undefined;
	/** The id of the last reply that ended (a review's results go on it). */
	lastId: string | undefined;
	/** A reply ended: whether Winku stopped it itself (runaway, thought too long). */
	onEnded: ((info: { id: string; stopped: boolean }) => void) | undefined;
	/** THINK_CAP_MS, shorter in tests (faux `thinkCapMs`). */
	thinkCapMs = THINK_CAP_MS;
	private capTimer: ReturnType<typeof setTimeout> | undefined;
	private readonly ended = new Set<string>();
	/** Prompt ids (queued or active) whose reply will be read aloud. */
	private readonly spoken = new Set<string>();
	/** Scheduled runs and dictated prompts by id, until their reply ends: what the task tools need. */
	private readonly promptInfo = new Map<string, { scheduled: ScheduledRun | undefined; promptSpoken: boolean }>();

	constructor(
		private readonly emit: (event: Event) => void,
		private readonly onContextChanged: () => void,
		private readonly onCompacted: (ok: boolean) => void,
	) {}

	/** The reply currently being produced (tools run inside it). */
	get activeId(): string | undefined {
		return this.active?.id;
	}

	/** The active reply is a scheduled run: its job. */
	get activeScheduled(): ScheduledRun | undefined {
		return this.active?.scheduled;
	}

	/** The active reply's prompt was dictated. */
	get activePromptSpoken(): boolean {
		return this.active?.promptSpoken === true;
	}

	get busy(): boolean {
		return !!this.active || this.queue.length > 0 || !!this.session?.isStreaming;
	}

	attach(session: AgentSession): () => void {
		this.session = session;
		return session.subscribe((event) => this.handle(event));
	}

	/**
	 * Start a reply, or steer the one running: pi delivers the message once the current step ends
	 * (tool calls returned, or the streamed text finished), before the next model call. The running
	 * reply then ends and this prompt's id carries the rest of the run. Returns whether it steered.
	 */
	prompt(command: PromptCommand, recalled = ""): boolean {
		const session = this.session;
		if (!session) throw new Error("Engine is not configured");
		const images: ImageContent[] = (command.images ?? []).map((image) => ({
			type: "image",
			data: image.data,
			mimeType: image.mimeType,
		}));
		const steered = this.busy;
		this.queue.push(command.id);
		if (command.speak) this.spoken.add(command.id);
		this.promptInfo.set(command.id, { scheduled: command.scheduled, promptSpoken: command.spoken === true });
		if (!steered) this.emit({ type: "thinking", id: command.id });
		const stopped = !steered && lastTurnStopped(session.messages as { role: string; stopReason?: string }[]);
		session
			.prompt(userMessageText(command, recalled, stopped), {
				images,
				expandPromptTemplates: false,
				...(steered ? { streamingBehavior: "steer" as const } : {}),
			})
			.catch((error) => this.fail(command.id, error));
		return steered;
	}

	/** Stop the run and drop undelivered steering messages. Every pending reply gets reply_end aborted:true. */
	async abort(): Promise<void> {
		const session = this.session;
		if (!session) return;
		session.clearQueue();
		await session.abort();
		// If pi had nothing running (e.g. the prompt was still being set up), close what's left.
		if (!session.isStreaming) this.settle(true);
	}

	private fail(id: string, error: unknown): void {
		if (this.ended.has(id)) return;
		const e = errorOf(error);
		this.queue = this.queue.filter((q) => q !== id);
		this.emit({ type: "error", id, errorKind: e.kind, message: e.message });
		if (this.active?.id === id) {
			const active = this.active;
			this.active = undefined;
			this.end(active, false);
		} else {
			this.ended.add(id);
			this.spoken.delete(id);
			this.promptInfo.delete(id);
			this.emit({ type: "reply_end", id, text: "", aborted: false });
		}
	}

	private end(reply: ActiveReply, aborted: boolean): void {
		if (this.ended.has(reply.id)) return;
		this.ended.add(reply.id);
		this.lastId = reply.id;
		this.onEnded?.({ id: reply.id, stopped: reply.stopped === true });
		this.spoken.delete(reply.id);
		this.promptInfo.delete(reply.id);
		// Nothing written after the <say> block: the said text is the reply.
		if (!aborted && !reply.error && !reply.text.trim() && reply.lastSaid) {
			reply.text = reply.lastSaid;
			this.emit({ type: "text_delta", id: reply.id, delta: reply.lastSaid });
		}
		if (reply.error) this.emit({ type: "error", id: reply.id, errorKind: reply.error.kind, message: reply.error.message });
		this.emit({
			type: "reply_end",
			id: reply.id,
			text: reply.text.trimEnd(),
			aborted,
			...(reply.mood ? { mood: reply.mood } : {}),
		});
	}

	/** Winku stops the run itself and ends the reply with `message` (shown as an error, not "Stopped"). */
	private stopWith(active: ActiveReply, message: string): void {
		this.disarmCap();
		active.error = { message, kind: "model" };
		active.stopped = true;
		this.session?.clearQueue();
		void this.session?.abort();
	}

	private armCap(active: ActiveReply): void {
		this.disarmCap();
		this.capTimer = setTimeout(() => {
			if (this.active === active) this.stopWith(active, THOUGHT_TOO_LONG);
		}, this.thinkCapMs);
	}

	private disarmCap(): void {
		clearTimeout(this.capTimer);
		this.capTimer = undefined;
	}

	private settle(aborted: boolean): void {
		this.disarmCap();
		if (this.active) this.end(this.active, aborted);
		this.active = undefined;
		for (const id of this.queue) {
			if (this.ended.has(id)) continue;
			this.ended.add(id);
			this.spoken.delete(id);
			this.promptInfo.delete(id);
			this.emit({ type: "reply_end", id, text: "", aborted: true });
		}
		this.queue = [];
	}

	/** Written text of the current assistant message, through the mood stripper to text_delta. */
	private show(active: ActiveReply, raw: string): void {
		if (!raw || !active.stripper) return;
		let out = active.stripper.push(raw);
		if (!out) return;
		// Separate the text of consecutive assistant messages (around tool calls).
		if (active.text && !active.shown) out = `\n\n${out}`;
		active.shown = true;
		active.text += out;
		this.emit({ type: "text_delta", id: active.id, delta: out });
	}

	/** A tool call is streaming in. For `show`, send its title each time it grows (SPEC §3). */
	private drawing(active: ActiveReply, delta: { contentIndex: number; partial: { content: unknown[] } }): void {
		const block = delta.partial.content[delta.contentIndex] as { type?: string; id?: string; name?: string; arguments?: Record<string, unknown> } | undefined;
		if (block?.type !== "toolCall" || block.name !== "show" || !block.id) return;
		const title = typeof block.arguments?.title === "string" ? block.arguments.title.trim() : "";
		if (active.drawing.get(block.id) === title && active.drawing.has(block.id)) return;
		active.drawing.set(block.id, title);
		this.emit({ type: "drawing", id: active.id, toolCallId: block.id, title });
	}

	/** A tool call grew past its RUNAWAY limit while streaming: stop the run (it ends as aborted, so pi drops it). */
	private ranAway(active: ActiveReply, delta: { contentIndex: number; delta: string; partial: { content: unknown[] } }): boolean {
		if (active.stopped) return true;
		const chars = (active.toolChars ??= new Map());
		const size = (chars.get(delta.contentIndex) ?? 0) + delta.delta.length;
		chars.set(delta.contentIndex, size);
		const name = (delta.partial.content[delta.contentIndex] as { name?: string } | undefined)?.name ?? "";
		if (size <= (SHELL_TOOLS.has(name) ? RUNAWAY_COMMAND_CHARS : RUNAWAY_TOOL_CHARS)) return false;
		this.stopWith(active, RAN_AWAY);
		return true;
	}

	private said(active: ActiveReply, blocks: string[]): void {
		for (const text of blocks) {
			// A mood tag belongs at the very end of the reply, but models slip it in anywhere.
			const { text: clean, mood } = stripMood(text);
			if (mood) active.mood = mood;
			if (!clean) continue;
			active.lastSaid = clean;
			this.emit({ type: "say", id: active.id, text: clean });
		}
	}

	private handle(event: AgentSessionEvent): void {
		switch (event.type) {
			case "message_start": {
				if (event.message.role === "user") {
					const id = this.queue.shift();
					if (this.active && this.active.id !== id) this.end(this.active, false);
					this.active = id
						? {
								id,
								text: "",
								mood: undefined,
								stripper: undefined,
								speak: this.spoken.has(id),
								say: undefined,
								lastSaid: undefined,
								shown: false,
								error: undefined,
								tools: new Map(),
								drawing: new Map(),
								scheduled: this.promptInfo.get(id)?.scheduled,
								promptSpoken: this.promptInfo.get(id)?.promptSpoken === true,
							}
						: undefined;
					// The first turn_start comes before this message, so the cap starts here for it.
					if (this.active) this.armCap(this.active);
				} else if (event.message.role === "assistant" && this.active) {
					this.active.stripper = new MoodStripper();
					this.active.say = this.active.speak ? new SayStripper() : undefined;
					this.active.shown = false;
					this.active.toolChars = new Map();
				}
				return;
			}
			case "turn_start":
				if (this.active) {
					this.emit({ type: "thinking", id: this.active.id });
					this.armCap(this.active);
				}
				return;
			case "message_update": {
				const active = this.active;
				const delta = event.assistantMessageEvent;
				if (active && (delta.type === "text_delta" || delta.type === "toolcall_start")) this.disarmCap();
				if (active && delta.type === "toolcall_delta" && this.ranAway(active, delta)) return;
				if (active && (delta.type === "toolcall_start" || delta.type === "toolcall_delta")) return this.drawing(active, delta);
				if (active && delta.type === "thinking_delta") {
					if (delta.delta) this.emit({ type: "thinking_delta", id: active.id, delta: delta.delta });
					return;
				}
				if (!active?.stripper || delta.type !== "text_delta") return;
				if (!active.say) return this.show(active, delta.delta);
				const out = active.say.push(delta.delta);
				this.said(active, out.said);
				this.show(active, out.shown);
				return;
			}
			case "message_end": {
				const active = this.active;
				const message = event.message;
				if (!active || message.role !== "assistant") return;
				this.disarmCap();
				if (active.say) {
					const out = active.say.finish();
					this.said(active, out.said);
					this.show(active, out.shown);
					active.say = undefined;
				}
				const finished = active.stripper?.finish();
				if (finished?.tail) {
					active.text += finished.tail;
					this.emit({ type: "text_delta", id: active.id, delta: finished.tail });
				}
				const mood = finished?.mood;
				if (mood) active.mood = mood;
				active.stripper = undefined;
				if (message.stopReason === "error") {
					const text = message.errorMessage ?? "The model returned an error";
					active.error = { message: text, kind: classifyError(text) };
				} else if (message.stopReason !== "aborted") {
					active.error = undefined;
				}
				if (message.stopReason === "length" && message.content.some((block) => block.type === "toolCall")) {
					// A tool call cut off by the output limit: pi fails it and asks the model again,
					// which can think just as long and be cut off again. Stop here and say why.
					this.stopWith(active, OUT_OF_ROOM);
				} else if (message.stopReason === "length") {
					// Hit the output limit: say so at the end of the text, so it isn't mistaken for the whole answer.
					const note = `${active.text ? "\n\n" : ""}${CUT_OFF_NOTE}`;
					active.text += note;
					active.shown = true;
					this.emit({ type: "text_delta", id: active.id, delta: note });
				}
				return;
			}
			case "tool_execution_start": {
				const active = this.active;
				if (!active) return;
				const summary = toolSummary(event.toolName, event.args);
				active.tools.set(event.toolCallId, summary);
				this.emit({ type: "tool_start", id: active.id, toolCallId: event.toolCallId, name: event.toolName, summary });
				return;
			}
			case "tool_execution_end": {
				const active = this.active;
				if (!active) return;
				this.emit({
					type: "tool_end",
					id: active.id,
					toolCallId: event.toolCallId,
					ok: !event.isError,
					summary: active.tools.get(event.toolCallId) ?? event.toolName,
				});
				return;
			}
			case "agent_settled":
				// A run Winku stopped itself ends with its error, not as stopped by the user.
				this.settle(event.aborted && !this.active?.stopped);
				this.onContextChanged();
				return;
			case "compaction_start":
				this.emit({ type: "compaction_start", reason: event.reason });
				return;
			case "compaction_end": {
				const ok = !!event.result && !event.aborted;
				this.emit({ type: "compaction_end", ok, ...(event.result?.summary ? { summary: event.result.summary } : {}) });
				this.onCompacted(ok);
				this.onContextChanged();
				return;
			}
		}
	}
}
