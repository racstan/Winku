# The eyes

The eyes show what Winku is doing. They turn teal while you talk, amber while the model thinks, lavender while it answers, and lime while it draws a visual. They close into happy arcs when a reply lands, and slowly fall asleep when nothing has happened for a while.

<p align="center">
  <img src="media/eyes.png" alt="The main eye states: idle, listening, thinking, speaking, happy, hearts, sad, surprised, pondering, error, cleared, sleeping and drawing. More moods are described below." width="720">
</p>

- **Context.** The lids droop a little as the conversation fills the model's context, so you can tell when it's time to clear it.
- **Thinking level.** At rest, the colour shows how hard the model thinks: pale mint when off, through cyan, to indigo at the most. `Ctrl+Alt+T` changes it, and the eyes hop when it goes up.
- **The dot field.** Behind the eyes, a grid of dots lights up with what Winku is doing: rings while you talk, specks drifting off while it thinks, a voice meter while it speaks. These run along the bar beside the face, never across the eyes, mouth and nose.
- **Following.** While awake and at rest or listening, the eyes look toward your pointer, wherever it is on screen.
- **Tickles.** Rub the pointer quickly back and forth over the eyes and they giggle into happy arcs; the third tickle in a row is hearts. Asleep, a tickle wakes them with a start.
- **Dropping files.** Hold a file over Winku and the eyes go wide; drop it and they look pleased.
- **Quiet.** The eyes never start a conversation. They only speak up for an error or a scheduled task you asked for.

- **More moods.** Besides happy, hearts, sad, surprised and pondering, the model can show curious, confused, proud, excited, annoyed, embarrassed, bored and a wink, by ending a reply with the matching hidden mood tag. The everyday feelings are there too: angry, scared, disgusted, sorry, grateful, calm, laughing, amazed, determined, nervous, sympathetic, disappointed, frustrated, dizzy and sleepy. After a really hard mouse shake the relieved look sweats, and the drop gets wiped away.
- **Alive at rest.** With the bar hidden the eyes still blink or glance now and then, make a small face about once a minute, follow the pointer, and on Windows glance at the text box you type in. There is no switch for it; the OS "reduce motion" setting keeps them still.
- **Appearance.** For a cuter pet, Settings > Appearance dresses the pill up. One page has the theme, a skin tone (see "Skin" below), head hair (a tuft, bangs, a bun, curls, spikes, a swept quiff, side bangs, a bob, long straight hair, long waves, a ponytail or pigtails), eyebrows (soft, natural, thick or arched), eyelashes (feminine or masculine), the eye colour, a nose and a mouth (see "The mouth and nose" below), a mustache (classic, handlebar, pencil or walrus) and a beard (stubble, goatee, chinstrap or full). Every part but the mouth is off by default and has its own colour (the nose and mouth take the eye colour); the mustache and beard follow the hair colour unless given their own. The lashes close with every blink; the eyebrows follow each eye's slant, tilt and lid level without squashing during blinks; the hair sits on top of the pill and may rise well above it, bangs fall to just above the brows, and the long styles frame the pill, falling down its sides and past its bottom; the mustache sits under the eyes and the beard hugs the pill's lower curve. None but the mouth and nose adds any animation of its own.

You can make them Small, Medium or Large, or hide them, in Settings > Appearance.

## Life while busy, and variety

Beyond the pose of each look, the face keeps doing small things. The code is `app/ui/src/lib/eyes/life.ts` (what, how often, never the same twice in a row) played by `Eyes.svelte`.

| Look | What it does now and then | Glow breathes |
|---|---|---|
| Thinking | the gaze wanders and glances up, a thoughtful squint, a blink, a slow sway of the head, a brow lifts, the mouth purses and shifts to a side | slowly (3 s), eyes stay amber |
| Working (a tool runs) | quicker looks and peeks, small nods, short blinks, brows | faster (2 s) |
| Listening | leans in, nods, brows lift, blinks | 1.5 s |
| Speaking | a little head bob with the words, brows on emphasis, blinks, a gentle sway | 2.2 s |
| Drawing | squints at the page, tiny peeks, the mouth shifts, brows | 2.6 s |

Gaps between gestures are uneven (now and then a longer still moment). A **change of look** (a mood, an activity, a wake-up) plays one of six ways on top of its colour and shape change: a hop, a tilt, a blink, a look away, a squash or a sweep, never the same one twice in a row. Idle micro-life adds a head tilt and a look around to the curious face, squint and double blink (also never repeated), and glances come in a few shapes. The bar opening crouches and then stretches and settles, closing squeezes and springs back; a reply bubble arrives in one of four ways (a plain rise, a slight turn either way, a bigger swell); chips float in from below; the dot field gains texture (a wobbling ring, a second layer of drift and the odd twinkle while thinking, phrases in the voice meter); each run of a dot loop has its own rhythm (speed and starting point, one of four, never repeated). Under the bar, the folded reasoning line and the opened reasoning box arrive one of three ways, the live reasoning fades its oldest line away at the top, and tool steps arrive one of three ways (a failed one shakes once).

