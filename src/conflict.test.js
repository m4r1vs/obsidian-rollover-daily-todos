import { describe, expect, test } from "vitest";
import { redundantVersion } from "./conflict";

const SETTINGS = { todoHeading: "# TODOs", ignoredHeadings: "Morning Brief", doneStatusMarkers: "xX-" };
const PROPERTIES = "---\njournal-date: 2026-12-26\n---\n";
const EMPTY = `${PROPERTIES}# Thoughts\n# TODOs\n`;
const FILLED = `${PROPERTIES}# Thoughts\nA quiet day.\n# TODOs\n## Work\n- [ ] Release\n\t- [ ] Test\n## Home\n- [x] Water plants\n`;

/** Both ways round, since every device has to drop the same version. */
function dropped(a, b, settings = SETTINGS) {
  const one = { rev: "1-aaa", data: a };
  const two = { rev: "3-bbb", data: b };
  const result = redundantVersion(one, two, settings);
  expect(redundantVersion(two, one, settings)).toBe(result);
  return result === one ? "a" : result === two ? "b" : null;
}

describe("two versions of the same daily note", () => {
  test("an empty one gives way", () => {
    expect(dropped(EMPTY, FILLED)).toBe("a");
    expect(dropped(FILLED, EMPTY)).toBe("b");
  });
  test("one with todos the other has too gives way, even if finished there", () => {
    expect(dropped(`${EMPTY}- [ ] Release\n\t- [ ] Test\n- [ ] Water plants\n`, FILLED)).toBe("a");
  });
  test("two that are equally empty: the same one everywhere", () => {
    expect(dropped(EMPTY, `${EMPTY}\n`)).toBe("a");
  });
  test.each([
    ["a todo", `${EMPTY}- [ ] Call mum\n`],
    ["a subtodo", `${EMPTY}- [ ] Release\n\t- [ ] Announce\n`],
    ["a finished todo", `${EMPTY}- [x] Release\n`],
    ["a finished subtodo", `${EMPTY}- [ ] Release\n\t- [x] Test\n`],
    ["text", EMPTY.replace("# TODOs", "Slept well.\n# TODOs")],
    ["a property", EMPTY.replace("---\n#", "mood: good\n---\n#")],
    ["a todo under an ignored heading", `${EMPTY}# Morning Brief\n- [ ] Buy flour\n`],
  ])("is left to the user if only one has %s", (_, note) => {
    expect(dropped(note, FILLED)).toBe(null);
  });
  test("is left to the user if one was deleted", () => {
    const left = { rev: "1-a", data: EMPTY, deleted: true };
    expect(redundantVersion(left, { rev: "2-b", data: FILLED }, SETTINGS)).toBe(null);
  });
});
