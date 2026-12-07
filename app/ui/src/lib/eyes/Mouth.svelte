<script lang="ts">
	// The mouth and nose (SPEC §4, Appearance; docs/EYES.md "The mouth and nose"). Drawn inside the
	// eye pair (Eyes.svelte) so they tilt and turn with it, sized from the eye size, in the eye
	// colour. Every look has its own mouth (mouth.ts); one look morphs into the next with a CSS
	// transition on the path. The only loops are the talking mouth, a listening pulse, slow sleepy
	// breathing and the curious nose twitch, and only while `animate` is on and motion is allowed.
	import type { MouthId, MustacheId, NoseId } from "../appearance.ts";
	import type { EyeState } from "./look.ts";
	import { MOUTH_VIEW, mouthArt, mouthPose, NOSE_VIEW, noseArt, nosePose } from "./mouth.ts";

	let {
		mouth,
		nose,
		expression,
		colour,
		eyeSize,
		width,
		mustache = "none",
		animate = false,
		reduceMotion = false,
		shift = null,
	}: {
		mouth: MouthId;
		nose: NoseId;
		expression: EyeState;
		colour: string;
		eyeSize: number;
		/** Width of the eye pair box, px: the mouth and nose sit on its middle. */
		width: number;
		/** A mustache covers the top of the mouth, so the mouth sits a little lower under one. */
		mustache?: MustacheId;
		animate?: boolean;
		reduceMotion?: boolean;
		/** A small side shift (eye-size units) and tilt (deg) of the mouth: a thoughtful purse. */
		shift?: [number, number] | null;
	} = $props();

	const uid = $props.id();
	// One mouth unit is 0.042 eye sizes; one nose unit 0.032.
	const mw = $derived(MOUTH_VIEW.w * 0.042 * eyeSize);
	const mh = $derived(MOUTH_VIEW.h * 0.042 * eyeSize);
	const mTop = $derived(eyeSize * (1.4 + (mustache !== "none" ? 0.1 : 0)));
	const nw = $derived(NOSE_VIEW.w * 0.032 * eyeSize);
	const nh = $derived(NOSE_VIEW.h * 0.032 * eyeSize);
	const nTop = $derived(eyeSize * 1.29);

	const pose = $derived(mouthPose(expression));
	const art = $derived(mouthArt(mouth, pose));
	const np = $derived(nosePose(expression));
	const nart = $derived(noseArt(nose));
	const moving = $derived(animate && !reduceMotion);
	const loop = $derived(!moving ? "" : pose.talk ? "talk" : expression === "listening" ? "pulse" : expression === "sleeping" ? "breathe" : "");
	const cartoon = $derived(mouth === "cartoon");
	const pathStyle = $derived(art.d ? `path("${art.d}")` : undefined);
</script>

