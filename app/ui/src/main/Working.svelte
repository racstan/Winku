<script lang="ts">
	// What shows while the agent works and nothing has come back yet: the label shimmers and the
	// time since the ask counts up. The timer only runs while this is on screen.
	import { untrack } from "svelte";

	/**
	 * `since`: when the work started, ms since the epoch; defaults to when this appeared. `slow`:
	 * after SLOW_MS a faint note says it is taking a while, with a Stop button (and, at the highest
	 * thinking level, that a lower one answers sooner).
	 */
	let { label, since, slow }: { label: string; since?: number; slow?: { onstop: () => void; highest: boolean } } = $props();

	/** When the note that it is taking a while appears, ms. */
	const SLOW_MS = 60_000;

	const start = untrack(() => since ?? Date.now());
	let now = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 100);
		return () => clearInterval(timer);
	});

	const elapsed = $derived.by(() => {
		const s = Math.max(0, (now - start) / 1000);
		return s < 60 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}m ${Math.floor(s % 60)}s`;
	});
</script>

<p class="working" role="status"><span class="shimmer">{label}</span><span class="elapsed mono" aria-hidden="true">{elapsed}</span></p>
{#if slow && now - start >= SLOW_MS}
	<p class="slow">
		<span>Taking a while.{slow.highest ? " A lower thinking level answers sooner." : ""}</span>
		<button type="button" onmousedown={(event) => event.preventDefault()} onclick={() => slow.onstop()}>Stop</button>
	</p>
{/if}

<style>
	.working {
		display: flex;
		align-items: baseline;
		gap: 8px;
		margin: 0;
		font-size: 13px;
	}
	.slow {
		display: flex;
		align-items: baseline;
		gap: 8px;
		margin: 2px 0 0;
		color: var(--faint);
		font-size: 12px;
	}
	.slow button {
		padding: 0;
		border: 0;
		background: none;
		color: var(--muted);
		font: inherit;
		text-decoration: underline;
		cursor: pointer;
	}
	.elapsed {
		color: var(--faint);
		font-variant-numeric: tabular-nums;
	}
</style>
