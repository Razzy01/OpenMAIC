/**
 * The ready-made graph for Visualise videos. A model can't plot a curve by
 * hand reliably (it guesses SVG points), so it only describes the graph: the
 * ranges, a formula or data points, and the points to mark. This code works
 * out every coordinate, so a parabola is a parabola and its vertex sits where
 * the maths says.
 *
 * The same browser code runs in the page and (for the formula reader) in Node,
 * so a formula the page can't read is caught before anything is rendered.
 */

/** Reads a formula in x into a function. Browser code, kept ES5-plain. */
export const EXPR_JS = String.raw`
function compileExpr(src) {
  var s = String(src).replace(/\s+/g, '').replace(/\*\*/g, '^').replace(/[·×]/g, '*').replace(/−/g, '-').replace(/π/g, 'pi');
  var i = 0;
  var FN = {
    asin: Math.asin, acos: Math.acos, atan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
    sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, abs: Math.abs, exp: Math.exp,
    ln: Math.log, log: function (v) { return Math.log(v) / Math.LN10; }
  };
  var NAMES = ['asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'sqrt', 'sin', 'cos', 'tan', 'abs', 'exp', 'ln', 'log'];
  function fail(m) { throw new Error('cannot read the formula "' + src + '": ' + m); }
  function bin(op, a, b) {
    if (op === '+') return function (x) { return a(x) + b(x); };
    if (op === '-') return function (x) { return a(x) - b(x); };
    if (op === '*') return function (x) { return a(x) * b(x); };
    if (op === '/') return function (x) { return a(x) / b(x); };
    return function (x) { return Math.pow(a(x), b(x)); };
  }
  function startsFactor(c) { return c !== undefined && /[0-9.a-zA-Z(]/.test(c); }
  function expr() {
    var f = term();
    while (s[i] === '+' || s[i] === '-') { var op = s[i++]; f = bin(op, f, term()); }
    return f;
  }
  function term() {
    var f = unary();
    for (;;) {
      var c = s[i];
      if (c === '*' || c === '/') { i++; f = bin(c, f, unary()); }
      else if (startsFactor(c)) f = bin('*', f, power());
      else return f;
    }
  }
  function unary() {
    if (s[i] === '-') { i++; var f = unary(); return function (x) { return -f(x); }; }
    if (s[i] === '+') { i++; return unary(); }
    return power();
  }
  function power() {
    var b = atom();
    if (s[i] === '^') { i++; return bin('^', b, unary()); }
    return b;
  }
  function atom() {
    var c = s[i];
    if (c === undefined) fail('it ends too early');
    if (c === '(') {
      i++;
      var inner = expr();
      if (s[i] !== ')') fail('a bracket is not closed');
      i++;
      return inner;
    }
    var num = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
    if (num) { i += num[0].length; var n = parseFloat(num[0]); return function () { return n; }; }
    var word = /^[a-zA-Z]+/.exec(s.slice(i));
    if (!word) fail('unexpected "' + c + '"');
    var w = word[0];
    for (var k = 0; k < NAMES.length; k++) {
      if (w.indexOf(NAMES[k]) === 0) {
        var g = FN[NAMES[k]];
        i += NAMES[k].length;
        var arg = s[i] === '(' ? atom() : power();
        return function (x) { return g(arg(x)); };
      }
    }
    if (w.indexOf('pi') === 0) { i += 2; return function () { return Math.PI; }; }
    if (w[0] === 'x') { i++; return function (x) { return x; }; }
    if (w[0] === 'e') { i++; return function () { return Math.E; }; }
    fail('unknown name "' + w + '" (write the formula in x)');
  }
  var f = expr();
  if (i < s.length) fail('unexpected "' + s[i] + '"');
  return f;
}
`;

/**
 * graph(sel, spec) draws axes, curves, dots, guides and notes into the empty
 * box `sel`. Needs COLORS (the palette) and katex on the page. Every part gets
 * the id the model chose, so it animates them with the usual moves. A bad
 * spec is reported on the console (HyperFrames shows it as a runtime error)
 * instead of stopping the rest of the video.
 */