{#if nose !== "none"}
	<svg
		class="nose"
		class:still={reduceMotion}
		class:twitch={moving && np.twitch}
		viewBox="0 0 {NOSE_VIEW.w} {NOSE_VIEW.h}"
		width={nw}
		height={nh}
		style:left="{width / 2 - nw / 2}px"
		style:top="{nTop}px"
		style:--c={colour}
		aria-hidden="true"
	>
		<g class="nose-pose" style:transform="translateY({np.dy}px) scale({np.sx}, {np.sy})">
			{#each nart.fills as d}<path {d} fill={colour} opacity="0.85" />{/each}
			{#each nart.strokes as d}<path {d} fill="none" stroke={colour} stroke-width="1.3" stroke-linecap="round" opacity="0.7" />{/each}
			{#if nart.shine}<circle cx={nart.shine.cx} cy={nart.shine.cy} r={nart.shine.r} fill="#fff" opacity="0.7" />{/if}
		</g>
		<g class="wrinkle" class:on={np.wrinkle}>
			<path d="M 3 1.4 Q 4.4 0.4 5.4 1.2 M 6.6 1.2 Q 7.6 0.4 9 1.4" fill="none" stroke={colour} stroke-width="0.8" stroke-linecap="round" opacity="0.6" />
		</g>
	</svg>
{/if}

{#if mouth !== "none"}
	<svg
		class="mouth"
		class:still={reduceMotion}
		viewBox="0 0 {MOUTH_VIEW.w} {MOUTH_VIEW.h}"
		width={mw}
		height={mh}
		style:left="{width / 2 - mw / 2}px"
		style:top="{mTop}px"
		style:--c={colour}
		style:translate={shift && !reduceMotion ? `${shift[0] * eyeSize}px 0` : undefined}
		style:rotate={shift && !reduceMotion ? `${shift[1]}deg` : undefined}
		aria-hidden="true"
	>
		<defs>
			<clipPath id="{uid}-in"><path d={art.d} style:d={pathStyle} /></clipPath>
		</defs>
		<g class="loop {loop}" style:transform-origin="{MOUTH_VIEW.cx}px {MOUTH_VIEW.cy - 2}px">
			<!-- The opening: dark in the cartoon style, a soft wash of the eye colour otherwise. -->
			<path
				class="lips"
				d={art.d}
				style:d={pathStyle}
				fill={cartoon ? "#4A1426" : colour}
				fill-opacity={mouth === "dot" ? 1 : cartoon ? (art.opened ? 0.92 : 0) : art.opened ? 0.24 : 0}
				stroke={mouth === "dot" ? "none" : colour}
				stroke-width={cartoon ? 2.5 : 2.1}
				stroke-linejoin="round"
				stroke-linecap="round"
			/>
			<g clip-path="url(#{uid}-in)">
				<path class="teeth" class:on={!!art.teeth} d={art.teeth ?? ""} fill="none" stroke="#fff" stroke-width={cartoon ? 3.2 : 1.4} opacity={cartoon ? 0.9 : 0.75} />
				{#if art.tongue}
					<ellipse class="tongue" cx={art.tongue.cx} cy={art.tongue.cy} rx={art.tongue.rx} ry={art.tongue.ry} fill="#FF7A9A" opacity={cartoon ? 1 : 0.85} />
				{/if}
			</g>
		</g>
	</svg>
{/if}

<style>
	.mouth,
	.nose {
		position: absolute;
		display: block;
		overflow: visible;
		pointer-events: none;
	}
	.mouth {
		transition:
			translate 360ms ease,
			rotate 360ms ease;
		filter: drop-shadow(0 0 1.5px color-mix(in srgb, var(--c) 70%, transparent));
	}
	.lips {
		transition:
			d 240ms cubic-bezier(0.3, 0.7, 0.3, 1),
			fill 200ms ease,
			stroke 200ms ease,
			fill-opacity 200ms ease;
	}
	.teeth {
		opacity: 0;
		transition: opacity 160ms ease;
	}
	.teeth.on {
		opacity: 0.8;
	}
	.nose-pose,
	.wrinkle {
		transform-box: fill-box;
		transform-origin: 50% 50%;
		transition:
			transform 240ms ease,
			opacity 200ms ease;
	}
	.wrinkle {
		opacity: 0;
	}
	.wrinkle.on {
		opacity: 1;
	}
	.still .lips,
	.still .teeth,
	.still .nose-pose,
	.still .wrinkle {
		transition: none;
	}
	.loop.talk {
		animation: talk 880ms ease-in-out infinite;
	}
	.loop.pulse {
		animation: pulse 1400ms ease-in-out infinite;
	}
	.loop.breathe {
		animation: breathe 4200ms ease-in-out infinite;
	}
	.twitch .nose-pose {
		animation: twitch 2600ms ease-in-out infinite;
	}
	@keyframes talk {
		0%,
		100% {
			transform: scaleY(1);
		}
		28% {
			transform: scaleY(0.35);
		}
		52% {
			transform: scaleY(1.08);
		}
		76% {
			transform: scaleY(0.5);
		}
	}
	@keyframes pulse {
		0%,
		100% {
			transform: scale(1);
		}
		50% {
			transform: scale(1.18);
		}
	}
	@keyframes breathe {
		0%,
		100% {
			transform: scale(0.85);
		}
		50% {
			transform: scale(1.2);
		}
	}
	@keyframes twitch {
		0%,
		70%,
		100% {
			transform: translateY(0) scale(1, 1);
		}
		76% {
			transform: translateY(-0.6px) scale(1.12, 0.9);
		}
		82% {
			transform: translateY(0) scale(1, 1);
		}
		88% {
			transform: translateY(-0.6px) scale(1.12, 0.9);
		}
	}
</style>
