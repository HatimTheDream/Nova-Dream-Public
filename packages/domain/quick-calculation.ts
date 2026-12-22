/** Small, exact base-ten calculations for the composer. No script execution,
 * network requests, unit guessing, or extraction from free-form messages. */
export type Calculation = { value: string; approximate: boolean };
type Fraction = { n: bigint; d: bigint };

function display({ n, d }: Fraction): Calculation | undefined {
  if (!d) return;
  const negative = (n < 0n) !== (d < 0n);
  if (n < 0n) n = -n;
  if (d < 0n) d = -d;
  const scale = 10_000_000_000n;
  const scaled = n * scale;
  const rounded = (scaled + d / 2n) / d;
  if (n && !rounded) return; // Never present a small nonzero result as zero.
  const fraction = String(rounded % scale).padStart(10, '0').replace(/0+$/, '');
  const value = (negative && n ? '-' : '') + String(rounded / scale) + (fraction ? '.' + fraction : '');
  if (value.length <= 30) return { value, approximate: scaled % d !== 0n };
}

export function quickCalculation(input: string): Calculation | undefined {
  if (input.length > 128 || /[\r\n]/.test(input)) return;
  const question = input.trim().replace(/^(?:what(?:['’]s| is)|how much is|calculate|compute)\s+/i, '');
  const source = question.replace(/[?=]$/, '').trim().replaceAll('−', '-').replaceAll('×', '*').replaceAll('÷', '/');
  if (!source || /[^\d.()+*/\s-]/.test(source)) return;
  // Ambiguous dates, phone numbers and version strings aren't requests for math.
  if (/^\d{1,4}([/-])\d{1,2}\1\d{1,4}$/.test(source) || /^\d{2,4}-\d{2,4}-\d{3,4}$/.test(source)) return;
  const tokens = source.match(/\d+(?:\.\d+)?|\.\d+|[()+*/-]/g);
  if (!tokens || tokens.length > 48 || tokens.join('') !== source.replace(/\s/g, '')) return;
  let cursor = 0, operations = 0;
  const read = (min: number, depth: number): Fraction | undefined => {
    if (depth > 8) return;
    const sign = tokens[cursor] === '-' ? -1n : 1n;
    if (sign < 0n) cursor++;
    const token = tokens[cursor++];
    let left: Fraction;
    if (token === '(') {
      const group = read(0, depth + 1);
      if (!group || tokens[cursor++] !== ')') return;
      left = { n: sign * group.n, d: group.d };
    } else {
      if (!token || !/^[\d.]/.test(token) || token.length > 16) return;
      const [whole, decimals = ''] = token.split('.');
      left = { n: sign * BigInt(whole + decimals), d: 10n ** BigInt(decimals.length) };
    }
    while (cursor < tokens.length) {
      const op = tokens[cursor];
      const priority = op === '+' || op === '-' ? 1 : op === '*' || op === '/' ? 2 : 0;
      if (!priority || priority < min) break;
      if (++operations > 12) return;
      cursor++;
      const right = read(priority + 1, depth + 1);
      if (!right) return;
      if (op === '*') left = { n: left.n * right.n, d: left.d * right.d };
      else if (op === '/') {
        if (!right.n) return;
        left = { n: left.n * right.d, d: left.d * right.n };
      } else {
        const delta = right.n * left.d;
        left = { n: left.n * right.d + (op === '+' ? delta : -delta), d: left.d * right.d };
      }
    }
    return left;
  };
  const result = read(0, 0);
  if (result && operations && cursor === tokens.length) return display(result);
}
