import { randomBytes } from "node:crypto";

// An action keeps the same id from one analysis of a site to the next, whatever its new wording or
// rank. Anything the owner records about an action (done, not applicable) is tied to that id.

type Identified = { id?: string };

/** The id of a stored action. Plans written before ids existed use their position. */
export const actionId = (action: Identified, index: number) => action.id ?? `legacy-${index + 1}`;

const newId = () => randomBytes(6).toString("hex");

/**
 * Turns the model's `previousId` into a final id: the earlier action's id when it names one that
 * exists and isn't taken yet, a new one otherwise. The first action wins when two claim the same id.
 */
export function withActionIds<T extends { previousId: string | null }>(
  actions: T[],
  previousIds: string[],
): (Omit<T, "previousId"> & { id: string })[] {
  const free = new Set(previousIds);
  return actions.map(({ previousId, ...action }) => {
    const kept = previousId !== null && free.delete(previousId);
    return { ...action, id: kept ? previousId : newId() };
  });
}
