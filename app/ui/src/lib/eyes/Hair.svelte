<script lang="ts">
	// Hair on top of the pill (SPEC §4, add-ons), outside it like hair on a head. Put it inside a
	// positioned box the size of the pill: it sits centred on that box's top edge and comes down
	// onto it a little. SVG only, no timer or animation of its own.
	import type { HairId } from "../appearance.ts";
	import { HAIR_VIEW, hairOverlap, hairShapes } from "./addons.ts";

	let { kind, pillW, light = false }: { kind: HairId; pillW: number; light?: boolean } = $props();

	const uid = $props.id();
	const shapes = $derived(hairShapes(kind));
	const height = $derived((pillW * HAIR_VIEW.h) / HAIR_VIEW.w);
	// Dark plum-slate hair with subtle layered shadow and sheen on dark themes; warm chestnut brown on light themes.
	const ink = $derived(
		light
			? { hi: "#825e46", lo: "#4b3424", shade: "#3b281c", edge: "rgb(42 26 16 / 0.22)", strand: "rgb(36 22 14 / 0.32)" }
			: { hi: "#524668", lo: "#221c2c", shade: "#191422", edge: "rgb(255 255 255 / 0.16)", strand: "rgb(14 10 20 / 0.42)" },
	);
</script>

{#if kind !== "none"}
	<svg
		class="hair"
		viewBox="0 0 {HAIR_VIEW.w} {HAIR_VIEW.h}"
		width={pillW}
		{height}
		style:bottom="calc(100% - {hairOverlap(pillW)}px)"
		aria-hidden="true"
	>
		<defs>
			<linearGradient id="{uid}-hair" x1="0" y1="0" x2="0" y2="1">
				<stop offset="0" stop-color={ink.hi} />
				<stop offset="1" stop-color={ink.lo} />
			</linearGradient>
		</defs>
		{#each shapes.back as d}
			<path {d} fill={ink.shade} stroke="none" />
		{/each}
		{#each shapes.fills as d}
			<path {d} fill="url(#{uid}-hair)" stroke={ink.edge} stroke-width="0.45" stroke-linejoin="round" />
		{/each}
		{#each shapes.strands as d}
			<path {d} fill="none" stroke={ink.strand} stroke-width="0.7" stroke-linecap="round" />
		{/each}
		{#if shapes.tie}
			<path d={shapes.tie.path} fill="#ff8aa8" stroke="rgb(130 35 65 / 0.28)" stroke-width="0.35" stroke-linejoin="round" />
			<path d={shapes.tie.highlight} fill="none" stroke="#fff" stroke-width="0.65" stroke-linecap="round" opacity="0.45" />
		{/if}
		{#each shapes.shines as d}
			<path {d} fill="none" stroke="#fff" stroke-width="1" stroke-linecap="round" opacity="0.24" />
		{/each}
	</svg>
{/if}

<style>
	.hair {
		position: absolute;
		left: 50%;
		translate: -50% 0;
		display: block;
		overflow: visible;
		pointer-events: none;
		z-index: 2;
	}
</style>
