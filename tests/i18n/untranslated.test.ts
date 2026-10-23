import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EXEMPT, findText } from "./findText";
import { catalogKeys, catalogOf, plugins, relative } from "./plugins";

/**
 * Text a plugin shows goes through `t`, as core's does (Specs/Internationalization.md 4).
 *
 * Every frontend source file is held to that, with the plugin's own catalog deciding what is a key
 * held as data rather than text.
 */
describe("plugin text is in the plugin's catalog", () => {
  const withFrontends = plugins().filter((p) => p.sources.length > 0);

  it("reads every plugin frontend", () => {
    // A scan of nothing finds nothing, so prove it is looking.
    expect(withFrontends.map((p) => p.dir).sort()).toEqual(["gitea", "jenkins", "planningpoker", "wikijs"]);
  });

  for (const plugin of withFrontends) {
    it(`leaves no literal text in ${plugin.dir}`, () => {
      const keys = plugin.catalogFile ? catalogKeys(catalogOf(plugin)) : new Set<string>();
      const offences = plugin.sources.flatMap((file) =>
        findText(readFileSync(file, "utf8"), file, keys).map((f) => `${relative(file)}:${f.line}  "${f.text}"`),
      );

      expect(
        offences,
        `Text a user reads, written in the source instead of ${plugin.dir}/locales/en-US.json. Move ` +
          "it there and call t(), or mark it i18n-exempt: with the reason it stays:\n" +
          offences.join("\n"),
      ).toEqual([]);
    });
  }

  it("gives every exemption its reason", () => {
    const bare = withFrontends.flatMap((p) =>
      p.sources.flatMap((file) =>
        readFileSync(file, "utf8")
          .split(/\r?\n/)
          .flatMap((line, i) =>
            EXEMPT.test(line) && !/i18n-exempt:\s*\S+\s+\S+/.test(line) ? [`${relative(file)}:${i + 1}`] : [],
          ),
      ),
    );
    expect(bare, `i18n-exempt needs a reason after the colon:\n${bare.join("\n")}`).toEqual([]);
  });
});

/**
 * What the guard sees and ignores is the whole design, so it is pinned: these are core's own cases,
 * which is how a difference between the two copies would show.
 */
