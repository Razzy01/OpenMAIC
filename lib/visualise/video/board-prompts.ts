/**
 * Prompts for drawing a worked-maths scene on the board (board.ts): the model
 * fills in a JSON board instead of writing html and code. The teaching rules
 * come from the skill's Board section; the format is fixed here because the
 * board compiler depends on it.
 */
import type { Board } from './board';
import type { VideoRequest } from './prompts';
import type { TimedScene, TimedScript, VideoScript } from './script';
import type { VisualiseSkill } from './skill';

const BOARD_CONTRACT = `THE BOARD (1920 x 1080, dark navy; we draw it):
- Top-left: the scene heading (ours).
- "pin" (optional): the line this scene works from, centred near the top and on screen for the whole scene. Leave it out when the scene starts from nothing.
- "rows": the lines of working, at most 5, stacked one under another in the middle, centred, in the order given. A row appears when a step writes it. One equation (or expression) per row, written in full; no prose in rows.
- The caption strip at the bottom: one caption per step, on screen while that step plays. It is what the teacher says right now and why; the rows show the maths.
- A graph scene has "graph" instead of rows: the pin then sits top-left as the curve's equation, and the graph fills the right of the board.

MATHS is LaTeX inside JSON strings, so every backslash is written twice: "\\\\frac{A}{x-1}".
- Colour carries meaning, the same in every scene: \\\\teal{...} and \\\\yellow{...} mark the two things in the colour key of the brief, every time they appear (pin, rows, captions, graph guides and notes). A colour belongs to one thing: colour that thing itself, never what it is multiplied by or sits next to, and give it the same colour in every row, caption and scene. \\\\coral{...} only for what becomes zero, cancels, or is the value just found. Everything else stays white.
- Close every brace: each \\\\teal{, \\\\yellow{, \\\\coral{ and \\\\frac{..}{..} ends with its own } inside the same tag.
- [[name:LaTeX]] tags a piece of a row or of the pin (name: letters and digits; tags never nest; a tag may hold \\\\teal{...}). Tag every piece a move points at. In a row with "from", tag the pieces that carry down from that row with the same names: they fly down into place, so the student sees where each one came from.
- "from" (optional) names the row this one is worked from, or "pin". Give it only when tagged pieces carry down; a row with no carried piece is simply written.

CAPTIONS: plain words; **word** shows in yellow; maths between $ signs, e.g. "For the $A$ term, $\\\\teal{(x-1)}$ cancels, leaving $\\\\yellow{(x+2)}$." One sentence, or two short ones (at most 26 words).

MOVES: each step has "do", the moves made while its caption shows, in order (we time them one after another). Point at exactly what the caption names.
- "write r2"       writes row r2; pieces carried from its "from" row fly down first. Every row is written once.
- "reveal r2.res"  a piece of r2 that stayed hidden when r2 was written appears now (the result after the cancelling, say).
- "strike r2.c1"   a coral line is drawn through a piece: it cancels or becomes 0.
- "pulse r1.a"     the piece (or row, or pin) briefly grows: "look here".
- "mark r5"        a coral box round the answer.
- "dim r1" / "focus r1"   fade a row back / bring it back.
- "show <part>"    graph scenes: "show axes", then each guide (asymptote), each dot and its note, then each curve (a pen traces it). Every part is shown once, in the order a teacher draws them.
A target is a row id, row.piece, pin, pin.piece or a graph part id. A row is written before any other move points at it.

GRAPH (every coordinate is a graph value; our code plots it exactly):
"graph": { "x": [-6, 5], "y": [-6, 6], "xLabel": "x", "yLabel": "y",
  "curves": [ { "id": "curve", "f": "(5x+1)/((x-1)(x+2))" } ],
  "guides": [ { "id": "va", "x": 1, "dashed": true, "color": "teal" }, { "id": "ha", "y": 0, "dashed": true } ],
  "dots": [ { "id": "xcut", "at": [-0.2, 0] } ],
  "notes": [ { "id": "xcutn", "at": [-0.2, 0], "tex": "(-\\\\tfrac{1}{5},\\\\,0)", "place": "below-left" } ] }
- f is a formula in x: + - * / ^, brackets, sin cos tan sqrt abs ln log exp, pi, e. A guide with x (or y) and no "to" crosses the whole plot (dashed: an asymptote); with "to" it runs from the axis to that value. Colours: "teal" | "yellow" | "coral" | "ink". A note sits beside its point (place: above, below, left, right, above-right, above-left, below-right, below-left); two notes near each other go on different sides, clear of the curve.

Reply with ONE JSON object, no prose, no code fence:
{ "pin": "LaTeX",
  "rows": [ { "id": "r1", "tex": "LaTeX" }, { "id": "r2", "from": "r1", "tex": "LaTeX" } ],
  "graph": { ... },
  "steps": [ { "caption": "...", "do": ["write r1"] } ] }
"steps" has exactly one entry per step of the scene, in order.

Example (another problem; colour key teal = the factor (x-2), yellow = the factor (x-3)), a scene of 3 steps:
{ "pin": "x^2 - 5x + 6 = 0",
  "rows": [
    { "id": "r1", "tex": "[[p:\\\\teal{(x-2)}]][[q:\\\\yellow{(x-3)}]] = [[z:0]]" },
    { "id": "r2", "from": "r1", "tex": "[[p:\\\\teal{x-2}]] = 0 \\\\quad\\\\text{or}\\\\quad [[q:\\\\yellow{x-3}]] = 0" },
    { "id": "r3", "from": "r2", "tex": "[[p:x = 2]] \\\\quad\\\\text{or}\\\\quad [[q:x = 3]]" } ],
  "steps": [
    { "caption": "Two numbers that multiply to **6** and add to **−5**: −2 and −3.", "do": ["write r1"] },
    { "caption": "A product is zero only when one of its factors is **zero**.", "do": ["pulse r1.z", "write r2"] },
    { "caption": "So the roots are $x = 2$ and $x = 3$.", "do": ["write r3", "mark r3"] } ] }`;

