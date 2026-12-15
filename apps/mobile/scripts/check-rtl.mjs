// The phone's layout-direction check (step 3 of the international plan, part of
// `pnpm --filter @assettracker/mobile lint`, so CI enforces it): styles use logical sides, so the layout mirrors
// for a right-to-left language (Arabic) by itself.
//  - `marginLeft`/`Right`, `paddingLeft`/`Right`, `borderLeft*`/`borderRight*` and the `border(Top|Bottom)(Left|Right)
//    Radius` corners are refused: use `marginStart`/`End`, `paddingStart`/`End`, `borderStart*`/`borderEnd*`,
//    `borderTopStartRadius`...;
//  - `left:` / `right:` in a style object (one with another style key, or a `style` prop's value) are refused: use
//    `start:` / `end:`;
//  - `textAlign: 'left'` / `'right'` are refused: use `'start'` / `'end'` (or leave it out).
// A deliberately physical style (the scan frame over the camera picture, a chart) gets `// rtl-ignore: <reason>` on
// its line, on the line above, or above the style entry that holds it. The guide:
// docs/engineering/translations-mobile.md.
//
//   node scripts/check-rtl.mjs [files or folders...]   (default: src; tests, src/test and src/integration skipped)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Always physical: the logical name to use instead. */
function logicalName(name) {
  const m =
    /^(margin|padding)(Left|Right)$/.exec(name) ??
    /^(border)(Left|Right)(Width|Color|Style)?$/.exec(name) ??
    /^(border(?:Top|Bottom))(Left|Right)(Radius)$/.exec(name);
  if (!m) return undefined;
  return `${m[1]}${m[2] === 'Left' ? 'Start' : 'End'}${m[3] ?? ''}`;
}

/** Keys that make an object literal a style (so its `left`/`right` are sides, not data). */
const STYLE_KEY =
  /^(position|top|bottom|start|end|width|height|minWidth|maxWidth|minHeight|maxHeight|zIndex|flex\w*|align\w+|justifyContent|margin\w*|padding\w*|border\w*|backgroundColor|opacity|transform|elevation|overflow|aspectRatio|inset\w*|gap|rowGap|columnGap|shadow\w*)$/;

const SKIP = [/\.test\.tsx?$/, /\.d\.ts$/, new RegExp(`src\\${sep}(test|integration)\\${sep}`)];

function collect(path, out) {
  const stat = statSync(path);
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) {
      if (name === 'node_modules') continue;
      collect(join(path, name), out);
    }
  } else if (/\.tsx?$/.test(path) && !SKIP.some((re) => re.test(path))) out.push(path);
  return out;
}

const propName = (p) =>
  p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : undefined;

/** Whether an object literal is the value of a `style`-like JSX prop (through arrays, conditions, arrows). */
function inStyleProp(obj) {
  let node = obj.parent;
  while (node) {
    if (ts.isJsxAttribute(node)) return /style$/i.test(node.name.getText());
    if (ts.isPropertyAssignment(node)) return /style$/i.test(propName(node) ?? '');
    if (
      ts.isArrayLiteralExpression(node) ||
      ts.isConditionalExpression(node) ||
      ts.isParenthesizedExpression(node) ||
      ts.isBinaryExpression(node) ||
      ts.isJsxExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression?.(node)
    ) {
      node = node.parent;
      continue;
    }
    return false;
  }
  return false;
}

function isStyleObject(obj) {
  const siblings = obj.properties.map(propName).filter(Boolean);
  return siblings.some((k) => STYLE_KEY.test(k)) || inStyleProp(obj);
}

/** The string literals a `textAlign` value can take (`'left'`, `cond ? 'left' : 'center'`). */
function literals(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isConditionalExpression(node))
    return [...literals(node.whenTrue), ...literals(node.whenFalse)];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node))
    return literals(node.expression);
  return [];
}

export function checkSource(fileName, source) {
  const problems = [];
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = source.split(/\r?\n/);
  const marked = (line) =>
    /rtl-ignore/.test(lines[line] ?? '') || /rtl-ignore/.test(lines[line - 1] ?? '');
  const ignored = (node) => {
    for (let n = node; n && !ts.isSourceFile(n); n = n.parent) {
      if (n === node || ts.isPropertyAssignment(n) || ts.isJsxAttribute(n)) {
        if (marked(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line)) return true;
      }
      if (ts.isStatement(n)) break;
    }
    return false;
  };
  const report = (node, message) => {
    if (ignored(node)) return;
    const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    problems.push(`${fileName}:${line + 1}:${character + 1} ${message}`);
  };

  const visit = (node) => {
    if (ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(node.parent)) {
      const name = propName(node);
      const logical = name ? logicalName(name) : undefined;
      if (logical) report(node, `physical style ${name} (use ${logical})`);
      else if ((name === 'left' || name === 'right') && isStyleObject(node.parent))
        report(node, `physical style ${name}: (use ${name === 'left' ? 'start' : 'end'}:)`);
      else if (name === 'textAlign') {
        const side = literals(node.initializer).find((v) => v === 'left' || v === 'right');
        if (side) report(node, `textAlign '${side}' (use '${side === 'left' ? 'start' : 'end'}')`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return problems;
}

export function run(paths) {
  const files = (paths.length ? paths : ['src'])
    .map((p) => resolve(APP, p))
    .flatMap((p) => collect(p, []));
  const problems = files.flatMap((file) =>
    checkSource(relative(APP, file).split(sep).join('/'), readFileSync(file, 'utf8')),
  );
  return { files: files.length, problems };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { files, problems } = run(process.argv.slice(2));
  for (const p of problems) console.error(p);
  if (problems.length) {
    console.error(
      `\ncheck-rtl: ${problems.length} problem(s) in ${files} file(s). Use logical sides (start/end) or mark a deliberate one with // rtl-ignore: <reason> (docs/engineering/translations-mobile.md).`,
    );
    process.exit(1);
  }
  console.log(`check-rtl: ${files} file(s), no problems.`);
}
