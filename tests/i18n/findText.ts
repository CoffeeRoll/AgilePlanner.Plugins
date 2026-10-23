import ts from "typescript";

/**
 * Text a user reads, found in a source file: core's detector, from
 * `AgilePlanner.WebReact/src/i18n/untranslated.test.ts` in the AgilePlanner repository.
 *
 * A copy rather than an import, because this repository builds against what core publishes and
 * core does not publish its tests. Keep the two the same: a difference is a plugin held to a
 * looser rule than core, or a stricter one. The one change is that the catalog's keys come in as
 * an argument, since each plugin has its own catalog.
 *
 * It reads source with the TypeScript parser. This repository builds with TypeScript 7, which has
 * no parser API, so the guard has TypeScript 6 to itself (`tests/package.json`).
 *
 * Text a user reads, as far as a parser can tell:
 *
 * - JSX text: `<Button>Save</Button>`.
 * - A string in an attribute or property that holds display text: `label="Name"`, `title: "Done"`.
 * - A string rendered directly: `{saving ? "Saving..." : "Save"}`.
 * - A sentence anywhere: `setError("Could not save.")`, which is how messages reach the screen.
 *
 * It cannot see everything; a word in an array of options, for one. The en-XA pseudo-locale is the
 * check for what it misses. A literal that has to stay is marked `i18n-exempt:` with a reason, on
 * its own line or the line above.
 */

/** Attribute and property names whose string value is shown to a user. */
const DISPLAY =
  /^(?:label|title|placeholder|alt|primary|secondary|tooltip|description|subheader|header|heading|subtitle|text|message|caption|note|hint|notice|warning|aria-label|aria-description)$|(?:Label|Text|Title|Message|Description|Placeholder|Note|Hint|Notice)$/;

/**
 * Functions whose return value is display text: projectTypeLabel(), daysLeftLabel(),
 * takenKeyNotice(). Narrower than DISPLAY, because "Text" in a function name as often means a
 * color: readableText() returns "#fff".
 */
const DISPLAY_FUNCTION = /(?:Label|Title|Message|Caption|Description|Notice)$/;

/** Properties whose strings are never prose, though they can look like it: "Roboto, Arial". */
const NEVER_DISPLAY = /^(?:fontFamily|className|href|src|d|viewBox|path|url|method|key|id|type|variant|role)$/;

const hasWords = (s: string) => /[A-Za-z]{2,}/.test(s.replace(/&\w+;/g, ""));

/** Two or more words, the first capitalized: "Could not save." Not "Saving..." or "Content-Type". */
const isSentence = (s: string) => /^[A-Z][a-z]*\b.*\s+\S*[A-Za-z]{2,}/.test(s.trim());

export const EXEMPT = /i18n-exempt:/;

export interface Finding {
  line: number;
  text: string;
}

/** The text in a string or template, with each `${...}` reduced to a space. */
function literalText(node: ts.Node): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(" ");
  return null;
}

/** The name of the attribute or property a value is written to, if it is one. */
function targetName(node: ts.Node): string | null {
  const parent = node.parent;
  if (ts.isPropertyAssignment(parent) && parent.initializer === node) return parent.name.getText();
  if (ts.isJsxAttribute(parent)) return parent.name.getText();
  if (ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent)) return parent.parent.name.getText();
  return null;
}

/** The name a function goes by: its own, or that of the variable or property holding it. */
function functionName(node: ts.Node): string | null {
  let fn: ts.Node | undefined = node;
  while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
  if (!fn) return null;
  if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) && fn.name) return fn.name.getText();
  const owner = fn.parent;
  return ts.isVariableDeclaration(owner) || ts.isPropertyAssignment(owner) ? owner.name.getText() : null;
}

/**
 * Whether a string ends up on screen as it is: as a JSX child, or as the value of a display
 * attribute or property. It is followed through what passes a value along unchanged:
 * parentheses, the branches of a condition, `name || "Untitled"`, `"a" + b`. Not through a call,
 * so `{t("settings.title")}` is a key and not text.
 */
