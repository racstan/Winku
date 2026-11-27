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
	// Dark hair with a soft sheen, so it reads on any wallpaper; warm brown on a light face.
	const ink = $derived(light ? { hi: "#7a5a44", lo: "#4a3426", rim: "rgb(255 255 255 / 0.5)" } : { hi: "#4d4360", lo: "#251f2e", rim: "rgb(255 255 255 / 0.3)" });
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
		{#each shapes.fills as d}
			<path {d} fill="url(#{uid}-hair)" stroke={ink.rim} stroke-width="0.8" stroke-linejoin="round" />
		{/each}
		{#if shapes.tie}
			<ellipse cx={shapes.tie.cx} cy={shapes.tie.cy} rx={shapes.tie.rx} ry={shapes.tie.ry} fill="#ff8aa8" />
		{/if}
		{#if shapes.shine}
			<path d={shapes.shine} fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity="0.32" />
		{/if}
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
