// Where the eyes look when they follow the pointer or glance at the caret (SPEC §4, Lively).
// Pure maths: positions in logical px, the gaze in eye-size units like `Look.gaze`.

/** The most the gaze may travel, [x, y], in eye-size units: a little beyond the idle glance. */
export const GAZE_MAX: readonly [number, number] = [0.2, 0.12];

/** Distance in px at which the gaze reaches about 76% of its range; further saturates smoothly. */
export const GAZE_REACH = 180;

export interface Point {
	x: number;
	y: number;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** The gaze toward `target` from the eyes' `centre`: eased with distance and clamped to `GAZE_MAX`. */
export function gazeToward(target: Point, centre: Point): [number, number] {
	const dx = target.x - centre.x;
	const dy = target.y - centre.y;
	if (!Number.isFinite(dx) || !Number.isFinite(dy)) return [0, 0];
	// A target right on top of the eyes means no preference.
	const dist = Math.hypot(dx, dy);
	if (dist < 2) return [0, 0];
	const ease = Math.tanh(dist / GAZE_REACH);
	return [round((dx / dist) * ease * GAZE_MAX[0]), round((dy / dist) * ease * GAZE_MAX[1])];
}
