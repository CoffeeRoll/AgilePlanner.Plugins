import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { catalogEntries, catalogKeys, catalogOf, plugins, relative, sourceKey, stripComments } from "./plugins";

/**
 * Each plugin's en-US catalog matches its source (Specs/Internationalization.md 4).
 *
 * Core checks the "used but missing" half through typed keys, so its build fails first. A plugin's
 * `t` takes any string, which is why this test holds both halves: a key the catalog lacks shows on
 * screen as the key itself, and a key nothing uses is a string a translator is paid for.
 */

/**
 * Keys the host reads rather than the plugin: the labels it draws for the plugin's settings and
 * card fields, and the sentences for the plugin's server codes. The server's tests check those
 * against what the backend declares (tests/PluginTextTests.cs).
 */
const HOST_READ = /^(?:settings|fields|errors)\./;

/** A key written out in a call: `t("page.title")`, `host.t("nav.label")`, `i18nKey="page.voted"`. */
const KEY_USE = /\bt\(\s*(["'`])((?:(?!\1).)*)\1|\bi18nKey=\{?\s*(["'`])((?:(?!\3).)*)\3/g;

/** Every key a plugin's source names, with where. */
function keysUsed(sources: string[]) {
  return sources.flatMap((file) =>
    stripComments(readFileSync(file, "utf8"))
      .split(/\r?\n/)
      .flatMap((line, i) =>
        [...line.matchAll(KEY_USE)].map((m) => ({ key: m[2] ?? m[4], where: `${relative(file)}:${i + 1}` })),
      ),
  );
}

describe("plugin catalogs", () => {
  const all = plugins();

  it("finds every plugin", () => {
    // A move that stopped matching here would make every check below pass by checking nothing.
    expect(all.map((p) => p.dir).sort()).toEqual(["gitea", "jenkins", "planningpoker", "triage", "wikijs"]);
  });

  for (const plugin of all) {
    describe(plugin.dir, () => {
      it("ships an en-US catalog at its root", () => {
        expect(plugin.catalogFile, `${plugin.dir} needs locales/en-US.json`).not.toBeNull();
        expect(catalogEntries(catalogOf(plugin)).length).toBeGreaterThan(0);
      });

      it("has every key its source uses", () => {
        const keys = catalogKeys(catalogOf(plugin));
        const used = keysUsed(plugin.sources);
        // A key built at run time cannot be checked, so the keys are written out, in a map if need be.
        const built = used.filter((u) => u.key.includes("${")).map((u) => `${u.where}  ${u.key}`);
        const missing = used.filter((u) => !u.key.includes("${") && !keys.has(u.key)).map((u) => `${u.where}  ${u.key}`);

        expect(built, `Keys built at run time; write each one out:\n${built.join("\n")}`).toEqual([]);
        expect(missing, `Keys ${plugin.dir}/locales/en-US.json does not have:\n${missing.join("\n")}`).toEqual([]);
      });

      it("has no key its source never uses", () => {
        const source = plugin.sources.map((f) => readFileSync(f, "utf8")).join("\n");
        // A key is used when it appears quoted: in a t() call, or held as data in a map.
        const unused = catalogEntries(catalogOf(plugin))
          .map(([key]) => key)
          .filter((key) => !HOST_READ.test(key))
          .filter((key) => {
            const k = sourceKey(key);
            return ![`"${k}"`, `'${k}'`, `\`${k}\``].some((q) => source.includes(q));
          });

        expect(unused, `Keys in ${plugin.dir}/locales/en-US.json that nothing uses:\n${unused.join("\n")}`).toEqual([]);
      });

      /**
       * With only one English form, i18next finds nothing for the count the other covers and shows
       * the raw key.
       */
      it("gives every plural both English forms", () => {
        const keys = new Set(catalogEntries(catalogOf(plugin)).map(([key]) => key));
        const plurals = [...keys].filter((k) => /_(?:zero|one|two|few|many|other)$/.test(k)).map(sourceKey);
        const incomplete = [...new Set(plurals)].filter((k) => !keys.has(`${k}_one`) || !keys.has(`${k}_other`));
        expect(incomplete, `Plurals missing their _one or _other form:\n${incomplete.join("\n")}`).toEqual([]);
      });

      /**
       * <Trans> parses tags as HTML does, and a void element such as <link> holds nothing: the words
       * meant to go inside land after it. A tag that wraps words needs another name.
       */
      it("wraps no words in a tag that HTML keeps empty", () => {
        const voidTag = /<(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)>/;
        const wrapping = catalogEntries(catalogOf(plugin))
          .filter(([, text]) => voidTag.test(text))
          .map(([key]) => key);
        expect(wrapping, `These wrap words in a void element's tag; rename the tag:\n${wrapping.join("\n")}`).toEqual([]);
      });
    });
  }

  it("reads the keys a source names, and nothing else", () => {
    const line = 'x = t("page.title"); y = host.t(\'nav.label\', { n }); <Trans i18nKey="page.voted" /> split("a.b")';
    expect([...line.matchAll(KEY_USE)].map((m) => m[2] ?? m[4])).toEqual(["page.title", "nav.label", "page.voted"]);
    expect([...'t(`status.${s}`)'.matchAll(KEY_USE)].map((m) => m[2])).toEqual(["status.${s}"]);
  });
});
