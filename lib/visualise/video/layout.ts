/**
 * The layout pass every Visualise page runs before its timeline is handed
 * over (classroom, checker and render alike). The model places parts in a
 * diagram; this pass makes the result readable whatever the subject, from the
 * page's real geometry rather than rules about any one kind of drawing:
 *
 * - fit: each equation and text block shrinks until it fits the box that
 *   would clip it (the canvas safe area, an svg, a foreignObject, any
 *   container that hides overflow), so nothing is cut off;
 * - labels: at the end of every step it measures where each line and label is
 *   on screen. A label lying on a line or on another label moves to the
 *   nearest clear spot near where it was, one that stays clear at every
 *   moment the label shows.
 *
 * It moves labels by their own position (svg x/y, css left/top), never by
 * transform, so the model's moves (rise, pop, turn) still apply on top.
 */
export const LAYOUT_JS = String.raw`
var LAYOUT_SAFE = { left: 100, right: 1820, top: 180, bottom: 1000 };
function layoutFrame() {
  var r = document.getElementById('root').getBoundingClientRect();
  var k = (r.width || 1920) / 1920;
  return { r: r, k: k, safe: {
    left: r.left + LAYOUT_SAFE.left * k, right: r.left + LAYOUT_SAFE.right * k,
    top: r.top + LAYOUT_SAFE.top * k, bottom: r.top + LAYOUT_SAFE.bottom * k } };
}
// The box that would cut el off: the canvas, and every svg, foreignObject or
// container around it that hides overflow.
function clipBoxOf(el, frame) {
  var r = frame.r;
  var b = { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  for (var e = el.parentElement; e && e.id !== 'root'; e = e.parentElement) {
    var s = getComputedStyle(e), tag = e.tagName.toLowerCase();
    if (tag === 'foreignobject' || tag === 'svg' || /hidden|clip|auto|scroll/.test(s.overflowX + ' ' + s.overflowY)) {
      var c = e.getBoundingClientRect();
      if (!c.width || !c.height) continue;
      b = { left: Math.max(b.left, c.left), right: Math.min(b.right, c.right), top: Math.max(b.top, c.top), bottom: Math.min(b.bottom, c.bottom) };
    }
  }
  return b;
}
// Shrink el's font until what measure() returns fits the box that clips it.
function fitInto(el, measure, frame, least) {
  for (var round = 0; round < 3; round++) {
    var box = measure();
    if (!box.width || !box.height) return;
    var clip = clipBoxOf(el, frame), pad = 4 * frame.k, want = 1;
    if (box.right > clip.right + 1 || box.left < clip.left - 1) {
      var room = Math.min(clip.right, box.right) - Math.max(clip.left, box.left) - pad;
      // Shrinking keeps the left edge: it can only pull the right edge in.
      if (box.left >= clip.left - 1) room = clip.right - box.left - pad;
      if (room > 20) want = Math.min(want, room / box.width);
    }
    if (box.bottom > clip.bottom + 1 && box.top >= clip.top - 1) {
      var tall = clip.bottom - box.top - pad;
      if (tall > 20) want = Math.min(want, tall / box.height);
    }
    if (!(want < 0.995)) return;
    var size = parseFloat(getComputedStyle(el).fontSize) || 56;
    var next = Math.max(least, Math.floor(size * want));
    if (next >= size) return;
    el.style.fontSize = next + 'px';
  }
}
function layoutOwnText(el) {
  return Array.prototype.some.call(el.childNodes, function (n) { return n.nodeType === 3 && n.textContent.trim(); });
}
function layoutTextBox(el) {
  var q = document.createRange();
  q.selectNodeContents(el);
  return q.getBoundingClientRect();
}
function layoutFit() {
  var frame = layoutFrame();
  document.querySelectorAll('.scene [data-tex]').forEach(function (el) {
    if (el.closest('[data-graph]') || el.closest('.cap')) return;
    var inner = el.querySelector('.katex') || el;
    fitInto(el, function () { return inner.getBoundingClientRect(); }, frame, 24);
  });
  // Plain text blocks outside any svg.
  document.querySelectorAll('.scene *').forEach(function (el) {
    if (el.closest('svg') || el.closest('[data-tex]') || el.closest('[data-graph]') || !layoutOwnText(el)) return;
    fitInto(el, function () { return layoutTextBox(el); }, frame, 22);
  });
}

function layoutSeen(el, stop) {
  var o = 1;
  for (var e = el; e && e !== stop; e = e.parentNode) {
    if (e.nodeType !== 1) continue;
    var s = getComputedStyle(e);
    if (s.display === 'none' || s.visibility === 'hidden') return 0;
    o *= parseFloat(s.opacity);
  }
  return o;
}
function layoutWords(el) { return (el.getAttribute('data-tex') || el.textContent || '').replace(/\s+/g, ' ').trim(); }
// The labels of a scene: svg text, and short absolutely placed html text.
function layoutLabels(section) {
  var out = [];
  section.querySelectorAll('text').forEach(function (el) {
    if (el.closest('[data-graph]') || el.closest('defs') || !layoutWords(el)) return;
    out.push({ el: el, svg: true, movable: layoutWords(el).length >= 3 && !el.hasAttribute('transform') });
  });
  section.querySelectorAll('*').forEach(function (el) {
    if (el.closest('svg') || el.closest('[data-graph]') || el.parentElement.closest('[data-tex]')) return;
    var tex = el.hasAttribute('data-tex');
    if (!tex && !layoutOwnText(el)) return;
    // Text inside a label is part of that label.
    for (var up = el.parentElement; up && up !== section; up = up.parentElement) {
      if (up.hasAttribute('data-tex') || layoutOwnText(up)) return;
    }
    var words = layoutWords(el);
    var absolute = getComputedStyle(el).position === 'absolute';
    var short = words.length >= 3 && words.length <= (tex ? 24 : 60) && !el.querySelector('div, p, ul, ol, table, svg');
    out.push({ el: el, svg: false, movable: absolute && short });
  });
  return out;
}
function layoutBox(item) {
  if (item.svg) return item.el.getBoundingClientRect();
  if (item.el.hasAttribute('data-tex')) return (item.el.querySelector('.katex') || item.el).getBoundingClientRect();
  return layoutTextBox(item.el);
}
function layoutStrokes(section, frame) {
  var pts = [];
  section.querySelectorAll('line, path, polyline, polygon, rect, circle, ellipse').forEach(function (el) {
    if (el.closest('[data-graph]') || el.closest('[data-flow]') || el.closest('defs') || el.closest('marker') || el.closest('clipPath')) return;
    var s = getComputedStyle(el);
    if (!s.stroke || s.stroke === 'none' || !(parseFloat(s.strokeWidth) > 0) || layoutSeen(el, section) < 0.15) return;
    if (typeof el.getTotalLength !== 'function' || !el.getScreenCTM() || !el.ownerSVGElement) return;
    var len = el.getTotalLength(), ctm = el.getScreenCTM(), svg = el.ownerSVGElement;
    if (!len) return;
    var step = Math.max(3 * frame.k, len / 300);
    for (var d = 0; d <= len; d += step) {
      var q = el.getPointAtLength(d), p = svg.createSVGPoint();
      p.x = q.x; p.y = q.y;
      p = p.matrixTransform(ctm);
      pts.push(p.x, p.y);
    }
  });
  return pts;
}
// A label's box: its letters' width, and its height without the empty line
// space above and below, so a pointer line ending at its side is fine but no
// line may cross a letter.
function layoutInset(b, dx, dy) {
  var ix = Math.min(2, b.width * 0.05), iy = b.height * 0.14;
  return { left: b.left + ix + dx, right: b.right - ix + dx, top: b.top + iy + dy, bottom: b.bottom - iy + dy };
}
function layoutClash(box, strokes, others, bounds) {
  var n = 0;
  if (box.left < bounds.left || box.right > bounds.right || box.top < bounds.top || box.bottom > bounds.bottom) n += 50;
  for (var i = 0; i < strokes.length; i += 2) {
    var x = strokes[i], y = strokes[i + 1];
    if (x > box.left && x < box.right && y > box.top && y < box.bottom) n++;
  }
  others.forEach(function (o) {
    var w = Math.min(box.right, o.right) - Math.max(box.left, o.left);
    var h = Math.min(box.bottom, o.bottom) - Math.max(box.top, o.top);
    if (w > 0 && h > 0) n += 10;
  });
  return n;
}
function layoutMove(item, dx, dy) {
  if (item.svg) {
    var ctm = item.el.getScreenCTM();
    var ux = ctm && ctm.a ? dx / ctm.a : dx, uy = ctm && ctm.d ? dy / ctm.d : dy;
    [item.el].concat(Array.prototype.slice.call(item.el.querySelectorAll('tspan'))).forEach(function (t) {
      if (t !== item.el && !t.hasAttribute('x') && !t.hasAttribute('y')) return;
      t.setAttribute('x', (parseFloat(t.getAttribute('x')) || 0) + ux);
      t.setAttribute('y', (parseFloat(t.getAttribute('y')) || 0) + uy);
    });
    return;
  }
  var s = getComputedStyle(item.el), k = layoutFrame().k || 1;
  item.el.style.left = (parseFloat(s.left) || 0) + dx / k + 'px';
  item.el.style.top = (parseFloat(s.top) || 0) + dy / k + 'px';
  item.el.style.right = 'auto';
  item.el.style.bottom = 'auto';
}
// points: the end of every step, with its scene: [{ t, n }].
function layoutLabelsPass(points) {
  var frame = layoutFrame();
  var scenes = {};
  points.forEach(function (p) { (scenes[p.n] = scenes[p.n] || []).push(p.t); });
  Object.keys(scenes).forEach(function (n) {
    var section = document.getElementById('scene-' + n);
    if (!section) return;
    var labels = layoutLabels(section);
    if (!labels.length) return;
    // Measure every moment once: where each label is, and every line.
    var moments = scenes[n].map(function (t) {
      tl.seek(t, false);
      return {
        strokes: layoutStrokes(section, frame),
        boxes: labels.map(function (item) {
          var b = layoutBox(item);
          return layoutSeen(item.el, section) >= 0.15 && b.width && b.height ? b : null;
        }),
      };
    });
    var bounds = frame.safe;
    var fixed = moments.map(function () { return []; });
    // Labels in the order they first show; each one settles before the next.
    var order = labels.map(function (item, i) {
      var first = moments.findIndex(function (m) { return m.boxes[i]; });
      return { i: i, first: first < 0 ? 1e9 : first };
    }).sort(function (a, b) { return a.first - b.first || a.i - b.i; });
    var rings = [];
    for (var radius = 10; radius <= 170; radius += 12) {
      for (var a = 0; a < 16; a++) {
        var ang = a * Math.PI / 8;
        rings.push([Math.round(Math.cos(ang) * radius), Math.round(Math.sin(ang) * radius)]);
      }
    }
    order.forEach(function (o) {
      var item = labels[o.i];
      var shown = moments.map(function (m, j) { return m.boxes[o.i] ? j : -1; }).filter(function (j) { return j >= 0; });
      if (!shown.length) return;
      function cost(dx, dy) {
        return shown.reduce(function (sum, j) {
          return sum + layoutClash(layoutInset(moments[j].boxes[o.i], dx, dy), moments[j].strokes, fixed[j], bounds);
        }, 0);
      }
      var best = [0, 0], bestCost = cost(0, 0);
      if (bestCost > 0 && item.movable) {
        var kx = frame.k;
        for (var c = 0; c < rings.length && bestCost > 0; c++) {
          var dx = rings[c][0] * kx, dy = rings[c][1] * kx;
          var here = cost(dx, dy);
          if (here < bestCost) { best = [dx, dy]; bestCost = here; }
        }
        if (best[0] || best[1]) layoutMove(item, best[0], best[1]);
      }
      shown.forEach(function (j) {
        var b = moments[j].boxes[o.i];
        fixed[j].push(layoutInset(b, best[0], best[1]));
      });
    });
  });
  tl.seek(0, false);
}
`;
