// The model's reasoning, kept apart from the reply text: shown faintly under "Thinking",
// never saved into the transcript and never spoken (SPEC "Thinking preview").

/** The reasoning of one reply, as far as the preview needs it. */
export interface ReasoningState {
	/** Reasoning so far; bursts (before and between tool steps) are separated by a blank line. */
	reasoning?: string;
	/** True while the model is still reasoning; false once text or a tool step has begun. */
	reasoningLive?: boolean;
}

/** A reply keeps at most this much reasoning (the newest part) so a long think stays cheap. */
export const MAX_REASONING = 40_000;

/** A thinking_delta arrived. */
export function addReasoning(reply: ReasoningState, delta: string): void {
	if (!delta) return;
	const gap = reply.reasoning && !reply.reasoningLive ? "\n\n" : "";
	const next = (reply.reasoning ?? "") + gap + delta;
	reply.reasoning = next.length > MAX_REASONING ? next.slice(next.length - MAX_REASONING) : next;
	reply.reasoningLive = true;
}

/** Text or a tool step began, or the reply ended: the preview folds. */
export function foldReasoning(reply: ReasoningState): void {
	if (reply.reasoningLive) reply.reasoningLive = false;
}

/** The folded line: the newest paragraph on one line, whitespace squeezed. */
export function oneLine(reasoning: string): string {
	const paragraphs = reasoning.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
	return paragraphs[paragraphs.length - 1] ?? "";
}
