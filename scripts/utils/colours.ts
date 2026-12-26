// The colours written in a source file, for check-colours.mjs: those that should be a role of
// src-shared/config/theme/colors.json (docs/en/architecture/COLOURS.md), and the roles it names.
// A stylesheet is read without its comments, a value at a time; TypeScript through its own parser,
// the strings and the templates only.
import ts from 'typescript';

import { commentsOf } from './comments';

/** A colour that should be a role: its line (1-based), what is written, and why it's refused */
export interface ColourFinding {
  line: number;
  text: string;
  kind: 'literal' | 'shade' | 'unknown';
}

export interface FileColours {
  findings: ColourFinding[];
  /** The roles named, as paths; a path ending in a dot stands for all under it (`…led.${color}`) */
  roles: Set<string>;
}

const NAMED =
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'.replace(
    / /g,
    '|'
  );
/** A colour written out: `#rrggbb` and its short forms, or a colour function of numbers */
const WRITTEN =
  /(?<![\w&#])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*-?\.?\d[^)]*\)/gi;
const NAME = new RegExp(`(?<![\\w.$#@&:/-])(?:${NAMED})(?![\\w(:-])`, 'gi');
/** One of Joy's own shades by its number, or its white and black: they don't follow the mode */
const SHADE =
  /--joy-palette-(?:(?:primary|neutral|danger|success|warning)-\d+|common-(?:white|black))\b|^(?:primary|neutral|danger|success|warning)\.\d+$|^common\.(?:white|black)$/g;
const ROLE = /--joy-colour-([\w-]+)/g;
/** What a string is given to, when it's a colour; a name counts there, and alone (`'white'`) */
const COLOUR_NAME = /colou?r$|^(?:background|bg|fill|stroke|border|outline|boxShadow)$/i;

/** What a link's `#add` is given to */
const LINK_NAME = /^(?:href|to|id|hash)$/;

class Findings {
  readonly findings: ColourFinding[] = [];
  readonly roles = new Set<string>();
  readonly known: ReadonlySet<string>;
  private readonly text: string;

  constructor(known: ReadonlySet<string>, text: string) {
    this.known = known;
    this.text = text;
  }

  add(kind: ColourFinding['kind'], text: string, offset: number) {
    this.findings.push({ kind, text, line: this.text.slice(0, offset).split('\n').length });
  }

  /** A role named by its path, or the start of one (`prefix`, ending in a dot) */
  role(path: string, offset: number) {
    const found = path.endsWith('.')
      ? [...this.known].some(role => role.startsWith(path))
      : this.known.has(path);
    if (found) this.roles.add(path);
    else this.add('unknown', path, offset);
  }

  /** The colours in a value or a string; `named`: the names (`white`) are colours in it too */
  read(text: string, offset: number, named: boolean) {
    for (const match of text.matchAll(WRITTEN)) this.add('literal', match[0], offset + match.index);
    for (const match of text.matchAll(SHADE)) this.add('shade', match[0], offset + match.index);
    if (named)
      for (const match of text.matchAll(NAME)) this.add('literal', match[0], offset + match.index);
    for (const match of text.matchAll(ROLE))
      this.role(match[1].replace(/-/g, '.'), offset + match.index);
  }
}

function stylesheetColours(text: string, found: Findings) {
  let code = text;
  for (const { start, end } of commentsOf(text, 'css'))
    code = code.slice(0, start) + code.slice(start, end).replace(/[^\n]/g, ' ') + code.slice(end);
  // `#{…}` holds braces that end nothing; a file's name may be a colour's
  code = code
    .replace(/#\{([^}]*)\}/g, '  $1 ')
    .replace(/\burl\([^)]*\)/g, url => ' '.repeat(url.length));
  for (const { 0: statement, index } of code.matchAll(/[^;{}]+/g)) {
    const rule = statement.trimStart().startsWith('@');
    // Before a brace it's a selector (`#add`, `a:hover`), but for a rule of SCSS's own
    if (code[index + statement.length] === '{' && !rule) continue;
    const colon = rule ? 0 : statement.indexOf(':');
    if (colon < 0) continue;
    found.read(statement.slice(colon), index + colon, true);
  }
}

/** The name a string is given to: a property's, an attribute's, a variable's or a parameter's */
function givenTo(node: ts.Node): string {
  let { parent } = node;
  while (
    parent &&
    (ts.isConditionalExpression(parent) ||
      ts.isParenthesizedExpression(parent) ||
      ts.isJsxExpression(parent) ||
      ts.isBinaryExpression(parent) ||
      ts.isAsExpression(parent))
  ) {
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken)
      return parent.left.getText().split('.').pop() ?? '';
    parent = parent.parent;
  }
  if (
    ts.isPropertyAssignment(parent) ||
    ts.isJsxAttribute(parent) ||
    ts.isVariableDeclaration(parent) ||
    ts.isBindingElement(parent) ||
    ts.isParameter(parent)
  )
    return parent.name.getText().replace(/['"]/g, '');
  return '';
}

function codeColours(text: string, file: string, found: Findings) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const groups = [...new Set([...found.known].map(role => role.split('.', 1)[0]))];
  const isPath = new RegExp(`^(?:${groups.join('|')})(?:\\.\\w+)+\\.?$`);
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const name = givenTo(node);
      const named = /^\w+$/.test(node.text) && COLOUR_NAME.test(name);
      if (!LINK_NAME.test(name)) found.read(node.text, node.getStart(), named);
      if (isRoleArgument(node)) found.role(node.text, node.getStart());
      else if (isPath.test(node.text) && found.known.has(node.text)) found.roles.add(node.text);
    } else if (ts.isTemplateExpression(node)) {
      for (const part of [node.head, ...node.templateSpans.map(span => span.literal)])
        found.read(part.text, part.getStart(), false);
      const start = node.head.text;
      if (isPath.test(start) && start.endsWith('.')) {
        if (isRoleArgument(node)) found.role(start, node.getStart());
        else if ([...found.known].some(role => role.startsWith(start))) found.roles.add(start);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

/** `themeColor('…')` and `themeCssColor('…')`: what they're given is a role, or a mistake */
function isRoleArgument(node: ts.Node): boolean {
  const { parent } = node;
  return (
    ts.isCallExpression(parent) &&
    parent.arguments[0] === node &&
    /^theme(?:Css)?Color$/.test(parent.expression.getText())
  );
}

/** The colours of a stylesheet or a TypeScript file; `known`: the table's roles, as paths */
export function coloursOf(text: string, file: string, known: ReadonlySet<string>): FileColours {
  const found = new Findings(known, text);
  if (/\.s?css$/.test(file)) stylesheetColours(text, found);
  else codeColours(text, file, found);
  return { findings: found.findings, roles: found.roles };
}

/** The table's roles, as paths (`app.text.soft`) */
export function rolesOf(table: object, above = ''): string[] {
  return Object.entries(table).flatMap(([name, entry]) => {
    const path = above ? `${above}.${name}` : name;
    if (typeof entry !== 'object' || entry === null) return [];
    return 'dark' in entry ? [path] : rolesOf(entry, path);
  });
}
