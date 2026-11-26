import { describe, expect, it } from "vitest";
import type { CardDto } from "@agileplanner/plugin-sdk";
import { containersOf, inNoContainer, isEstimable, isUnder } from "./backlogFilter";

/** A card with only what the filter reads; the rest of the DTO does not matter here. */
const card = (id: number, over: Partial<CardDto> = {}): CardDto =>
  ({ id, schedulable: true, canContainChildren: false, parentId: null, epicId: null, ...over }) as CardDto;

const container = (id: number, parentId: number | null = null) =>
  card(id, { schedulable: false, canContainChildren: true, parentId });

const byId = (cards: CardDto[]) => new Map(cards.map((c) => [c.id, c]));

describe("the poker backlog", () => {
  it("points work, and neither containers nor markers", () => {
    const marker = card(3, { schedulable: false });

    expect([card(1), container(2), marker].filter(isEstimable).map((c) => c.id)).toEqual([1]);
  });

  it("offers every card that can hold others as a filter, on any level", () => {
    const cards = [card(1), container(2), container(3, 2)];

    expect(containersOf(cards).map((c) => c.id)).toEqual([2, 3]);
  });

  it("finds work in a container at any depth", () => {
    const epic = container(1);
    const feature = container(2, 1);
    const story = card(3, { parentId: 2 });
    const cards = byId([epic, feature, story]);

    expect(isUnder(story, 2, cards)).toBe(true);
    expect(isUnder(story, 1, cards)).toBe(true);
    expect(isUnder(feature, 2, cards)).toBe(false);
  });

  it("reads the parent from epicId on a core that keeps it there", () => {
    const epic = container(1);
    const story = card(2, { epicId: 1 });

    expect(isUnder(story, 1, byId([epic, story]))).toBe(true);
    expect(inNoContainer(story, byId([epic, story]))).toBe(false);
  });

  it("counts work whose only parent is in a program above as in no container", () => {
    const story = card(2, { parentId: 99 });
    const loose = card(3);
    const cards = byId([story, loose]);

    expect(inNoContainer(story, cards)).toBe(true);
    expect(inNoContainer(loose, cards)).toBe(true);
  });

  it("stops on a loop rather than walking forever", () => {
    const a = container(1, 2);
    const b = container(2, 1);
    const story = card(3, { parentId: 1 });

    expect(isUnder(story, 4, byId([a, b, story]))).toBe(false);
  });
});
