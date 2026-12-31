/**
 * Worked maths, shown the way a good teacher writes it: each line of working is
 * written in, and the pieces that carry over from the line before travel down
 * into their new places, so the student sees where every term comes from.
 *
 * The model writes the lines in its html (so HyperFrames' layout audit sees
 * them) and tags the pieces that carry over: [[name:LaTeX]]. The page turns a
 * tag into \htmlClass{wk-name}{LaTeX}; transform() matches tags by name between
 * a line and the line it comes from (data-from).
 *
 *   <div class="work" id="s1-work" style="left:160px; top:230px; width:1100px; height:740px">
 *     <div class="line" id="s1-l1" data-tex="\frac{[[n:5x+1]]}{(x-1)(x+2)}"></div>
 *     <div class="line" id="s1-l2" data-from="s1-l1" data-why="multiply by (x-1)(x+2)"
 *          data-tex="[[n:5x+1]] = A(x+2) + B(x-1)"></div>
 *   </div>
 *   write('#s1-l1', S[0]); transform('#s1-l2', S[1]);
 *
 * Moves (all pure tweens of elements already in the page):
 *   write(sel, t)        the maths is written in left to right, then its note.
 *   transform(sel, t)    tagged pieces fly from the line it comes from, glowing
 *                        coral; the rest is written in after them.
 *   strike(sel, t)       a coral line is drawn through a piece (a term becoming 0).
 *   mark(sel, t)         a coral box is drawn round a piece or line (the answer).
 *   trace(sel, t, dur)   a graph curve is drawn by a moving pen.
 * A .work box scrolls on its own when a new line would fall below its bottom.
 */
