'use client';

import { useMemo } from 'react';

import { curvePath, labelSpot } from '@/lib/visualise/compile';
import type { GraphVisual } from '@/lib/visualise/lesson';
import { renderVisualLatex, VISUAL_PALETTE as P } from '@/lib/visualise/latex';
import { parseMathExpr } from '@/lib/visualise/math-expr';

const W = 800;
const H = 520;
const COLOR = { chalk: P.chalk, teal: P.teal, coral: P.coral, yellow: P.yellow } as const;

function niceStep(span: number): number {
  const raw = span / 10;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  return (norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10) * mag;
}

function Tex({ source }: { source: string }) {
  const html = useMemo(() => {
    try {
      return renderVisualLatex(source, false);
    } catch {
      return null;
    }
  }, [source]);
  return html ? <span dangerouslySetInnerHTML={{ __html: html }} /> : <span>{source}</span>;
}

/** A graph drawn beside the working; curves are drawn in like a pen stroke. */
export function TutorGraph({ graph }: { graph: GraphVisual }) {
  const drawn = useMemo(() => {
    const [x0, x1] = graph.xRange;
    const [y0, y1] = graph.yRange;
    const px = (x: number) => ((x - x0) / (x1 - x0)) * W;
    const py = (y: number) => H - ((y - y0) / (y1 - y0)) * H;
    const ax = x0 <= 0 && x1 >= 0 ? px(0) : 0;
    const ay = y0 <= 0 && y1 >= 0 ? py(0) : H;
    const ticks: { x1: number; y1: number; x2: number; y2: number }[] = [];
    const sx = niceStep(x1 - x0);
    for (let x = Math.ceil(x0 / sx) * sx; x <= x1; x += sx) {
      if (Math.abs(x) >= sx / 2) ticks.push({ x1: px(x), y1: ay - 6, x2: px(x), y2: ay + 6 });
    }
    const sy = niceStep(y1 - y0);
    for (let y = Math.ceil(y0 / sy) * sy; y <= y1; y += sy) {
      if (Math.abs(y) >= sy / 2) ticks.push({ x1: ax - 6, y1: py(y), x2: ax + 6, y2: py(y) });
    }
    const fns = graph.curves.map((curve) => {
      try {
        return parseMathExpr(curve.expr);
      } catch {
        return () => NaN;
      }
    });
    const placed: { x: number; y: number }[] = [];
    const curves = graph.curves.map((curve, i) => {
      const spot = curve.label
        ? labelSpot(fns, i, graph.xRange, graph.yRange, px, py, placed)
        : undefined;
      if (spot) placed.push(spot);
      return {
        d: curvePath(fns[i], graph.xRange, graph.yRange, px, py),
        color: COLOR[curve.color],
        label: curve.label,
        spot,
      };
    });
    return { px, py, ax, ay, ticks, curves };
  }, [graph]);

  const { px, py, ax, ay, ticks, curves } = drawn;
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;

  return (
    <div className="relative w-full" style={{ aspectRatio: `${W} / ${H}` }}>
      <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 size-full overflow-visible">
        <g stroke={P.muted} strokeWidth={2} opacity={0.7}>
          <line x1={0} y1={ay} x2={W} y2={ay} />
          <line x1={ax} y1={0} x2={ax} y2={H} />
          {ticks.map((t, i) => (
            <line key={i} {...t} />
          ))}
        </g>
        {graph.verticals?.map((v, i) => (
          <line
            key={`v${i}`}
            x1={px(v.x)}
            x2={px(v.x)}
            y1={0}
            y2={H}
            stroke={COLOR[v.color]}
            strokeWidth={2.5}
            strokeDasharray="10 10"
          />
        ))}
        <clipPath id="tutor-graph-clip">
          <rect width={W} height={H} />
        </clipPath>
        <g clipPath="url(#tutor-graph-clip)">
          {curves.map((c, i) => (
            <path
              key={`c${i}`}
              d={c.d}
              pathLength={1}
              fill="none"
              stroke={c.color}
              strokeWidth={4.5}
              strokeLinecap="round"
              className="tutor-draw"
              style={{ animationDelay: `${0.4 + i * 1.2}s` }}
            />
          ))}
        </g>
        {graph.points?.map((p, i) => (
          <circle
            key={`p${i}`}
            cx={px(p.x)}
            cy={py(p.y)}
            r={8}
            fill={P.yellow}
            className="tutor-pop"
            style={{ animationDelay: `${0.6 + curves.length * 1.2}s` }}
          />
        ))}
      </svg>
      {curves.map((c, i) =>
        c.label && c.spot ? (
          <div
            key={`cl${i}`}
            className="tutor-pop absolute text-sm"
            style={{
              left: pct(Math.min(W - 160, c.spot.x + 12), W),
              top: pct(Math.max(0, c.spot.y - 56), H),
              color: c.color,
              animationDelay: `${1.2 + i * 1.2}s`,
            }}
          >
            <Tex source={c.label} />
          </div>
        ) : null,
      )}
      {graph.verticals?.map((v, i) =>
        v.label ? (
          <div
            key={`vl${i}`}
            className="absolute top-0 text-sm"
            style={{ left: pct(px(v.x) + 8, W), color: COLOR[v.color] }}
          >
            <Tex source={v.label} />
          </div>
        ) : null,
      )}
      {graph.points?.map((p, i) =>
        p.label ? (
          <div
            key={`pl${i}`}
            className="tutor-pop absolute text-sm"
            style={{
              left: pct(px(p.x) + 12, W),
              top: pct(Math.max(0, py(p.y) - 40), H),
              color: P.yellow,
              animationDelay: `${0.8 + curves.length * 1.2}s`,
            }}
          >
            <Tex source={p.label} />
          </div>
        ) : null,
      )}
    </div>
  );
}

export { Tex as TutorTex };
