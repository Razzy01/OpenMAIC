/**
 * Prompts for the Visualise video generator. The teaching and drawing rules
 * come from the skill; what is fixed here is the contract with our page
 * skeleton (look, canvas, ready-made moves, reply format), which the code
 * depends on.
 */
import { PALETTE, type SceneParts } from './page';
import type { TimedScene, TimedScript, VideoScript } from './script';
import { LIMITS } from './script';
import type { VisualiseSkill } from './skill';

export interface VideoRequest {
  /** The concept, e.g. "The light-dependent reaction of photosynthesis". */
  topic: string;
  /** What the slide or lecture says about it, and what the student should picture. */
  context?: string;
  /** e.g. "A-level biology". */
  level?: string;
  /** The classroom's language, e.g. "en" or "zh-CN"; speech and labels use it. */
  language?: string;
}

const languageLine = (request: VideoRequest) =>
  request.language
    ? `Language: write every "say", title and on-screen label in ${request.language}.`
    : 'Language: English.';

export function scriptSystemPrompt(skill: VisualiseSkill): string {
  const { diagram: d, maths: m } = LIMITS;
  return `You are a patient tutor planning a short animated explainer that helps one student understand ONE concept from their lecture. A diagram video lasts at most ${d.seconds} seconds; a worked-maths video may take up to ${m.seconds / 60} minutes, because it shows every line of working.

${skill.script}

Reply with ONE JSON object, no prose, no code fence:
{ "title": string,
  "idea": string,                 // the one thing the student must understand, one sentence
  "kind": "diagram" | "maths",    // maths = the picture is equations written line by line
  "colors": { "teal": string, "yellow": string },  // maths only: the two things the student follows, each with one colour in every scene, e.g. "the factor (x-1)" and "the factor (x+2)"
  "scenes": [                    // diagram: ${d.scenes[0]}-${d.scenes[1]} scenes; maths: ${m.scenes[0]}-${m.scenes[1]}
    { "title": string,            // 2-6 words, shown as the heading while the scene plays
      "picture": string,          // the picture this scene starts from and how it is laid out, concretely
      "steps": [                  // diagram: ${d.stepsPerScene[0]}-${d.stepsPerScene[1]} per scene, ${d.steps[0]}-${d.steps[1]} in all; maths: ${m.stepsPerScene[0]}-${m.stepsPerScene[1]} per scene, ${m.steps[0]}-${m.steps[1]} in all
        { "say": string,          // spoken aloud: plain words, 12 to 24 words
          "show": string } ] } ]  // what appears or changes at this step
}`;
}

