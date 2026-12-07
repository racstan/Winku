<script lang="ts">
	// The current reply under the bar: tools, streamed markdown with any visuals in it, errors,
	// memory saves.
	import Markdown from "../lib/Markdown.svelte";
	import Visual from "./Visual.svelte";
	import { replyParts } from "./visuals.ts";
	import { pickVariant } from "../lib/eyes/life.ts";
	import Reasoning from "./Reasoning.svelte";
	import Working from "./Working.svelte";
	import type { MainState, Reply } from "./state.svelte.ts";

	let { app, reply }: { app: MainState; reply: Reply } = $props();

	// A tool step arrives one of three ways, chosen once per step and never the same as the step before.
	const WAYS = ["a", "b", "c"] as const;
	const ways = new Map<string, (typeof WAYS)[number]>();
	let lastWay: (typeof WAYS)[number] | undefined;
	function toolWay(id: string) {
		let way = ways.get(id);
		if (!way) ways.set(id, (way = lastWay = pickVariant(WAYS, lastWay, Math.random())));
		return way;
	}

	const asking = $derived(reply.permissions?.some((ask) => !ask.decided) ?? false);
	/** "Thinking" with its timer: nothing written yet, nothing asked, no tool running or visual drawing. */
	const showWorking = $derived(
		!reply.text && !reply.done && !reply.error && !asking && !reply.drawing && !reply.tools.some((tool) => tool.ok === null),
	);
	const fixable = $derived(reply.error && (reply.error.kind === "auth" || reply.error.kind === "config"));

	/** The finished reply as plain words, for screen readers: one announcement, not every delta. */
	const announcement = $derived(
		reply.done && reply.text.trim()
			? `Reply: ${reply.text.replace(/```[\s\S]*?```/g, " (code) ").replace(/[*_`#>\[\]]/g, "").slice(0, 600)}`
			: "",
	);

	/** What "always" will cover, in words: a command, a file, an app (ARCHITECTURE.md "Agent tools"). */
	function alwaysLabel(tool: string): string {
		if (tool === "powershell" || tool === "bash" || tool === "watch") return "Always allow this command";
		if (tool === "write" || tool === "edit") return "Always allow changes to this file";
		if (tool === "open") return "Always allow opening this";
		if (tool.startsWith("clipboard")) return "Always allow clipboard changes";
		if (tool.startsWith("desktop")) return "Always allow in this app";
		if (tool === "memory_save") return "Always allow saving to memory";
		return "Always allow";
	}

	/** The prompt takes focus so Enter allows once and Esc declines, without reaching for the mouse. */
	function focusOnShow(node: HTMLElement) {
		queueMicrotask(() => node.focus());
	}
</script>

<p class="sr-only" aria-live="polite">{announcement}</p>