function shownAsIs(node: ts.Node): boolean {
  let child: ts.Node = node;
  let current = node.parent;
  for (;;) {
    if (ts.isParenthesizedExpression(current)) {
      // Keep climbing.
    } else if (ts.isConditionalExpression(current)) {
      if (current.condition === child) return false;
    } else if (ts.isBinaryExpression(current)) {
      const op = current.operatorToken.kind;
      const passes =
        op === ts.SyntaxKind.AmpersandAmpersandToken ||
        op === ts.SyntaxKind.BarBarToken ||
        op === ts.SyntaxKind.QuestionQuestionToken ||
        op === ts.SyntaxKind.PlusToken;
      if (!passes || (op !== ts.SyntaxKind.PlusToken && current.left === child)) return false;
    } else if (ts.isJsxExpression(current)) {
      const owner = current.parent;
      if (ts.isJsxElement(owner) || ts.isJsxFragment(owner)) return true;
      return ts.isJsxAttribute(owner) && DISPLAY.test(owner.name.getText());
    } else if (ts.isJsxAttribute(current)) {
      return DISPLAY.test(current.name.getText());
    } else if (ts.isTemplateSpan(current) || ts.isTemplateExpression(current)) {
      // Interpolated into a template, which carries it on: `${type}${ro ? " - read-only" : ""}`.
    } else if (
      (ts.isPropertyAssignment(current) || ts.isVariableDeclaration(current)) &&
      current.initializer === child
    ) {
      // `title: "Done"`, and `const label = ...`. A property called `name` too, as in a board's
      // `{ name: "Unassigned" }` lane. Not a JSX attribute called name, which names a form field.
      const name = current.name.getText();
      return DISPLAY.test(name) || (ts.isPropertyAssignment(current) && name === "name");
    } else if ((ts.isBindingElement(current) || ts.isParameter(current)) && current.initializer === child) {
      // A default, as in `{ confirmLabel = "Delete" }`: shown whenever the caller passes nothing.
      return DISPLAY.test(current.name.getText());
    } else if (ts.isReturnStatement(current) || (ts.isArrowFunction(current) && current.body === child)) {
      // Returned by a function whose name says it makes display text: `return "Scrum"` in
      // projectTypeLabel(). One word, so the sentence rule would never see it.
      return DISPLAY_FUNCTION.test(functionName(current) ?? "");
    } else {
      return false;
    }
    child = current;
    current = current.parent;
  }
}

/**
 * Every piece of literal text a user would read in a source file. A string that is one of the
 * catalog's `keys` is a key held as data, translated where it is rendered, so it is not text.
 */
export function findText(source: string, fileName: string, keys: ReadonlySet<string> = new Set()): Finding[] {
  // TS for .ts files, not TSX for everything: in TSX, `<T>(items: T[]) =>` reads as a JSX tag and
  // the rest of the file as text.
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const lines = source.split(/\r?\n/);
  const exempt = (line: number) => EXEMPT.test(lines[line] ?? "") || EXEMPT.test(lines[line - 1] ?? "");
  const found: Finding[] = [];

  const report = (node: ts.Node, text: string) => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
    if (!exempt(line)) found.push({ line: line + 1, text: text.replace(/\s+/g, " ").trim() });
  };

  const visit = (node: ts.Node) => {
    // Logging is for whoever reads the console, not for the user.
    if (ts.isCallExpression(node) && /^console\./.test(node.expression.getText(sf))) return;

    if (ts.isJsxText(node)) {
      if (hasWords(node.text)) report(node, node.text);
      return;
    }

    const text = literalText(node);
    if (text !== null && hasWords(text)) {
      if (keys.has(text)) return;
      const name = targetName(node);
      if (name && NEVER_DISPLAY.test(name)) return;
      if (shownAsIs(node) || isSentence(text)) report(node, text);
      return;
    }

    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}