export function scriptUserPrompt(request: VideoRequest): string {
  return [
    `Concept: ${request.topic}`,
    request.level ? `Level: ${request.level}` : '',
    request.context ? `From the lecture: ${request.context}` : '',
    languageLine(request),
    'Reply with the JSON only.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function scriptRepairPrompt(
  request: VideoRequest,
  reply: string,
  problems: string[],
): string {
  return `${scriptUserPrompt(request)}

Your previous reply:
${reply.slice(0, 6000)}

Problems:
${problems.map((p) => `- ${p}`).join('\n')}
Reply with the corrected JSON only.`;
}

/** The contract with our skeleton. Kept in code: the page builder depends on it. */
const DRAW_CONTRACT = `THE SCENE BOX: your scene is a <section> we already made, 1920 x 1080, absolutely positioned. Our skeleton draws the heading in the top-left (y 40..170) and fades scenes in and out; you draw nothing above y 190. Keep all your content inside x 100..1820, y 200..1000.

IDS: every id and class you create starts with the scene prefix we give you (for example s2-membrane), so scenes never clash. The prefix alone is not an id: a wrapper is s2-scene, never s2.

LABELS: a label never lies across a line, an outline or another label. Before writing coordinates, plan where each label goes: in clear space beside its part, or outside the drawing with a short leader line to it. Our check finds every label that touches a stroke. A leader line starts a few pixels clear of its label's text, never inside it. Before a part moves (turns, flows), hide the labels that sit in its path.

DIRECTIONS: every arrow that shows a direction (a force, a current, a field, a flow, a movement, a turn) follows the rule that decides it. Work each one out before writing its coordinates, in a js comment, for example: // Fleming's left-hand rule: field to the right, current into the page on the left side, so the force there is DOWN. When the student must learn that rule, show it small beside the picture, built one part at a time.

THE LOOK (Studyzi): ground ${PALETTE.ground}; ink ${PALETTE.ink} for text and outlines; teal ${PALETTE.teal} as the subject's main fill (never for text; teal text uses ${PALETTE.tealText}); focus colour ${PALETTE.coral} for the ONE thing in focus at each step (text or arrow; ${PALETTE.coralFill} for filled shapes); yellow ${PALETTE.yellow} for light or highlights; soft ${PALETTE.soft} for regions. Text that has passed out of focus turns ${PALETTE.dim}. Font "Inter" 400/700. Lines 3-4px.

DRAWING: draw with inline SVG (one <svg width="1920" height="1080" viewBox="0 0 1920 1080" style="position:absolute;inset:0">) plus absolutely positioned HTML text if you prefer. Write every element, with its text, in the html block; the js only animates (never createElement, innerHTML, textContent or appendChild). Never hide anything with display:none, visibility:hidden or the hidden attribute: an element is invisible until its appear() or draw() anyway.

GRAPHS: any graph (a function, a straight line, a speed-time or energy curve, data) uses the ready-made graph(); never draw axes or curves by hand. In the html put an empty box where the graph goes, for example <div id="s2-graph" style="position:absolute; left:260px; top:220px; width:1000px; height:740px"></div>. At the top of the js call
graph('#s2-graph', { x: [-7, 2], y: [-5, 8], xLabel: 'x', yLabel: 'y',
  curves: [{ id: 's2-curve', f: '(x+3)^2 - 4' }],
  dots: [{ id: 's2-vertex', at: [-3, -4] }],
  guides: [{ id: 's2-gx', x: -3, to: -4 }],
  notes: [{ id: 's2-vnote', at: [-3, -4], tex: '(-3,\\\\,-4)', place: 'below-right' }] });
- f is a formula in x: + - * / ^, brackets, sin cos tan sqrt abs ln log exp, pi, e; 2x means 2*x. For data or a shape with no formula use points: [[x, y], ...] (a smooth curve through them; smooth: false for straight segments). Optional per curve: color ('teal' | 'coral' | 'ink' | 'yellow'), from/to to draw only part of x.
- dots mark points; guides are lines from an axis to a point (x: a, to: b runs up from the x-axis at x = a to y = b; y: b, to: a runs across from the y-axis); notes label a point (text or tex) with place 'above' | 'below' | 'left' | 'right' | 'above-right' | 'above-left' | 'below-right' | 'below-left'.
- Choose x and y ranges that show the important points with room around them. The graph makes #s2-graph-axes (axes, grid, numbers) and every part with the id you gave. Reveal them with the moves: appear('#s2-graph-axes', t), draw('#s2-curve', t, 1.5), appear('#s2-vertex', t, 'pop'), draw('#s2-gx', t), appear('#s2-vnote', t).
- All coordinates are graph values, never pixels: the graph computes every point, so its shape is exact.
- A guide without "to" runs right across the plot; add dashed: true for an asymptote, e.g. { id: 's2-asym', x: 1, dashed: true }.
- Build a graph the way a teacher draws it, one step at a time: axes, then asymptotes, then each key point (a dot and its note), and only then the curve, traced by a pen with trace('#s2-curve', t, 3) (not draw), slowly enough to follow.

MATHS: every equation or expression is an element with data-tex="LaTeX" and NO text inside (for example <div id="s1-eq1" data-tex="\\frac{5x+1}{(x-1)(x+2)}"></div>); we typeset it with KaTeX before the timeline is built. Never write fractions or powers as plain text. Equations that might be wide get data-maxw="pixels" (the width they may use); we shrink them to fit.

WORKED MATHS (any scene whose maths is worked line by line): put the lines in a work box, a <div class="work"> positioned and sized by you, with one <div class="line"> per line of working, in order. Never position lines yourself: the box stacks them, and when it is full it scrolls up on its own.
<div class="work" id="s1-work" style="left:140px; top:230px; width:1100px; height:760px">
  <div class="line" id="s1-l1" data-tex="\\frac{[[n:5x+1]]}{(x-1)(x+2)} = \\frac{[[a:A]]}{x-1} + \\frac{[[b:B]]}{x+2}"></div>
  <div class="line" id="s1-l2" data-from="s1-l1" data-why="multiply both sides by (x−1)(x+2)" data-tex="[[n:5x+1]] = [[a:A]](x+2) + [[b:B]](x-1)"></div>
  <div class="line" id="s1-l3" data-from="s1-l2" data-why="put x = 1: the B term becomes 0" data-tex="[[n:5(1)+1]] = [[a:A(1+2)]] + [[b:B(1-1)]]"></div>
  <div class="line" id="s1-l4" data-from="s1-l3" data-tex="[[n:6]] = [[a:3A]]"></div>
  <div class="line" id="s1-l5" data-from="s1-l4" data-tex="[[a:A]] = 2"></div>
</div>
- [[name:LaTeX]] tags a piece of a line (name: letters and digits). A piece tagged with the same name in the line named by data-from flies from there into its new place, so the student sees where it came from. Tag every piece that carries over or turns into something (5x+1 becomes 5(1)+1, then 6); leave new parts untagged. Never nest tags.
- data-from names the line this one comes from (usually the one above). data-why is a short note (2-8 words, no LaTeX) of what was done; it appears beside or under the line.
- In the js: write('#s1-l1', S[0]) for a first line (or one with no data-from); transform('#s1-l2', S[1]) for a line with data-from. Each counts as the line's first appearance. Then strike('#s1-l3 .wk-b', S[2] + 3) draws a line through a tagged piece (a term that becomes 0), and mark('#s1-l5', S[4] + 2) boxes the answer.
- One new line per step, written at the start of its step. Never write two lines in one step.

MOTION: you animate ONLY with these ready-made moves (they are built correctly for frame-by-frame seeking). \`S\` holds the absolute start times of this scene's steps (S[0] is its first step); T0/T1 are when the scene is on screen. Every time you pass is absolute seconds, e.g. S[1] + 0.3.
- appear(sel, t, how)          the element's FIRST appearance; it is hidden before t. how = "fade" | "rise" | "pop" (default "fade"). At most once per element.
- draw(sel, t, dur)            an SVG line/path/polyline/rect/circle outline draws itself in (dur 0.6-1.0). Counts as its first appearance; don't also appear() it.
- travel(sel, points, t, dur)  an SVG <circle> moves through [[cx, cy], ...] (absolute SVG coordinates), dur 1.5-3. The circle must already be visible.
- dim(sel, t)                  an element already shown fades to half strength (its focus has passed).
- focus(sel, t)                brings a dimmed element back to full strength.
- hide(sel, t)                 removes an element already shown (to make room).
- turn(sel, t, dur, by, about, how)  an SVG <g> (or shape) turns by \`by\` degrees about the point about = [x, y] in SVG coordinates: a coil on its axle, a lever on its pivot, a gear. Positive is clockwise as seen, negative anticlockwise; turns in a row add up. how = 'steady' for an even speed (a part that keeps spinning; chain turns of 180 to spin on). Put everything that turns with the part inside the <g>; what keeps its own direction (a field, a force that always points up) stays outside. Never appear(..., 'pop') or camera() the <g> you turn.
- flow(sel, points, t, dur, color)  a stream of dots moves along the path [[x, y], ...] from t for dur seconds, for anything that flows: current round a circuit, blood along a vessel, water up a stem. sel is an EMPTY <g> in your svg (for example <g id="s2-current"></g>); we make the dots. The order of the points is the direction (conventional current from + round to -); a path whose last point equals its first is a loop. Let it keep flowing to the end of the scene once it starts.
- camera(sel, t, {scale, x, y}) moves/zooms a wrapper <g> or <div> holding the drawing (1.2 s), for "zoom into the part that matters".
- write(sel, t), transform(sel, t), strike(sel, t), mark(sel, t)   worked maths (above).
- trace(sel, t, dur)           a graph curve is drawn by a moving pen (dur 2-4). Counts as its first appearance.
Elements not passed to appear()/draw() are visible for the whole scene: that is the opening picture.
Do not write any other animation code: no gsap, no tl, no loops, no Math.random, Date, timers, fetch or requestAnimationFrame. No CSS transforms on elements you camera(). No external images, fonts or <script> tags.
CODE: your js runs inside our function; don't redeclare S, T0, T1, graph or the move names (appear, draw, travel, turn, flow, dim, focus, hide, camera, write, transform, strike, mark, trace).

Reply with exactly three fenced blocks in this order and nothing else:
\`\`\`css
\`\`\`
\`\`\`html
\`\`\`
\`\`\`js
\`\`\``;

export function drawSystemPrompt(skill: VisualiseSkill): string {
  return `You draw ONE scene of an animated explainer for HyperFrames, which renders an HTML page to video by seeking a paused GSAP timeline frame by frame. You write three parts that we drop into our page skeleton.

How a good scene looks:
${skill.drawing}

${DRAW_CONTRACT}`;
}

export function sceneBrief(
  script: VideoScript,
  timed: TimedScript,
  scene: TimedScene,
  request: VideoRequest,
): string {
  const others = timed.scenes
    .filter((s) => s.n !== scene.n)
    .map((s) => `  Scene ${s.n} "${s.title}": ${s.picture}`)
    .join('\n');
  const steps = scene.steps
    .map(
      (s, i) =>
        `Step ${s.n}  S[${i}] = ${s.start}s (until ${s.end}s)\n  says: ${s.say}\n  shows: ${s.show}`,
    )
    .join('\n');
  return `Video: ${script.title}. The one idea: ${script.idea}. Kind: ${script.kind}.
${languageLine(request)}
The other scenes, for context only (do not draw them):
${others}

DRAW SCENE ${scene.n}: "${scene.title}". Id prefix: s${scene.n}-
On screen from T0 = ${scene.start}s to T1 = ${scene.end}s.
Picture: ${scene.picture}
${steps}`;
}

export const showBlocks = (parts: SceneParts) =>
  `\`\`\`css\n${parts.css}\`\`\`\n\`\`\`html\n${parts.html}\`\`\`\n\`\`\`js\n${parts.js}\`\`\``;

export const LOOK_INSTRUCTIONS =
  'The images are this scene at the end of each step, in order. Look at them as a strict art director: overlapping or crowded labels, text over lines or shapes, things off the edge, a drawing too small or sitting in a corner, maths too small to read, something that does not read as what it is, an arrow pointing the wrong way for the rule that decides it, a part that should move standing still. Fix every problem you see; keep the timing. If nothing needs fixing, reply with the same three blocks.';

/** Reads the three fenced blocks from a drawing reply. */
export function parseBlocks(reply: string): SceneParts {
  const get = (lang: string) => {
    const match = reply.match(new RegExp('```' + lang + '\\s*\\n([\\s\\S]*?)```'));
    if (!match) throw new Error(`no \`\`\`${lang} block in the reply`);
    return match[1];
  };
  return { css: get('css'), html: get('html'), js: get('js') };
}