export const GRAPH_JS = String.raw`
function graph(sel, spec) {
  try { drawGraph(sel, spec || {}); } catch (err) { console.error('graph(' + sel + '): ' + (err && err.message)); }
}
function drawGraph(sel, spec) {
  var host = document.querySelector(sel);
  if (!host) throw new Error('there is no element ' + sel + ' in the html');
  var id = host.id;
  // Its labels sit on its own lines on purpose: the label audit skips graphs.
  if (host.setAttribute) host.setAttribute('data-graph', '');
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  function range(r, name) {
    if (!r || r.length !== 2 || !(Number(r[0]) < Number(r[1]))) throw new Error(name + ' must be [smallest, largest]');
    return [Number(r[0]), Number(r[1])];
  }
  var xr = range(spec.x, 'x'), yr = range(spec.y, 'y');
  var W = host.clientWidth || 900, H = host.clientHeight || 600;
  var L = 76, R = 40, T = 30, B = 56;
  function X(v) { return L + (v - xr[0]) / (xr[1] - xr[0]) * (W - L - R); }
  function Y(v) { return H - B - (v - yr[0]) / (yr[1] - yr[0]) * (H - T - B); }
  function r1(v) { return Math.round(v * 10) / 10; }
  function nice(span) {
    var raw = span / 8, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), unit = raw / mag;
    return (unit < 1.5 ? 1 : unit < 3.5 ? 2 : unit < 7.5 ? 5 : 10) * mag;
  }
  function ticks(r, step) {
    var out = [], first = Math.ceil(r[0] / step - 1e-9);
    for (var k = first; k * step <= r[1] + 1e-9; k++) out.push(Math.round(k * step * 1e6) / 1e6);
    return out;
  }
  function fmt(v) { var t = Math.round(v * 1000) / 1000; if (t === 0) t = 0; return String(t).replace('-', '−'); }
  function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
  function color(name, fallback) { return COLORS[name] || fallback; }
  var step = spec.step || [], xs = Number(step[0]) || nice(xr[1] - xr[0]), ys = Number(step[1]) || nice(yr[1] - yr[0]);
  var ax = xr[0] <= 0 && xr[1] >= 0 ? X(0) : L, ay = yr[0] <= 0 && yr[1] >= 0 ? Y(0) : H - B;
  var ink = COLORS.ink, dim = COLORS.dim, soft = COLORS.soft;
  var svg = [];
  svg.push('<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" style="position:absolute;left:0;top:0;overflow:visible">');
  svg.push('<defs><clipPath id="' + id + '-clip"><rect x="' + (L - 4) + '" y="' + (T - 4) + '" width="' + (W - L - R + 8) + '" height="' + (H - T - B + 8) + '"/></clipPath>');
  svg.push('<marker id="' + id + '-tip" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="' + ink + '"/></marker></defs>');
  svg.push('<g id="' + id + '-axes">');
  ticks(xr, xs).forEach(function (v) {
    svg.push('<line x1="' + r1(X(v)) + '" y1="' + T + '" x2="' + r1(X(v)) + '" y2="' + (H - B) + '" stroke="' + soft + '" stroke-width="2"/>');
    if (Math.abs(X(v) - ax) > 1) svg.push('<text x="' + r1(X(v)) + '" y="' + r1(ay + 34) + '" text-anchor="middle" font-family="Inter, sans-serif" font-size="24" fill="' + dim + '">' + fmt(v) + '</text>');
  });
  ticks(yr, ys).forEach(function (v) {
    svg.push('<line x1="' + L + '" y1="' + r1(Y(v)) + '" x2="' + (W - R) + '" y2="' + r1(Y(v)) + '" stroke="' + soft + '" stroke-width="2"/>');
    if (Math.abs(Y(v) - ay) > 1) svg.push('<text x="' + r1(ax - 12) + '" y="' + r1(Y(v) + 8) + '" text-anchor="end" font-family="Inter, sans-serif" font-size="24" fill="' + dim + '">' + fmt(v) + '</text>');
  });
  svg.push('<line x1="' + (L - 10) + '" y1="' + r1(ay) + '" x2="' + (W - R + 14) + '" y2="' + r1(ay) + '" stroke="' + ink + '" stroke-width="3" marker-end="url(#' + id + '-tip)"/>');
  svg.push('<line x1="' + r1(ax) + '" y1="' + (H - B + 10) + '" x2="' + r1(ax) + '" y2="' + (T - 14) + '" stroke="' + ink + '" stroke-width="3" marker-end="url(#' + id + '-tip)"/>');
  svg.push('<text x="' + (W - R + 18) + '" y="' + r1(ay + 10) + '" font-family="KaTeX_Math, serif" font-style="italic" font-size="34" fill="' + ink + '">' + esc(spec.xLabel || 'x') + '</text>');
  svg.push('<text x="' + r1(ax + 14) + '" y="' + (T - 4) + '" font-family="KaTeX_Math, serif" font-style="italic" font-size="34" fill="' + ink + '">' + esc(spec.yLabel || 'y') + '</text>');
  svg.push('</g>');

  var span = yr[1] - yr[0];
  var defaults = ['teal', 'coral', 'ink'];
  (spec.curves || []).forEach(function (c, n) {
    if (!c.id) throw new Error('every curve needs an id');
    var d = '';
    if (c.f) {
      var f = compileExpr(c.f);
      var from = c.from !== undefined ? Number(c.from) : xr[0], to = c.to !== undefined ? Number(c.to) : xr[1];
      var steps = 480, pen = false, last = null;
      for (var k = 0; k <= steps; k++) {
        var x = from + (to - from) * k / steps, y = f(x);
        var ok = isFinite(y) && y > yr[0] - 0.15 * span && y < yr[1] + 0.15 * span && !(last !== null && Math.abs(y - last) > span);
        if (ok) { d += (pen ? 'L' : 'M') + r1(X(x)) + ',' + r1(Y(y)); pen = true; } else pen = false;
        last = isFinite(y) ? y : null;
      }
    } else if (c.points && c.points.length > 1) {
      var p = c.points.map(function (q) { return [X(Number(q[0])), Y(Number(q[1]))]; });
      d = 'M' + r1(p[0][0]) + ',' + r1(p[0][1]);
      for (var j = 0; j < p.length - 1; j++) {
        if (c.smooth === false || p.length < 3) { d += 'L' + r1(p[j + 1][0]) + ',' + r1(p[j + 1][1]); continue; }
        var p0 = p[j - 1] || p[j], p1 = p[j], p2 = p[j + 1], p3 = p[j + 2] || p2;
        d += 'C' + r1(p1[0] + (p2[0] - p0[0]) / 6) + ',' + r1(p1[1] + (p2[1] - p0[1]) / 6) + ' ' +
          r1(p2[0] - (p3[0] - p1[0]) / 6) + ',' + r1(p2[1] - (p3[1] - p1[1]) / 6) + ' ' + r1(p2[0]) + ',' + r1(p2[1]);
      }
    } else throw new Error('curve ' + c.id + ' needs f (a formula in x) or points');
    if (!d) throw new Error('curve ' + c.id + ' has no point inside the y range; widen y');
    svg.push('<path id="' + esc(c.id) + '" d="' + d + '" fill="none" stroke="' + color(c.color, COLORS[defaults[n % 3]]) + '" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" clip-path="url(#' + id + '-clip)"/>');
    // The pen trace() moves along the curve; invisible until then.
    svg.push('<circle id="' + esc(c.id) + '-pen" cx="0" cy="0" r="13" fill="' + COLORS.coralFill + '" stroke="' + COLORS.ground + '" stroke-width="4" opacity="0" clip-path="url(#' + id + '-clip)"/>');
  });
  (spec.guides || []).forEach(function (g) {
    if (!g.id) throw new Error('every guide needs an id');
    var line;
    // With to: from the axis to that value. Without: right across the plot (an asymptote).
    if (g.x !== undefined) line = g.to !== undefined ? [X(g.x), ay, X(g.x), Y(g.to)] : [X(g.x), H - B, X(g.x), T];
    else if (g.y !== undefined) line = g.to !== undefined ? [ax, Y(g.y), X(g.to), Y(g.y)] : [L, Y(g.y), W - R, Y(g.y)];
    else throw new Error('guide ' + g.id + ' needs x or y');
    svg.push('<line id="' + esc(g.id) + '" x1="' + r1(line[0]) + '" y1="' + r1(line[1]) + '" x2="' + r1(line[2]) + '" y2="' + r1(line[3]) + '" stroke="' + color(g.color, dim) + '" stroke-width="3" stroke-linecap="round"' + (g.dashed ? ' stroke-dasharray="14 12"' : '') + '/>');
  });
  (spec.dots || []).forEach(function (o) {
    if (!o.id || !o.at) throw new Error('every dot needs an id and at: [x, y]');
    svg.push('<circle id="' + esc(o.id) + '" cx="' + r1(X(o.at[0])) + '" cy="' + r1(Y(o.at[1])) + '" r="11" fill="' + color(o.color, COLORS.coral) + '" stroke="' + COLORS.ground + '" stroke-width="3"/>');
  });
  svg.push('</svg>');
  host.innerHTML = svg.join('');

  // Notes are HTML so they can hold typeset maths; placed beside their point,
  // then moved down (or up) out of the way of a note placed before them.
  var placed = [];
  function overlaps(a, b) { return a.left < b.left + b.w + 8 && b.left < a.left + a.w + 8 && a.top < b.top + b.h + 6 && b.top < a.top + a.h + 6; }
  (spec.notes || []).forEach(function (o) {
    if (!o.id || !o.at) throw new Error('every note needs an id and at: [x, y]');
    var el = document.createElement('div');
    el.id = o.id;
    el.style.cssText = 'position:absolute;white-space:nowrap;color:' + color(o.color, ink) + ';font:600 30px Inter, sans-serif;';
    if (o.tex) {
      el.style.fontSize = '40px';
      var opts = typeof texOptions === 'function' ? texOptions() : { throwOnError: false, output: 'html' };
      katex.render(String(o.tex), el, opts);
    }
    else el.textContent = String(o.text || '');
    host.appendChild(el);
    var px = X(o.at[0]), py = Y(o.at[1]), w = el.offsetWidth, h = el.offsetHeight, gap = 18;
    var place = o.place || 'above-right';
    var left = place.indexOf('left') >= 0 ? px - w - gap : place.indexOf('right') >= 0 ? px + gap : px - w / 2;
    var top = place.indexOf('above') >= 0 ? py - h - gap : place.indexOf('below') >= 0 ? py + gap : py - h / 2;
    var box = { left: left, top: top, w: w, h: h };
    // Keep the axis lines clear: a note that would sit across one moves to the side its point is on.
    var yAxisInside = xr[0] < 0 && xr[1] > 0, xAxisInside = yr[0] < 0 && yr[1] > 0;
    if (yAxisInside && box.left < ax + 6 && box.left + w > ax - 6) box.left = px >= ax ? ax + 12 : ax - w - 12;
    if (xAxisInside && box.top < ay + 6 && box.top + h > ay - 6) box.top = py <= ay ? ay - h - 12 : ay + 12;
    var down = place.indexOf('above') < 0;
    for (var tries = 0; tries < 6 && placed.some(function (b) { return overlaps(box, b); }); tries++) {
      box.top += (down ? 1 : -1) * (h * 0.6 + 6);
    }
    placed.push(box);
    el.style.left = Math.round(box.left) + 'px';
    el.style.top = Math.round(box.top) + 'px';
  });
}
`;

type Compiled = (x: number) => number;
let compile: ((src: string) => Compiled) | undefined;

/** The page's own formula reader, for checking a formula before rendering. */
export function compileExpression(src: string): Compiled {
  compile ??= new Function(`${EXPR_JS}\nreturn compileExpr;`)() as (src: string) => Compiled;
  return compile(src);
}

/** The formulas in a scene's graph() calls, for the static check. */
export function graphFormulas(js: string): string[] {
  return [...js.matchAll(/\bf\s*:\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((m) => m[2]);
}
