<script lang="ts">
	// The face (SPEC §4, Appearance > Skin): the chosen skin tone, or the default dark face when none,
	// filling the pill behind the eyes, mouth and nose and leaving a thin rim of the pill round it.
	// It never follows the theme, so the face looks the same on every theme. Drawn inside the eye pair box
	// (Eyes.svelte), centred on it like the pill is, so it sits at the eyes' corner in the open bar
	// too; the bar itself, its text and the bubbles keep the theme. No animation.
	import { faceInk } from "../appearance.ts";

	let { tone, eyeSize, width, height }: { tone: string | null; eyeSize: number; width: number; height: number } = $props();

	// The pill is about 4.6 × 2.8 eye sizes (stage.ts SIZES); the face leaves a rim of ~0.14.
	const w = $derived(eyeSize * 4.6 - eyeSize * 0.3);
	const h = $derived(eyeSize * 2.8 - eyeSize * 0.28);
	const ink = $derived(faceInk(tone));
</script>

<div
	class="skin"
	aria-hidden="true"
	style:width="{w}px"
	style:height="{h}px"
	style:left="{width / 2 - w / 2}px"
	style:top="{height / 2 - h / 2}px"
	style:--hi={ink.hi}
	style:--lo={ink.lo}
	style:--edge={ink.edge}
></div>

<style>
	.skin {
		position: absolute;
		border-radius: 999px;
		pointer-events: none;
		background: radial-gradient(ellipse 75% 80% at 50% 30%, var(--hi), var(--lo));
		box-shadow:
			inset 0 0 0 1px color-mix(in srgb, var(--edge) 55%, transparent),
			inset 0 -3px 6px color-mix(in srgb, var(--edge) 35%, transparent);
		transition: background 200ms ease;
	}
</style>
