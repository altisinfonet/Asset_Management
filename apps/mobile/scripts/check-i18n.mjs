// The phone's text check (0.8.0, part of `pnpm --filter @assettracker/mobile lint`, so CI enforces it):
//  1. every `t('key')` / `i18n.t('key')` the app calls exists in the English catalogue (src/i18n/messages), and a
//     key built at run time (`t(`problems.${code}`)`) starts with a prefix the catalogue has;
//  2. no text a person reads is written in the code: words in JSX (`<Text>Done</Text>`, `{'Done'}`), in a
//     visible prop (`label="Done"`, `accessibilityLabel`, `title`, `placeholder`, `...Label`, `...Text`), in an
//     object property of the same names (`{ title: 'Sent' }`, a notice built in src/lib) or in `Alert.alert`.
// Texts go to the catalogue and are read with `t`. A literal that is not for people (a test id, a brand name the
// stores require in English) is listed in scripts/i18n-allowlist.json or marked `// i18n-ignore` on its line or
// the line above. The guide: docs/engineering/translations-mobile.md.
//
//   node scripts/check-i18n.mjs [files or folders...]   (default: src; tests, src/test, src/integration and the
//                                                         catalogue itself are skipped)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MESSAGES = join(APP, 'src', 'i18n', 'messages');

/** Props and object properties whose string is shown to people (or read aloud by a screen reader). */
const VISIBLE =
  /^(accessibilityLabel|accessibilityHint|aria-label|title|subtitle|label|placeholder|hint|message|body|text|caption|description|heading|detail|notice|cta|[A-Za-z]+(Label|Title|Text|Hint|Message|Body|Caption|Heading|Detail|Notice))$/;
const LETTER = /\p{L}/u;
const PLURAL = /_(zero|one|two|few|many|other)$/;

// ---- the English catalogue: transpile src/i18n/messages/*.ts and evaluate them (plain object literals) ----
function loadCatalogue() {
  const cache = new Map();
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const source = readFileSync(file, 'utf8');
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const module = { exports: {} };
    cache.set(file, module);
    const localRequire = (spec) => {
      if (!spec.startsWith('.'))
        throw new Error(`${file}: the catalogue may only import its own files`);
      return load(resolve(dirname(file), `${spec}.ts`));
    };
    new Function('exports', 'require', 'module', outputText)(module.exports, localRequire, module);
    return module.exports;
  };
  return load(join(MESSAGES, 'en.ts')).en;
}

function leafKeys(node, prefix = '', out = new Set()) {
  if (typeof node === 'string') out.add(prefix);
  else if (node && typeof node === 'object')
    for (const [k, v] of Object.entries(node)) leafKeys(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
}

// ---- the files ----
const SKIP = [
  /\.test\.tsx?$/,
  /\.d\.ts$/,
  new RegExp(`src\\${sep}(test|integration)\\${sep}`),
  new RegExp(`src\\${sep}i18n\\${sep}messages\\${sep}`),
];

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

// ---- the check of one file ----
export function checkSource(fileName, source, keys, allowlist) {
  const problems = [];
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = source.split(/\r?\n/);
  const ignored = (node) => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
    return [lines[line], lines[line - 1]].some((l) => l && l.includes('i18n-ignore'));
  };
  const report = (node, message) => {
    if (ignored(node)) return;
    const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    problems.push(`${fileName}:${line + 1}:${character + 1} ${message}`);
  };
  const hasKey = (key) =>
    keys.has(key) || [...keys].some((k) => PLURAL.test(k) && k.replace(PLURAL, '') === key);
  const hasPrefix = (prefix) => [...keys].some((k) => k.startsWith(prefix));
  const visibleText = (text) => LETTER.test(text) && !allowlist.has(text.trim());

  /** The string literals an expression can evaluate to (through ?:, ||, ??, + and parentheses). */
  const literals = (expr, out = []) => {
    if (!expr) return out;
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) out.push(expr);
    else if (ts.isTemplateExpression(expr)) {
      const text = [expr.head.text, ...expr.templateSpans.map((s) => s.literal.text)].join(' ');
      if (LETTER.test(text)) out.push({ text, node: expr });
    } else if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr))
      literals(expr.expression, out);
    else if (ts.isConditionalExpression(expr)) {
      literals(expr.whenTrue, out);
      literals(expr.whenFalse, out);
    } else if (ts.isBinaryExpression(expr)) {
      const op = expr.operatorToken.kind;
      if (op === ts.SyntaxKind.PlusToken) {
        literals(expr.left, out);
        literals(expr.right, out);
      } else if (
        op === ts.SyntaxKind.BarBarToken ||
        op === ts.SyntaxKind.QuestionQuestionToken ||
        op === ts.SyntaxKind.AmpersandAmpersandToken
      )
        literals(expr.right, out);
    }
    return out;
  };
  const checkExpression = (expr, what) => {
    for (const lit of literals(expr)) {
      const text = lit.text;
      if (visibleText(text)) report(lit.node ?? lit, `${what}: "${text.trim()}" (use t())`);
    }
  };

  const visit = (node) => {
    // 1. keys
    if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : null;
      if (name === 't') {
        const arg = node.arguments[0];
        if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
          if (!hasKey(arg.text))
            report(arg, `unknown key "${arg.text}" (not in the English catalogue)`);
        } else if (ts.isTemplateExpression(arg) && arg.head.text) {
          if (!hasPrefix(arg.head.text))
            report(arg, `no key starts with "${arg.head.text}" (not in the English catalogue)`);
        }
      }
      // Alert.alert('Title', 'Body') / Alert.prompt
      if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === 'Alert'
      )
        for (const arg of node.arguments) checkExpression(arg, 'text in Alert');
    }
    // 2. literals
    if (ts.isJsxText(node)) {
      if (visibleText(node.text)) report(node, `text in JSX: "${node.text.trim()}" (use t())`);
    } else if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
      checkExpression(node.expression, 'text in JSX');
    } else if (ts.isJsxAttribute(node) && node.initializer) {
      const name = node.name.getText(sf);
      if (VISIBLE.test(name)) {
        const init = node.initializer;
        checkExpression(ts.isJsxExpression(init) ? init.expression : init, `text in ${name}=`);
      }
    } else if (ts.isPropertyAssignment(node)) {
      const name =
        ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) ? node.name.text : '';
      if (VISIBLE.test(name)) checkExpression(node.initializer, `text in { ${name}: }`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return problems;
}

export function loadAllowlist() {
  const raw = JSON.parse(readFileSync(join(APP, 'scripts', 'i18n-allowlist.json'), 'utf8'));
  return new Set(raw.literals ?? []);
}

export function run(paths) {
  const keys = leafKeys(loadCatalogue());
  const allowlist = loadAllowlist();
  const files = (paths.length ? paths : ['src'])
    .map((p) => resolve(APP, p))
    .flatMap((p) => collect(p, []));
  const problems = files.flatMap((file) =>
    checkSource(
      relative(APP, file).split(sep).join('/'),
      readFileSync(file, 'utf8'),
      keys,
      allowlist,
    ),
  );
  return { files: files.length, keys: keys.size, problems };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { files, keys, problems } = run(process.argv.slice(2));
  for (const p of problems) console.error(p);
  if (problems.length) {
    console.error(
      `\ncheck-i18n: ${problems.length} problem(s) in ${files} file(s). Move the text to src/i18n/messages and read it with t() (docs/engineering/translations-mobile.md).`,
    );
    process.exit(1);
  }
  console.log(`check-i18n: ${files} file(s), ${keys} English text(s), no problems.`);
}