export const WORK_JS = String.raw`
function prepTex(src) {
  return String(src).replace(/\[\[([A-Za-z][\w]*):([\s\S]*?)\]\]/g, function (m, name, body) {
    return '\\htmlClass{wk-' + name + '}{' + body + '}';
  });
}
function texOptions() {
  // \htmlClass is an HTML extension: allowed for our tags, without KaTeX's strict-mode warning.
  // \teal{..}, \yellow{..}, \coral{..}: a colour that means the same thing all video.
  return { throwOnError: false, displayMode: false, output: 'html',
    macros: { '\\teal': '\\textcolor{#' + COLORS.tealText + '}{#1}', '\\yellow': '\\textcolor{#' + COLORS.yellow + '}{#1}',
      '\\coral': '\\textcolor{#' + COLORS.coral + '}{#1}' },
    trust: function (ctx) { return ctx.command === '\\htmlClass'; },
    strict: function (code) { return code === 'htmlExtension' ? 'ignore' : 'warn'; } };
}
function texLeaves(root, skipTagged) {
  var out = [];
  root.querySelectorAll('.katex-html span, .katex-html svg').forEach(function (el) {
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') return;
    if (el.tagName.toLowerCase() !== 'svg' && el.children.length) return;
    if (skipTagged && el.closest('[class*="wk-"]')) return;
    if (el.classList.contains('strut') || el.classList.contains('vlist-s')) return;
    out.push(el);
  });
  return out.sort(function (a, b) { return a.getBoundingClientRect().left - b.getBoundingClientRect().left; });
}
function tagOf(el) {
  for (var i = 0; i < el.classList.length; i++) if (el.classList[i].indexOf('wk-') === 0) return el.classList[i];
  return '';
}
// Lines are laid out once, before any tween; a work box rolls up so the line
// being written is inside it, and lines that leave the top fade out.
function rollTo(line, t) {
  var box = line.closest('.work');
  var roll = box && box.querySelector('.work-roll');
  if (!roll) return;
  var need = line.offsetTop + line.offsetHeight - box.clientHeight + 12;
  var had = box.__rolled || 0;
  if (need <= had) return;
  box.__rolled = need;
  tl.to(roll, { y: -need, duration: 0.7, ease: 'power2.inOut' }, Math.max(0, t - 0.7));
  Array.prototype.forEach.call(roll.children, function (other) {
    if (other.offsetTop < need && other.offsetTop >= had) tl.to(other, { opacity: 0, duration: 0.4 }, Math.max(0, t - 0.7));
  });
}
function writeIn(el, t, leaves, span) {
  var n = leaves.length;
  leaves.forEach(function (leaf, i) {
    tl.fromTo(leaf, { opacity: 0 }, { opacity: 1, duration: 0.3, ease: 'power1.out' }, t + (n > 1 ? span * i / (n - 1) : 0));
  });
  var why = el.querySelector('.why');
  if (why) tl.fromTo(why, { opacity: 0, x: -16 }, { opacity: 1, x: 0, duration: 0.6, ease: 'expo.out' }, t + span + 0.3);
}
function write(sel, t) {
  document.querySelectorAll(sel).forEach(function (el) {
    rollTo(el, t);
    var leaves = texLeaves(el, false);
    writeIn(el, t, leaves, Math.min(1.6, 0.35 + leaves.length * 0.04));
  });
}
function transform(sel, t) {
  document.querySelectorAll(sel).forEach(function (el) {
    var from = document.getElementById(el.getAttribute('data-from') || '');
    if (!from) { console.error('transform(' + sel + '): data-from must name an earlier line'); write('#' + el.id, t); return; }
    rollTo(el, t);
    var ink = getComputedStyle(el).color;
    var flown = 0;
    el.querySelectorAll('[class*="wk-"]').forEach(function (piece) {
      if (piece.hasAttribute('data-reveal')) return;
      var tag = tagOf(piece);
      var old = from.querySelector('.' + tag);
      if (!old) { tl.fromTo(piece, { opacity: 0 }, { opacity: 1, duration: 0.5 }, t + 1.2); return; }
      var a = old.getBoundingClientRect(), b = piece.getBoundingClientRect();
      var at = t + flown * 0.15;
      flown++;
      tl.fromTo(piece, { opacity: 0 }, { opacity: 1, duration: 0.05 }, at);
      tl.fromTo(piece, { x: a.left - b.left, y: a.top - b.top, color: COLORS.coral },
        { x: 0, y: 0, duration: 1.0, ease: 'power2.inOut', immediateRender: false }, at);
      tl.to(piece, { color: ink, duration: 0.6 }, at + 1.8);
      tl.to(old, { color: COLORS.coral, duration: 0.2 }, at);
      tl.to(old, { color: ink, duration: 0.5 }, at + 1.0);
    });
    var rest = texLeaves(el, true);
    var after = t + (flown ? 1.0 + flown * 0.15 : 0);
    writeIn(el, after, rest, Math.min(1.2, 0.3 + rest.length * 0.03));
    tl.to(from, { opacity: 0.45, duration: 0.6 }, after + 0.4);
  });
}
// A piece held back while its line is written, and shown later by reveal().
function holdBack(sel) {
  document.querySelectorAll(sel).forEach(function (el) { el.setAttribute('data-reveal', ''); });
  tl.set(sel, { opacity: 0 }, 0);
}
function reveal(sel, t) { tl.to(sel, { opacity: 1, duration: 0.5, ease: 'power2.out' }, t); }
function pulse(sel, t, k) {
  tl.fromTo(sel, { scale: 1 }, { scale: k || 1.15, duration: 0.35, yoyo: true, repeat: 1, ease: 'sine.inOut',
    transformOrigin: '50% 50%', immediateRender: false }, t);
}
function strike(sel, t) {
  tl.fromTo(sel, { backgroundImage: 'linear-gradient(' + COLORS.coral + ',' + COLORS.coral + ')', backgroundRepeat: 'no-repeat',
    backgroundPosition: '0% 55%', backgroundSize: '0% 5px' },
    { backgroundSize: '100% 5px', duration: 0.6, ease: 'power2.out' }, t);
}
function mark(sel, t) {
  tl.fromTo(sel, { boxShadow: '0 0 0 0px rgba(217,58,23,0)' },
    { boxShadow: '0 0 0 5px ' + COLORS.coral + (COLORS.glow ? ', 0 0 34px ' + COLORS.glow : ''), duration: 0.6, ease: 'expo.out' }, t);
}
function trace(sel, t, dur) {
  dur = dur || 3;
  document.querySelectorAll(sel).forEach(function (path) {
    if (typeof path.getTotalLength !== 'function') { console.error('trace(' + sel + '): not a graph curve'); return; }
    var len = Math.ceil(path.getTotalLength()) + 2;
    tl.fromTo(path, { strokeDasharray: len, strokeDashoffset: len, opacity: 1 },
      { strokeDashoffset: 0, duration: dur, ease: 'none' }, t);
    var pen = document.getElementById(path.id + '-pen');
    if (!pen) return;
    var frames = [], k, N = 60;
    for (k = 0; k <= N; k++) {
      var p = path.getPointAtLength(len * k / N);
      frames.push({ attr: { cx: Math.round(p.x * 10) / 10, cy: Math.round(p.y * 10) / 10 }, duration: dur / N });
    }
    var first = path.getPointAtLength(0);
    tl.fromTo(pen, { opacity: 0, attr: { cx: first.x, cy: first.y } }, { opacity: 1, duration: 0.2 }, t);
    tl.to(pen, { keyframes: frames, ease: 'none' }, t);
    tl.to(pen, { opacity: 0, duration: 0.4 }, t + dur + 0.3);
  });
}
`;

