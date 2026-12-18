/**
 * A tiny, safe parser for curve expressions in one variable `x`.
 *
 * Graphs in a Visualise storyboard come from an LLM, so they are parsed here
 * into closures rather than evaluated as JavaScript. Supported: numbers, `x`,
 * `pi`, `e`, + - * / ^ (and `**`), parentheses, |abs| bars, implicit
 * multiplication (`2x`, `3(x+1)`, `x(x-1)`) and the functions below.
 */

type Fn = (x: number) => number;

const FUNCTIONS: Record<string, (v: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10,
  sqrt: Math.sqrt,
  abs: Math.abs,
};

const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };

type Token =
  | { type: 'num'; value: number }
  | { type: 'id'; value: string }
  | { type: 'op'; value: string };

export class MathExprError extends Error {}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i++;
    } else if (/[0-9.]/.test(ch)) {
      const match = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(source.slice(i));
      if (!match) throw new MathExprError(`Bad number at "${source.slice(i, i + 8)}"`);
      tokens.push({ type: 'num', value: Number(match[0]) });
      i += match[0].length;
    } else if (/[a-zA-Z]/.test(ch)) {
      const match = /^[a-zA-Z]+/.exec(source.slice(i))!;
      tokens.push({ type: 'id', value: match[0].toLowerCase() });
      i += match[0].length;
    } else if (ch === '*' && source[i + 1] === '*') {
      tokens.push({ type: 'op', value: '^' });
      i += 2;
    } else if ('+-*/^()|'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
    } else {
      throw new MathExprError(`Unexpected character "${ch}"`);
    }
  }
  return tokens;
}

/** Split an identifier run like "xsin" or "pix" into known names. */
function splitIdentifier(word: string): string[] {
  const names = ['x', ...Object.keys(CONSTANTS), ...Object.keys(FUNCTIONS)].sort(
    (a, b) => b.length - a.length,
  );
  const parts: string[] = [];
  let rest = word;
  while (rest) {
    const name = names.find((n) => rest.startsWith(n));
    if (!name) throw new MathExprError(`Unknown name "${word}" (use x, pi, e or a function)`);
    parts.push(name);
    rest = rest.slice(name.length);
  }
  return parts;
}

class Parser {
  private pos = 0;
  private depth = 0;
  private readonly tokens: Token[];

  constructor(tokens: Token[]) {
    this.tokens = tokens.flatMap((t): Token[] =>
      t.type === 'id'
        ? splitIdentifier(t.value).map((value) => ({ type: 'id' as const, value }))
        : [t],
    );
  }

  parse(): Fn {
    const fn = this.expression();
    if (this.pos < this.tokens.length) {
      throw new MathExprError(`Unexpected "${this.describe(this.tokens[this.pos])}"`);
    }
    return fn;
  }

  private describe(t: Token): string {
    return String(t.value);
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private isOp(value: string): boolean {
    const t = this.peek();
    return t?.type === 'op' && t.value === value;
  }

  private expect(value: string) {
    if (!this.isOp(value)) throw new MathExprError(`Expected "${value}"`);
    this.pos++;
  }

  private guard<T>(f: () => T): T {
    if (++this.depth > 60) throw new MathExprError('Expression is nested too deeply');
    try {
      return f();
    } finally {
      this.depth--;
    }
  }

  private expression(): Fn {
    return this.guard(() => {
      let left = this.term();
      while (this.isOp('+') || this.isOp('-')) {
        const op = (this.tokens[this.pos++] as { value: string }).value;
        const a = left;
        const b = this.term();
        left = op === '+' ? (x) => a(x) + b(x) : (x) => a(x) - b(x);
      }
      return left;
    });
  }

  /** Whether the next token can start an implicitly multiplied factor. */
  private startsFactor(): boolean {
    const t = this.peek();
    if (!t) return false;
    if (t.type === 'num' || t.type === 'id') return true;
    return t.type === 'op' && t.value === '(';
  }

  private term(): Fn {
    let left = this.unary();
    for (;;) {
      if (this.isOp('*') || this.isOp('/')) {
        const op = (this.tokens[this.pos++] as { value: string }).value;
        const a = left;
        const b = this.unary();
        left = op === '*' ? (x) => a(x) * b(x) : (x) => a(x) / b(x);
      } else if (this.startsFactor()) {
        const a = left;
        const b = this.power();
        left = (x) => a(x) * b(x);
      } else {
        return left;
      }
    }
  }

  private unary(): Fn {
    if (this.isOp('-')) {
      this.pos++;
      const a = this.unary();
      return (x) => -a(x);
    }
    if (this.isOp('+')) {
      this.pos++;
      return this.unary();
    }
    return this.power();
  }

  private power(): Fn {
    const base = this.primary();
    if (this.isOp('^')) {
      this.pos++;
      const exponent = this.guard(() => this.unary());
      return (x) => Math.pow(base(x), exponent(x));
    }
    return base;
  }

  private primary(): Fn {
    const t = this.peek();
    if (!t) throw new MathExprError('Expression ended early');
    if (t.type === 'num') {
      this.pos++;
      const v = t.value;
      return () => v;
    }
    if (t.type === 'id') {
      this.pos++;
      if (t.value === 'x') return (x) => x;
      if (t.value in CONSTANTS) {
        const v = CONSTANTS[t.value];
        return () => v;
      }
      const f = FUNCTIONS[t.value];
      this.expect('(');
      const arg = this.expression();
      this.expect(')');
      return (x) => f(arg(x));
    }
    if (t.value === '(') {
      this.pos++;
      const inner = this.expression();
      this.expect(')');
      return inner;
    }
    if (t.value === '|') {
      this.pos++;
      const inner = this.expression();
      this.expect('|');
      return (x) => Math.abs(inner(x));
    }
    throw new MathExprError(`Unexpected "${t.value}"`);
  }
}

/** Parse `source` into a function of x. Throws {@link MathExprError} on bad input. */
export function parseMathExpr(source: string): Fn {
  if (source.length > 200) throw new MathExprError('Expression is too long');
  return new Parser(tokenize(source)).parse();
}
