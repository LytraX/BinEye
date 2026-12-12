const presetPatterns = new Map([
  ['ISO 8601', "uuuu-MM-dd'T'HH:mm:ssXXX"],
  ['RFC 3339', "uuuu-MM-dd'T'HH:mm:ssXXX"],
  ['RFC 5322', 'EEE, dd MMM uuuu HH:mm:ss Z'],
  ['HTTP date', "EEE, dd MMM uuuu HH:mm:ss 'GMT'"],
  ['Web server log', 'dd/MMM/uuuu:HH:mm:ss Z'],
  ['UNIX date', '%a %b %e %T %Z %Y'],
  ['yyyy-MM-dd', 'yyyy-MM-dd'],
  ['dd/MM/yyyy', 'dd/MM/yyyy'],
  ['MM/dd/yyyy', 'MM/dd/yyyy'],
  ['EEEE d MMMM yyyy', 'EEEE d MMMM yyyy'],
  ['ISO week date', "YYYY-'W'ww-e"],
]);
export const presets = Array.from(presetPatterns.keys());

const unicode: Record<string, string> = {
  y: 'year',
  u: 'extendedYear',
  Y: 'weekYear',
  M: 'month',
  d: 'day',
  D: 'ordinal',
  E: 'weekday',
  e: 'weekday',
  w: 'week',
  a: 'period',
  h: 'hour12',
  H: 'hour',
  m: 'minute',
  s: 'second',
  S: 'fraction',
  X: 'offset',
  x: 'offset',
  Z: 'offset',
  z: 'zone',
};
const posix: Record<string, string> = {
  '%Y': 'extendedYear',
  '%y': 'year',
  '%m': 'month',
  '%d': 'day',
  '%e': 'day',
  '%j': 'ordinal',
  '%H': 'hour',
  '%I': 'hour12',
  '%M': 'minute',
  '%S': 'second',
  '%p': 'period',
  '%a': 'weekday',
  '%A': 'weekday',
  '%b': 'month',
  '%B': 'month',
  '%z': 'offset',
  '%:z': 'offset',
  '%Z': 'zone',
  '%F': 'date',
  '%T': 'time',
  '%G': 'weekYear',
  '%V': 'week',
  '%u': 'weekday',
  '%%': 'literal',
  '%f': 'microseconds',
  '%N': 'nanoseconds',
};

const unicodeFields = /''|'(?:[^']|'')*'|([A-Za-z])\1*/g;

export function legend(text: string) {
  const pattern = presetPatterns.get(text) ?? text;
  if (pattern === 'Auto') return { fields: [], warnings: [] };
  const strftime = pattern.includes('%');
  const fields = Array.from(pattern.matchAll(strftime ? /%:z|%.?/g : unicodeFields), ([token]) => {
    const meaning = strftime ? posix[token] : token.startsWith("'") ? 'literal' : unicode[token[0]];
    return { token, meaning: meaning ?? 'unsupported' };
  });
  const warnings: string[] = [];
  if (!strftime) {
    if (fields.some(f => f.token === 'YYYY') && !fields.some(f => f.meaning === 'week'))
      warnings.push('weekYear');
    if (fields.some(f => f.token === 'DD') && fields.some(f => f.token === 'MM'))
      warnings.push('ordinal');
  }
  if (
    fields.some(f => f.meaning === 'week') &&
    fields.some(f => f.meaning === 'year' || f.meaning === 'extendedYear')
  )
    warnings.push(strftime ? 'strftimeCalendarWeek' : 'calendarWeek');
  return { fields, warnings };
}