export function boardSystemPrompt(skill: VisualiseSkill): string {
  return `You lay out ONE scene of a worked-maths explainer video on our board. You do not write html or code: you fill in a board (one JSON object), and our page lays it out, typesets it and animates it exactly.

How good worked maths looks on the board:
${skill.board}

${BOARD_CONTRACT}`;
}

export function boardBrief(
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
    .map((s, i) => `Step ${i + 1}\n  says: ${s.say}\n  shows: ${s.show}`)
    .join('\n');
  const key = [
    script.colors?.teal ? `\\teal marks ${script.colors.teal}` : '',
    script.colors?.yellow ? `\\yellow marks ${script.colors.yellow}` : '',
  ].filter(Boolean);
  return `Video: ${script.title}. The one idea: ${script.idea}.
${request.language ? `Language: captions in ${request.language}.` : 'Language: English.'}
Colour key for the whole video: ${key.length ? key.join('; ') : 'choose the two things the student follows through the working, and keep them the same colours'}.
The other scenes, for context only (do not draw them):
${others}

LAY OUT SCENE ${scene.n}: "${scene.title}" (${scene.steps.length} steps).
Picture: ${scene.picture}
${steps}`;
}

export const showBoard = (board: Board) => JSON.stringify(board, null, 1);

export const BOARD_FIX_HINTS = `How to fix:
- content_overlap / canvas_overflow / container_overflow on rows: a row is too long, or there are too many rows. Shorten the row (one equation per row), split long working over two rows, or drop a row the student doesn't need.
- overlaps on a graph: move a note to another side of its point (place), or leave out a note that repeats a caption.
- "GSAP target ... not found": a move names a piece that is not tagged in that row; tag it or fix the name.
- line_unread / dead_stretch: give the step a move that matches its caption.`;

export const BOARD_LOOK_INSTRUCTIONS =
  'The images are this scene at the end of each step, in order. Look at them as a strict maths teacher: can a student follow every move? Is each caption pointing at what moves, is a cancelled piece clearly struck, are the colours the same for the same thing, is anything crowded, cut off or too small, are graph notes clear of each other and of the curve? Fix every problem by changing the board (rows, tags, moves, captions, note places). If nothing needs fixing, reply with the same board.';
