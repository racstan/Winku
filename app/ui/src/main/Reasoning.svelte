<script lang="ts">
	// The model's reasoning under "Thinking": faint, three lines, newest text in view. Once the
	// answer or a tool step starts it folds to one line; clicking that line opens it all.
	import { oneLine } from "./reasoning.ts";

	let { text, live }: { text: string; live: boolean } = $props();

	let open = $state(false);
	let box = $state<HTMLElement>();

	// Follow the newest text while thinking, while it grows. An opened box starts at the top. No
	// smooth scrolling, so reduced-motion needs nothing more.
	$effect(() => {
		text;
		if (box && live) box.scrollTop = box.scrollHeight;
	});
</script>

{#if live}
	<p class="live" bind:this={box} aria-label="Reasoning so far">{text}</p>
{:else}
	<div class="folded">
		<button type="button" class="line" aria-expanded={open} aria-controls="reasoning-full" onclick={() => (open = !open)}>
			<span class="what">Reasoning</span><span class="one">{oneLine(text)}</span>
		</button>
		{#if open}
			<div id="reasoning-full" class="full" bind:this={box} role="region" aria-label="Full reasoning">{text}</div>
		{/if}
	</div>
{/if}

<style>
	.live,
	.full {
		margin: 0;
		color: var(--faint);
		font-size: 12px;
		line-height: 1.45;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		overflow-y: auto;
		scrollbar-width: none;
	}
	.live {
		max-height: calc(1.45em * 3);
		overflow-y: hidden;
	}
	.folded {
		display: grid;
		gap: 4px;
		min-width: 0;
		margin-bottom: 6px;
	}
	.line {
		display: flex;
		align-items: baseline;
		gap: 8px;
		min-width: 0;
		padding: 0;
		border: 0;
		background: none;
		color: var(--faint);
		font: inherit;
		font-size: 12px;
		text-align: left;
		cursor: pointer;
	}
	.line:hover .one,
	.line:focus-visible .one {
		color: var(--muted);
	}
	.what {
		flex: none;
		font-weight: 600;
	}
	.one {
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.full {
		max-height: 160px;
		padding: 8px 10px;
		border-radius: 8px;
		background: var(--code-bg);
		scrollbar-width: thin;
	}
</style>