/** The page's setup for maths: typesets every data-tex and builds work boxes. */
export const WORK_SETUP_JS = String.raw`
  document.querySelectorAll('[data-tex]').forEach(function (el) {
    var tex = prepTex(el.getAttribute('data-tex'));
    var why = el.getAttribute('data-why');
    if (why) {
      el.style.display = 'flex'; el.style.flexWrap = 'wrap'; el.style.alignItems = 'baseline'; el.style.rowGap = '2px';
      var holder = document.createElement('span');
      var note = document.createElement('span');
      note.className = 'why'; note.textContent = why;
      el.appendChild(holder); el.appendChild(note);
      katex.render(tex, holder, texOptions());
    } else katex.render(tex, el, texOptions());
  });
  // Pieces fly across the line above on purpose: the layout audit is told so.
  document.querySelectorAll('.work').forEach(function (box) {
    var roll = document.createElement('div');
    roll.className = 'work-roll';
    while (box.firstChild) roll.appendChild(box.firstChild);
    box.appendChild(roll);
    box.querySelectorAll('.line, .line *').forEach(function (el) { el.setAttribute('data-layout-allow-overlap', ''); });
    box.setAttribute('data-layout-allow-overlap', '');
    roll.setAttribute('data-layout-allow-overlap', '');
  });
  document.querySelectorAll('.bd-rows, .bd-rows *').forEach(function (el) { el.setAttribute('data-layout-allow-overlap', ''); });
`;

export const workCss = (coral: string) => `
  .work { position: absolute; overflow: hidden; }
  .work-roll { display: flex; flex-direction: column; gap: 30px; padding: 8px 12px; }
  .work .line { font-size: 54px; white-space: nowrap; align-self: flex-start; padding: 2px 10px; border-radius: 8px; }
  [class*="wk-"] { display: inline-block; border-radius: 6px; }
  .why { margin-left: 44px; font: 600 32px "Inter", sans-serif; color: ${coral}; white-space: nowrap; }
`;

/**
 * The colour macros as KaTeX options (for the static check; the page builds the
 * same from COLORS). "##" is a literal # inside a KaTeX macro.
 */
export const texMacros = (c: { tealText: string; yellow: string; coral: string }) => ({
  '\\teal': `\\textcolor{#${c.tealText}}{#1}`,
  '\\yellow': `\\textcolor{#${c.yellow}}{#1}`,
  '\\coral': `\\textcolor{#${c.coral}}{#1}`,
});

/** The tags written in a line, for the static check: "[[a:...]]" gives "a". */
export const texTags = (tex: string) => [...tex.matchAll(/\[\[([A-Za-z]\w*):/g)].map((m) => m[1]);

/** data-tex as the page will typeset it. */
export const prepTex = (tex: string) =>
  tex.replace(
    /\[\[([A-Za-z]\w*):([\s\S]*?)\]\]/g,
    (_m, name: string, body: string) => `\\htmlClass{wk-${name}}{${body}}`,
  );