All of it is compositor-only (translate, scale, rotate, opacity) on timers, runs only while the bar shows, and stops with reduced motion, asleep or hidden. `eyes.motion` has two new switches, `life` and `transition`, each with on, speed, frequency and intensity like the others.

## Colours

Only what Winku is doing has a colour of its own: teal while listening, amber while thinking, lavender while speaking, lime while drawing, coral for an error and near-white for a fresh start. Every feeling, micro-face and shake stage (angry, disgusted, calm, dizzy, the shake's spirals and the rest) stays in the eye colour you chose in Settings > Appearance, as do the mouth, nose and the dot field's bursts, hearts included. The tear, the sweat drop and the blush keep their own colours.

## Skin

Settings > Appearance > Skin gives Winku a face in a natural human skin tone: porcelain, ivory, sand, honey, caramel, bronze, umber or ebony, or any colour from the picker. Classic (the default) keeps today's dark face. The theme never changes the face: on every theme the face, eyes, brows, lashes, mouth, nose and hair look the same, and the theme only styles the thin rim round the face, the bar and the bubbles. The skin fills the pill behind the eyes, under the dot field, with that thin rim round it; in the open bar it sits at the eyes' corner while the bar keeps the theme. On a light tone the eyes, mouth and nose are drawn darker so they stand out, on a deep tone lighter when needed, and automatic eyebrows and lashes turn dark on a light tone. The code is `Skin.svelte` and `onSkin` in `app/ui/src/lib/appearance.ts`.

## The mouth and nose

Winku has a mouth by default, and can have a nose. Settings > Appearance picks them, with buttons under the preview to try a few moods:

- **Mouth:** Line (the default: a soft glowing curve), Cartoon (an outlined mouth with a dark inside, teeth and a tongue when it opens), Cat (a little ω), Dot (a small dot that stretches into a smile or an O), or None.
- **Nose:** None (the default), Button (a small round nose with a highlight), Cat (a rounded triangle) or Curve (a little side hook).

Both are drawn in the eye colour, so they turn teal, amber or lavender with the eyes, and sit inside the eye pair: they tilt with head poses, turn toward the pointer with the eyes, and scale with the eye size. The nose sits just under the gap between the eyes and the mouth under it; a mustache covers the mouth's top and moves it a little lower. Every look below has its own mouth, and one look morphs into the next in about a quarter second. The code is `app/ui/src/lib/eyes/mouth.ts` (the shapes) and `Mouth.svelte`.

| Look | Mouth | Nose |
|---|---|---|
| Idle, cleared, calm, grateful, hover | a gentle smile (wider for hover and grateful) | still |
| Listening | a small round "o" that pulses | lifts a little |
| Thinking, pondering | a small wavy line pushed to one side | still |
| Speaking | half open, talking: opens and closes in a soft rhythm | still |
| Drawing | a little sideways smile with the tongue out, concentrating | still |
| Happy, hearts, proud | a big smile (open for happy; a smirk for proud) | scrunches up a little for happy |
| Laughing, excited | wide open grin with the tongue | scrunches up for laughing |
| Wink | a cheeky smirk with the tongue out | still |
| Sad, sorry, disappointed | a frown (a little wobbly for sorry) | drops a little for sad |
| Surprised, amazed | a round O (bigger for amazed) | lifts |
| Curious | a small, slightly open, lopsided mouth | twitches now and then |
| Confused, embarrassed, nervous, dizzy, error | a wobbly line (gritted for nervous) | still |
| Annoyed, bored | a flat, lopsided line | flares a little for annoyed |
| Angry, frustrated, determined | gritted teeth in a frown (closer to flat for determined) | flares |
| Scared | open and shaky, teeth showing | lifts and narrows |
| Disgusted | a twisted "blegh" with the tongue | wrinkles, with lines above it |
| Sympathetic | a soft, small smile | still |
| Sleepy | a yawn (an open O) | drops a little |
| Sleeping | a tiny O that breathes slowly | drops |
| Squint | a small smirk | still |
| Rattled, overloaded | open and wavy | still |
| Reeling | gritted and wavy | scrunched, with wrinkle lines |
| Dazed | a loose wavy line to one side | still |
| Relieved (+ sweat) | a small "phew" O in a smile | still |

The talking, listening pulse, sleeping breath and nose twitch run only while the bar is showing and motion is allowed; with the OS "reduce motion" setting each look is a still shape, and looks change without easing.

## Trigger map

Every look the eyes can show: what it means, what sets it off, how long it stays, and what comes before and after. *Tag* means the model's hidden `<mood:…>` tag at the end of a reply; *fallback* means the app's own rule when a reply has no tag. The dev gallery (`bun run ui:dev`, then `http://localhost:5173/eyes.html`) has a sequence player that plays each row live with the real controller, and a shake slider. The code is `app/ui/src/lib/eyes/controller.svelte.ts` (when) and `look.ts` (how it looks).

### Who wins

1. **Sleeping** beats everything; any touch wakes the eyes.
2. **A one-off look**: a mood after a reply, or an event's flash (cleared, determined, waking up, a micro-face).
3. **Waiting on you**: nervous for a permission prompt.
4. **Activity**: listening, thinking, speaking, drawing, error.
5. **Held**: embarrassed while you drag the pill.
6. **The shake** and what follows it (Confusion).
7. **Hover**, then **idle**.

A new activity clears any mood, so activity beats moods in practice. A look flashed in the middle of a run (determined) stays through the run's own switches between thinking and speaking. Nothing cuts a mood short except a new activity, a new reply or an error: travelling and arriving, micro-faces and the wake-up blink wait until no mood is showing.

### Activity

| Look | Means | Trigger | Shows | Before → after |
|---|---|---|---|---|
| Listening | hearing you | push-to-talk starts | while you talk | idle → thinking (words sent) or idle |
| Thinking | the model is thinking, or a tool runs | a message sent, a scheduled run, an action, a tool, compaction (with a yawn) | while it lasts | listening/idle → speaking or drawing |
| Speaking | the reply is streaming or being read aloud | text arrives, speech plays | while it lasts | thinking → a mood |
| Drawing | writing a visual | the `show` tool | while it draws | half blink in, half blink out → thinking |
| Error | something failed | an engine error, a failed action, a voice error | about 3 s | any → sorry (2.6 s) → idle |

### Moods after a reply

| Look | Means | Trigger | Shows | Before → after |
|---|---|---|---|---|
| Happy | it went fine | no tag (fallback), or tag `happy` | 2 s | speaking → idle |
| Proud (with a bounce) | a long job done well | a run of 6+ tool steps or 1+ minute that would end happy | 2.2 s | thinking/speaking → idle |
| Hearts | warm thanks | you said thanks, no tag (at most every 15 min) | 2.6 s | speaking → idle |
| Grateful | thanks received | you said thanks while hearts is cooling down, or tag | 2.4 s | speaking → idle |
| Sympathetic | caring | you wrote something sad and the model gave no tag, or tag | 2.8 s | speaking → idle |
| Sorry | apologising | the reply opens with an apology or a tool failed (no tag), or tag; also after an error | 2.6 s | speaking or error → idle |
| Sad, surprised, pondering (`thinking`), curious, confused, excited, annoyed, embarrassed, bored, wink, angry, scared, disgusted, calm, laughing, amazed, determined, nervous, disappointed, frustrated, dizzy, sleepy | as named | tag only | 1.5–2.8 s | speaking → idle |
| (nothing) | no reaction | tag `neutral` | — | speaking → idle |

### Events

| Look | Means | Trigger | Shows | Before → after |
|---|---|---|---|---|
| Nervous | waiting for your OK on something risky | a permission prompt opens (`permissionAsked`) | until every open prompt is answered, or the run ends | thinking → thinking |
| Determined | digging in on a long run | a run passes 20 tool steps or 2 minutes | 1.8 s, once per run | thinking → thinking |
| Cleared | fresh start | clear the context, or a new thread | wipe blink, then 1.6 s | any → idle |
| Noted | saved to memory | `memory_save` | one small blink | — |
| Surprised, then happy | off to the pointer, and there | Bring Winku here | for the trip, then 1.1 s | idle → idle |
| Embarrassed (blush) | being picked up | dragging the pill | while held | idle → idle |
| Sleepy (with a yawn) | tired | late at night (23:00–05:00) or 3 h into a session, now and then (at most every 20 min), in place of a micro-face; stacks on the context lids | 2.8 s | idle → idle |
| Sleeping | asleep: crescents in the resting colour, slow breathing, "z z z" drifting up | idle 10 min | until woken | idle → surprised blink |
| Surprised blink | waking up | any touch while asleep | 0.6 s | sleeping → idle |
| Curious, squint, double blink | idle micro-faces | about once a minute | about 1 s | idle → idle |
| Hover | you rest the pointer on the pill | hover for 0.25 s | while it rests there | idle → idle |
| Lids lower | context is filling up | context past 20% | while it lasts, under every look | — |

### The shake (Confusion)

Both eyes are always the same size and move together, like a head being jostled. Only real shakes count (see `pressure.ts`); the looks follow the pressure level.

| Look | Means | Trigger | Shows | Before → after |
|---|---|---|---|---|
| Rattled | startled by the jostling: a little wider, jiggling side to side | pressure 0.15–0.4 | while it holds | idle → reeling, or drains to idle |
| Reeling | holding on: lids squeezed, inner brows up, gaze circling | pressure 0.4–0.7 | while it holds | rattled → overloaded, or a puff |
| Overloaded | too much: spiral eyes spinning, steam above | pressure over 0.7 | while it holds | reeling → a big puff |
| Dazed | the spirals slow and fade after a shake-off blink | a puff from a big build-up (peak 0.7+) | 1 s | overloaded → relieved with sweat |
| Relieved + sweat | phew: half-closed, the drop wiped away | after dazed | 2 s | dazed → idle |
| Relieved | phew | a puff from a medium build-up (peak 0.35–0.7) | 1 s | reeling → idle |
| (nothing) | a small build-up just drains | peak under 0.35 | — | rattled → idle |

There is no switch for it. Reduced motion never builds pressure.
