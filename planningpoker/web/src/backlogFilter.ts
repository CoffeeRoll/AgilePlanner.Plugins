import type { CardDto } from "@agileplanner/plugin-sdk";

/*
 * Which cards the poker backlog offers, and how its container filter reads them. Each asks what a
 * card's type does, which every card carries, never which type it is: a project may add its own
 * containers on its own levels.
 */

/** Work gets pointed. Containers hold work, and markers are dates on a timeline. */
export const isEstimable = (card: CardDto): boolean => card.schedulable;

/** The cards that can hold others, for the filter. */
export const containersOf = (cards: CardDto[]): CardDto[] => cards.filter((c) => c.canContainChildren);

/**
 * A card's parent. Cores on contract 3.6 and below hold an epic's work in `epicId` and keep
 * `parentId` for subtasks; later ones hold every parent in `parentId`.
 */
export const parentOf = (card: CardDto): number | null => card.parentId ?? card.epicId ?? null;

/**
 * Whether `card` sits in `containerId` at any depth, so filtering by an epic includes the stories
 * in its features. Only the project's own cards are walked; a parent outside the project ends it.
 */
export function isUnder(card: CardDto, containerId: number, byId: ReadonlyMap<number, CardDto>): boolean {
  const seen = new Set<number>();
  let parent = parentOf(card);
  while (parent != null && !seen.has(parent)) {
    if (parent === containerId) return true;
    seen.add(parent);
    const next = byId.get(parent);
    parent = next ? parentOf(next) : null;
  }
  return false;
}

/** Whether `card` is in none of the project's containers. A parent in a program above is not one. */
export const inNoContainer = (card: CardDto, byId: ReadonlyMap<number, CardDto>): boolean => {
  const parent = parentOf(card);
  return parent == null || !byId.has(parent);
};
