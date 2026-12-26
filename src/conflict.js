import { addTodos, takeTodos } from "./carry-over";
import { isUntouched, parseNote } from "./note";

const properties = (content) => {
  const { lines, bodyStart } = parseNote(content);
  return lines.slice(0, bodyStart);
};

/** Whether nothing gets lost if `note` is dropped and `other` is kept. */
function isContained(note, other, settings) {
  // Todos under ignored headings count here as well: they must not get lost.
  const options = { ...settings, ignoredHeadings: "", removeEmptyTodos: false };
  const { groups, rest } = takeTodos(note, options);
  const kept = new Set(properties(other));
  return (
    isUntouched(rest) &&
    properties(note).every((line) => kept.has(line)) &&
    addTodos(other, groups, options) === other
  );
}

/**
 * Two devices created the same daily note. Returns the version to drop, if it
 * has nothing but headings and open todos that the other one has too.
 * Otherwise null. Every device has to come to the same result.
 */
export function redundantVersion(left, right, settings) {
  if (left.deleted || right.deleted) return null;
  const [first, second] = left.rev < right.rev ? [left, right] : [right, left];
  if (isContained(first.data, second.data, settings)) return first;
  if (isContained(second.data, first.data, settings)) return second;
  return null;
}