<div class="reply">
	{#if reply.title}
		<p class="label">{reply.title}</p>
	{/if}

	{#each reply.tools as tool (tool.toolCallId)}
		<details class="tool way-{toolWay(tool.toolCallId)}" class:failed={tool.ok === false} class:running={tool.ok === null}>
			<summary title={tool.summary}>
				<span class="verb" class:shimmer={tool.ok === null && !asking}>{tool.ok === null ? (asking ? "Wants to run" : "Running") : tool.ok ? "Ran" : "Failed"} {tool.name}</span>
				<span class="arg mono">{tool.summary}</span>
			</summary>
			<pre>{tool.summary}</pre>
		</details>
	{/each}

	{#if showWorking}
		<Working label="Thinking" since={reply.startedAt} slow={{ onstop: () => app.stop(), highest: app.thinking === "max" }} />
	{/if}
	{#if reply.reasoning}
		<Reasoning text={reply.reasoning} live={reply.reasoningLive === true && !reply.done} />
	{/if}

	{#if reply.visuals?.length}
		{#each replyParts(reply.text, reply.visuals) as part, i (part.kind === "visual" ? part.visual.requestId : `text-${i}`)}
			{#if part.kind === "visual"}
				<Visual handlers={app.visualHandlers} visual={part.visual} />
			{:else}
				<Markdown text={part.text} />
			{/if}
		{/each}
	{:else if reply.text}
		<Markdown text={reply.text} />
	{:else if !reply.done && !reply.error}
		{#if asking}
			<p class="waiting">Waiting for you</p>
		{/if}
	{/if}

	{#if reply.drawing && !reply.done}
		<!-- A visual being written: one line, no empty frame (SPEC §3). -->
		<p class="drawing" role="status"><span class="shimmer">Drawing</span>{#if reply.drawing.title}<span class="what">{reply.drawing.title}</span>{/if}</p>
	{/if}

	{#if reply.aborted}
		<p class="note">Stopped.</p>
	{/if}

	{#if reply.error}
		<div class="error" role="alert">
			<p>{reply.error.message}</p>
			{#if fixable}
				<button type="button" class="link" onclick={() => app.openSettings()}>Open Settings</button>
			{/if}
		</div>
	{/if}

	{#each reply.saved ?? [] as saved (saved.saveId)}
		<p class="note">
			{saved.what === "skill" ? (saved.undone ? "Removed" : "Winku learned") : saved.undone ? "Removed from memory" : "Saved to memory"}: {saved.title}
			{#if !saved.undone}
				<button type="button" class="link" onclick={() => app.undoMemory(saved.saveId)}>Undo</button>
			{/if}
		</p>
	{/each}
	{#each reply.permissions ?? [] as ask (ask.requestId)}
		<div class="ask" role="alertdialog" aria-label="Allow {ask.tool}?">
			<p class="mono">{ask.summary}</p>
			{#if ask.decided}
				<p class="note">{ask.decided === "deny" ? "Declined." : ask.decided === "always" ? "Allowed, and won't ask again." : "Allowed once."}</p>
			{:else}
				<div class="choices">
					<button type="button" class="accept" use:focusOnShow onclick={() => app.decidePermission(ask, "allow_once")}>Allow once</button>
					<button type="button" onclick={() => app.decidePermission(ask, "always")}>{alwaysLabel(ask.tool)}</button>
					<button type="button" onclick={() => app.decidePermission(ask, "deny")}>Deny</button>
				</div>
			{/if}
		</div>
	{/each}

	{#each reply.proposals ?? [] as proposal (proposal.proposalId)}
		<div class="proposal">
			<p>
				{proposal.current ? "Change" : "Create"} your <strong>{proposal.profile}</strong> voice: {proposal.reason}
			</p>
			<details>
				<summary>Show the new profile</summary>
				<pre class="mono">{proposal.content}</pre>
			</details>
			{#if proposal.decided}
				<p class="note">{proposal.decided === "accepted" ? "Saved." : "Dismissed."}</p>
			{:else}
				<div class="choices">
					<button type="button" class="accept" onclick={() => app.decideProposal(proposal, true)}>Accept</button>
					<button type="button" class="dismiss" onclick={() => app.decideProposal(proposal, false)}>Dismiss</button>
				</div>
			{/if}
		</div>
	{/each}
</div>

<style>
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.drawing {
		display: flex;
		align-items: baseline;
		gap: 8px;
		margin: 0;
		font-size: 13px;
	}
	.drawing .what {
		overflow: hidden;
		color: var(--faint);
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.ask {
		display: grid;
		gap: 8px;
		padding: 12px 0 0;
		border-top: 1px solid var(--line);
	}
	.ask p {
		margin: 0;
		font-size: 12px;
		overflow-wrap: anywhere;
	}
	.proposal {
		display: grid;
		gap: 6px;
		padding-top: 8px;
		border-top: 1px solid var(--line);
		font-size: 13px;
	}
	.proposal p {
		margin: 0;
		text-wrap: pretty;
	}
	.proposal summary {
		color: var(--muted);
		font-size: 12px;
		cursor: pointer;
	}
	.proposal pre {
		margin: 6px 0 0;
		max-height: 160px;
		overflow: auto;
		padding: 8px 10px;
		border-radius: 8px;
		background: var(--code-bg);
		overflow-wrap: anywhere;
		font-size: 12px;
		white-space: pre-wrap;
	}
	.choices {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}
	.choices button {
		min-height: 32px;
		padding: 0 12px;
		border-radius: 999px;
		border: 0;
		background: rgb(var(--ink) / 0.08);
		font-size: 12px;
		cursor: pointer;
	}
	.choices .accept {
		background: var(--accent);
		color: var(--on-accent);
		font-weight: 600;
	}
	.reply {
		grid-template-columns: minmax(0, 1fr);
		min-width: 0;
		overflow-wrap: anywhere;
		display: grid;
		gap: 6px;
	}
	.label {
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		color: var(--muted);
	}
	/* A tool call: what it did, then the command in a mono chip. Click for the whole command. */
	.tool {
		min-width: 0;
		max-width: 100%;
		margin: 0;
		color: var(--muted);
		font-size: 12px;
		white-space: normal;
		overflow-wrap: anywhere;
	}
	.tool summary {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		padding: 2px 0;
		cursor: pointer;
		list-style: none;
	}
	.tool summary::-webkit-details-marker {
		display: none;
	}
	.verb {
		flex: none;
		font-weight: 600;
	}
	.verb:not(.shimmer) {
		color: var(--text);
	}
	.arg {
		min-width: 0;
		padding: 2px 7px;
		border-radius: 6px;
		background: rgb(var(--ink) / 0.06);
		color: var(--muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tool[open] .arg {
		display: none;
	}
	.tool pre {
		margin: 4px 0 6px;
		padding: 8px 10px;
		border-radius: 8px;
		background: var(--code-bg);
		font-family: var(--mono);
		font-size: 11px;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.tool.failed .verb {
		color: var(--error);
	}
	.tool.way-a {
		animation: tool-rise 240ms cubic-bezier(0.3, 1.3, 0.5, 1) both;
	}
	.tool.way-b {
		animation: tool-slide 240ms cubic-bezier(0.3, 1.3, 0.5, 1) both;
	}
	.tool.way-c {
		animation: tool-grow 260ms cubic-bezier(0.3, 1.4, 0.5, 1) both;
		transform-origin: 0 50%;
	}
	/* A failed step shakes once, quickly. */
	.tool.failed .verb {
		animation: tool-fail 360ms ease-in-out;
	}
	@keyframes tool-rise {
		from {
			opacity: 0;
			translate: 0 6px;
		}
	}
	@keyframes tool-slide {
		from {
			opacity: 0;
			translate: -10px 0;
		}
	}
	@keyframes tool-grow {
		from {
			opacity: 0;
			scale: 0.9 0.8;
		}
	}
	@keyframes tool-fail {
		25% {
			translate: -3px 0;
		}
		60% {
			translate: 3px 0;
		}
	}
	.waiting,
	.note {
		margin: 0;
		color: var(--muted);
		font-size: 13px;
	}
	.error {
		display: flex;
		gap: 12px;
		align-items: baseline;
		flex-wrap: wrap;
		color: var(--error);
	}
	.error p {
		margin: 0;
	}
	.link {
		padding: 0;
		border: 0;
		background: none;
		color: var(--accent);
		cursor: pointer;
		text-decoration: underline;
		text-underline-offset: 0.2em;
		font-size: 13px;
	}
</style>
