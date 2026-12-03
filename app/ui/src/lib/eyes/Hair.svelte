<script lang="ts">
	// Hair on top of the pill (SPEC §4, Appearance), outside it like hair on a head. Put it inside a
	// positioned box the size of the pill: it sits centred on that box's top edge and comes down
	// onto it a little. SVG only, no timer or animation of its own.
	import { DEFAULT_HAIR_COLOUR, type HairId, hairInk } from "../appearance.ts";
	import { HAIR_VIEW, hairOverlap, hairShapes } from "./addons.ts";

	let { kind, pillW, colour = DEFAULT_HAIR_COLOUR }: { kind: HairId; pillW: number; colour?: string } = $props();

	const uid = $props.id();
	const shapes = $derived(hairShapes(kind));
	const height = $derived((pillW * HAIR_VIEW.h) / HAIR_VIEW.w);
	// One colour makes the whole look: a gradient lighter on top, a deeper shade behind, darker
	// strands and a soft sheen.
	const ink = $derived(hairInk(colour));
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
			<!-- In the box's own units, so every curl and lock shares one light from above. -->
			<linearGradient id="{uid}-hair" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={HAIR_VIEW.h}>
				<stop offset="0" stop-color={ink.hi} />
				<stop offset="1" stop-color={ink.lo} />
			</linearGradient>
		</defs>
		{#each shapes.back as d}
			<path {d} fill={ink.shade} stroke={ink.edge} stroke-width="0.4" stroke-linejoin="round" />
		{/each}
		{#each shapes.fills as d}
			<path {d} fill="url(#{uid}-hair)" stroke={shapes.outline === false ? "none" : ink.edge} stroke-width="0.5" stroke-linejoin="round" />
		{/each}
		{#each shapes.strands as d}
			<path {d} fill="none" stroke={ink.strand} stroke-width="0.8" stroke-linecap="round" opacity="0.7" />
		{/each}
		{#if shapes.tie}
			<path d={shapes.tie.path} fill="#ff8aa8" stroke="rgb(130 35 65 / 0.3)" stroke-width="0.4" stroke-linejoin="round" />
			<path d={shapes.tie.highlight} fill="none" stroke="#fff" stroke-width="0.7" stroke-linecap="round" opacity="0.5" />
		{/if}
		{#each shapes.shines as d}
			<path {d} fill="none" stroke="#fff" stroke-width="1.1" stroke-linecap="round" opacity={ink.shine} />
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
