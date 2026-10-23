import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { catalogEntries, catalogOf, plugins, relative, REPO, stripComments } from "./plugins";

/**
 * Three rules core's guards hold its own source to, held here over the plugins'
 * (Specs/Internationalization.md 4): errors are read one way, dates follow the app's language,
 * and the text is en-US.
 */

const frontendSources = () => plugins().flatMap((p) => p.sources);

/** Each line of every file that matches, comments ignored, as `file:line  text`. */
function offending(files: string[], pattern: RegExp): string[] {
  return files.flatMap((file) =>
    stripComments(readFileSync(file, "utf8"))
      .split(/\r?\n/)
      .flatMap((line, i) => (pattern.test(line) ? [`${relative(file)}:${i + 1}  ${line.trim()}`] : [])),
  );
}

/**
 * An RTK Query rejection is `{ status, data }`, never an Error, and its `data` is ProblemDetails.
 * So `e instanceof Error ? e.message : ...` replaced the server's message with a generic one, and
 * reading `data` as a string showed nothing at all. `apiErrorMessage` from the SDK knows the shapes,
 * and the plugin's codes.
 */
const READS_AROUND = /\binstanceof Error\s*\?|\bas \{\s*data\?:/;

/**
 * A call that formats in a locale the caller did not choose. `formatDate` and `formatList` from the
 * SDK write in the app's language.
 */
const LOCALE_FORMATTING =
  /\.toLocale(?:Date|Time)?String\(|\bIntl\.(?:DateTimeFormat|NumberFormat|RelativeTimeFormat|ListFormat)\b/;

describe("errors are read one way", () => {
  it("reads no error by hand", () => {
    const files = frontendSources();
    expect(files.length).toBeGreaterThan(20);
    const offences = offending(files, READS_AROUND);
    expect(
      offences,
      "These read an error by hand. Use apiErrorMessage(e, fallback) from the SDK:\n" + offences.join("\n"),
    ).toEqual([]);
  });

  it("catches the hand-rolled forms and nothing else", () => {
    expect(READS_AROUND.test('setError(e instanceof Error ? e.message : t("x"))')).toBe(true);
    expect(READS_AROUND.test("const data = (e as { data?: unknown })?.data;")).toBe(true);
    expect(READS_AROUND.test("setError(apiErrorMessage(e, fallback))")).toBe(false);
    expect(READS_AROUND.test("if (value instanceof Error) throw value;")).toBe(false);
  });
});

describe("dates follow the app's language", () => {
  it("formats nothing itself", () => {
    const offences = offending(frontendSources(), LOCALE_FORMATTING);
    expect(
      offences,
      "These format in the browser's language instead of the app's. Use formatDate from the SDK:\n" +
        offences.join("\n"),
    ).toEqual([]);
  });

  it("catches the browser-locale forms and nothing else", () => {
    expect(LOCALE_FORMATTING.test("new Date(run.startedAt).toLocaleString()")).toBe(true);
    expect(LOCALE_FORMATTING.test("new Date(x).toLocaleDateString()")).toBe(true);
    expect(LOCALE_FORMATTING.test("total.toLocaleString()")).toBe(true);
    expect(LOCALE_FORMATTING.test('new Intl.DateTimeFormat("en-US")')).toBe(true);
    expect(LOCALE_FORMATTING.test('formatDate(run.startedAt, "dateTime")')).toBe(false);
    expect(LOCALE_FORMATTING.test("a.name.localeCompare(b.name)")).toBe(false);
  });
});

/** British form -> the en-US spelling. Core's list (src/uiLanguage.test.ts). */
const FORMS: Record<string, string> = {
  colour: "color",
  colours: "colors",
  coloured: "colored",
  behaviour: "behavior",
  behaviours: "behaviors",
  licence: "license",
  organisation: "organization",
  organisations: "organizations",
  catalogue: "catalog",
  catalogues: "catalogs",
  centre: "center",
  centred: "centered",
  favourite: "favorite",
  favourites: "favorites",
  customise: "customize",
  customised: "customized",
  initialise: "initialize",
  synchronise: "synchronize",
  authorise: "authorize",
  recognise: "recognize",
  prioritise: "prioritize",
  summarise: "summarize",
  analyse: "analyze",
  cancelled: "canceled",
  labelled: "labeled",
  dialogue: "dialog",
  acknowledgement: "acknowledgment",
  whilst: "while",
  grey: "gray",
};

const WORDS = new RegExp(`\\b(${Object.keys(FORMS).join("|")})\\b`, "gi");

/** The quoted strings on a line of code, comments and logging left out. */
function quoted(line: string): string {
  const trimmed = line.replace(/(^|[^:])\/\/.*$/, "$1").trim();
  if (trimmed.startsWith("*") || trimmed.startsWith("/*") || /\bconsole\.\w+\(|\bLog\w*\(/.test(line)) return "";
  return [...trimmed.matchAll(/"([^"]*)"|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? "").join(" ");
}

function backendSources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return ["bin", "obj", "web", "Migrations"].includes(entry) ? [] : backendSources(full);
    return entry.endsWith(".cs") ? [full] : [];
  });
}

describe("plugin text is en-US", () => {
  /** Every catalog, which is where a plugin's interface text lives once it moves behind t. */
  it("uses no British spellings in a catalog", () => {
    const offences = plugins().flatMap((p) =>
      p.catalogFile
        ? catalogEntries(catalogOf(p)).flatMap(([key, text]) =>
            [...text.matchAll(WORDS)].map((m) => `${p.dir} ${key}  "${m[0]}" -> "${FORMS[m[0].toLowerCase()]}"`),
          )
        : [],
    );
    expect(offences, `British spellings in a catalog:\n${offences.join("\n")}`).toEqual([]);
  });

  /**
   * The English a backend declares: settings labels, card fields, and the detail of each refusal,
   * which the host shows when a catalog lacks the entry.
   */
  it("uses no British spellings in what a backend declares", () => {
    const files = plugins().flatMap((p) => backendSources(join(REPO, p.dir)));
    expect(files.length).toBeGreaterThan(20);
    const offences = files.flatMap((file) =>
      readFileSync(file, "utf8")
        .split(/\r?\n/)
        .flatMap((line, i) =>
          [...quoted(line).matchAll(WORDS)].map(
            (m) => `${relative(file)}:${i + 1}  "${m[0]}" -> "${FORMS[m[0].toLowerCase()]}"`,
          ),
        ),
    );
    expect(offences, `British spellings in a backend's English:\n${offences.join("\n")}`).toEqual([]);
  });

  it("reads quoted strings, not comments or identifiers", () => {
    expect(quoted('new("defaultOrg", "Default organisation", Kind.Text),')).toBe("defaultOrg Default organisation");
    expect(quoted("// the organisation's own colour")).toBe("");
    expect(quoted("var cancelled = false;")).toBe("");
    expect(quoted('Url = "https://x/colour", // grey')).toBe("https://x/colour");
  });
});