describe("findText", () => {
  const texts = (source: string) => findText(source, "x.tsx").map((f) => f.text);

  it("sees JSX text, display attributes and display properties", () => {
    expect(texts("<Button>Save changes</Button>")).toEqual(["Save changes"]);
    expect(texts('<TextField label="First name" />')).toEqual(["First name"]);
    expect(texts('<Dialog confirmLabel="Delete" />')).toEqual(["Delete"]);
    expect(texts('const s = { label: "Done" };')).toEqual(["Done"]);
  });

  /** One word in a branch is not a sentence, so only following the branch finds it. */
  it("sees a display attribute or property through a condition", () => {
    expect(texts('<Tooltip title={displayName || "Account"} />')).toEqual(["Account"]);
    expect(texts('<NavRow label={collapsed ? "Expand" : "Collapse"} />')).toEqual(["Expand", "Collapse"]);
    expect(texts('const row = { label: open ? "Hide" : "Show" };')).toEqual(["Hide", "Show"]);
    expect(texts('<div className={wide ? "wide panel" : "panel"} />')).toEqual([]);
  });

  it("lets a real catalog key through as data, and nothing that only looks like one", () => {
    const keys = new Set(["settings.profile.title"]);
    expect(findText('const info = { title: "settings.profile.title" };', "x.tsx", keys)).toEqual([]);
    expect(findText('const info = { title: "settings.profile.nothing" };', "x.tsx", keys).map((f) => f.text)).toEqual([
      "settings.profile.nothing",
    ]);
  });

  it("sees text inside a template, and in a variable named for display", () => {
    expect(texts('<ListItemText secondary={`${type}${ro ? " - read-only" : ""}`} />')).toEqual(["- read-only"]);
    expect(texts("const label = fav ? `Unfavorite ${name}` : `Favorite ${name}`;")).toEqual(["Unfavorite", "Favorite"]);
    expect(texts('const url = `${base}/projects/${id}`;')).toEqual([]);
  });

  it("sees a name property, and not a form field's name", () => {
    expect(texts('const lane = { key: "general", name: "General" };')).toEqual(["General"]);
    expect(texts('<input name="email" />')).toEqual([]);
  });

  it("sees a note, even one that starts with a value", () => {
    expect(texts("const r = { note: `${type.name}s live on the timeline.` };")).toEqual(["s live on the timeline."]);
  });

  it("sees what a label function returns", () => {
    const labels = 'function projectTypeLabel(t) { switch (t) { case 1: return "Scrum"; default: return "Kanban"; } }';
    expect(findText(labels, "x.ts").map((f) => f.text)).toEqual(["Scrum", "Kanban"]);
    expect(findText('const statusLabel = (s) => "Open";', "x.ts").map((f) => f.text)).toEqual(["Open"]);
    // Not a label function, and not a label function's callback either.
    expect(findText('function slug(s) { return "item"; }', "x.ts")).toEqual([]);
    expect(findText('function readableText(hex) { return "#fff"; }', "x.ts")).toEqual([]);
    expect(findText('function rowLabel(r) { return r.items.map((i) => { return "x-y"; }); }', "x.ts")).toEqual([]);
  });

  it("sees the default of a display prop", () => {
    expect(texts('function Dialog({ confirmLabel = "Delete" }: Props) {}')).toEqual(["Delete"]);
    expect(texts('function Row(title = "Untitled") {}')).toEqual(["Untitled"]);
    expect(texts('function Grid({ density = "compact" }: Props) {}')).toEqual([]);
  });

  it("sees strings rendered directly, through a condition", () => {
    expect(texts('<b>{saving ? "Saving..." : "Save"}</b>')).toEqual(["Saving...", "Save"]);
    expect(texts('<b>{name ?? "Unassigned"}</b>')).toEqual(["Unassigned"]);
    expect(texts("<b>{`Created ${when}`}</b>")).toEqual(["Created"]);
  });

  it("sees a sentence anywhere", () => {
    expect(texts('setError("Could not save.");')).toEqual(["Could not save."]);
    expect(texts('reject(new Error("Could not read file"));')).toEqual(["Could not read file"]);
  });

  it("ignores keys, code-shaped strings, logs and fonts", () => {
    expect(texts('<b>{t("settings.profile.title")}</b>')).toEqual([]);
    expect(texts('<Button variant="outlined" color="inherit">{t("a.b")}</Button>')).toEqual([]);
    expect(texts("const t = useState<string | null>(null) && useRef<Foo>(x);")).toEqual([]);
    expect(texts('canvas.toDataURL("image/jpeg", 0.85); headers.set("Content-Type", "x");')).toEqual([]);
    expect(texts('console.warn("Could not load the plugin");')).toEqual([]);
    expect(texts('const theme = { fontFamily: "Roboto, Helvetica, Arial, sans-serif" };')).toEqual([]);
    expect(texts("<b>{me?.username} - {me?.email}</b>")).toEqual([]);
    expect(texts('<b>{ready && "x"}</b>')).toEqual([]);
  });

  it("honors an exemption on the line or the line above", () => {
    expect(texts('const brand = "Agile Planner"; // i18n-exempt: the product name')).toEqual([]);
    expect(texts('// i18n-exempt: the product name\nconst brand = "Agile Planner";')).toEqual([]);
  });

  it("reads a .ts file as TypeScript, so a generic is not a tag", () => {
    expect(findText("const fill = <T>(target: T[], items: T[]) => { target.push(...items); };", "x.ts")).toEqual([]);
  });

  it("reports the line", () => {
    expect(findText('const a = 1;\nsetError("Could not save.");', "x.ts")).toEqual([{ line: 2, text: "Could not save." }]);
  });
});
