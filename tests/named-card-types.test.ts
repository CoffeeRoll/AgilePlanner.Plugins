import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * No plugin asks which built-in type a card is. It asks what the type does, which every card
 * carries (`schedulable`, `canContainChildren`), because a project may define its own types on its
 * own levels and a check for `CardType.Epic` misses them. Core's Specs/CardHierarchy.md, "No types
 * in code", is the rule; core has the same test.
 */
const REPO = fileURLToPath(new URL("..", import.meta.url));
const NAMED = /\bCardType\.(Task|Bug|Story|Epic|Feature|ProgramEpic|Milestone|Subtask)\b/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [full] : [];
  });
}

const pluginSources = () =>
  readdirSync(REPO).flatMap((entry) => {
    const root = join(REPO, entry, "web", "src");
    return existsSync(root) ? sourceFiles(root) : [];
  });

describe("built-in card types", () => {
  it("are named by no plugin", () => {
    const sources = pluginSources();
    expect(sources.length).toBeGreaterThan(10);

    const named = sources.flatMap((file) =>
      readFileSync(file, "utf8")
        .split(/\r?\n/)
        .flatMap((line, i) => (NAMED.test(line) ? [`${relative(REPO, file)}:${i + 1}: ${line.trim()}`] : [])),
    );

    expect(named, "Ask what the type does (schedulable, canContainChildren) instead:").toEqual([]);
  });

  /** A pattern that matches nothing passes whatever it reads. */
  it("are found by the pattern", () => {
    expect(NAMED.test("c.type === CardType.Epic")).toBe(true);
    expect(NAMED.test("c.type === CardType.ProgramEpic")).toBe(true);
    expect(NAMED.test("import { CardType } from")).toBe(false);
  });
});
