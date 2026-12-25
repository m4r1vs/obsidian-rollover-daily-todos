import { describe, expect, test } from "vitest";
import { addTodos, takeTodos } from "./carry-over";
import { isUntouched } from "./note";

const settings = {
  todoHeading: "# TODOs",
  ignoredHeadings: "Morning Brief, Evening Wrap-Up",
};
const template = "---\njournal: Journal\n---\n# Thoughts\n# TODOs";

function rollOver(previous, today, options = settings) {
  const { groups, count, rest } = takeTodos(previous, options);
  return { today: addTodos(today, groups, options), previous: rest, count, groups };
}
const note = (...lines) => lines.join("\n");

describe("headings", () => {
  test("todos keep their headings, and emptied headings go away", () => {
    const result = rollOver(
      note(
        "# Thoughts", "A quiet day.", "# TODOs", "- [ ] loose", "",
        "## Work", "- [ ] report", "- [x] mail", "",
        "## Home", "- [ ] plants", "\t- [ ] balcony", "",
        "## Morning Brief", "- Rain"
      ),
      template
    );
    expect(result.today).toBe(
      note(
        template, "- [ ] loose", "",
        "## Work", "- [ ] report", "",
        "## Home", "- [ ] plants", "\t- [ ] balcony"
      )
    );
    expect(result.previous).toBe(
      note("# Thoughts", "A quiet day.", "# TODOs", "", "## Work", "- [x] mail", "", "## Morning Brief", "- Rain")
    );
    expect(result.count).toBe(4);
  });

  test("todos go into headings that are already there, before ignored ones", () => {
    const { today } = rollOver(
      note("# TODOs", "## A", "- [ ] a", "## B", "- [ ] b", "## C", "- [ ] c"),
      note("# TODOs", "", "## B", "- [ ] new", "", "## Morning Brief", "- Rain")
    );
    expect(today).toBe(
      note(
        "# TODOs", "## A", "- [ ] a", "", "## B", "- [ ] new", "- [ ] b", "",
        "## C", "- [ ] c", "", "## Morning Brief", "- Rain"
      )
    );
  });

  test("the todo heading is added above the sections if it is missing", () => {
    const { today } = rollOver(
      note("## Work", "- [ ] report"),
      note("## Work", "", "## Morning Brief", "- Rain")
    );
    expect(today).toBe(note("# TODOs", "", "## Work", "- [ ] report", "", "## Morning Brief", "- Rain"));
  });

  test("todos from elsewhere are collected below the todo heading", () => {
    const { today } = rollOver(note("# Thoughts", "Hm.", "- [ ] call", "# TODOs"), template);
    expect(today).toBe(note(template, "- [ ] call"));
  });

  test("deeper headings are kept", () => {
    const { today, previous } = rollOver(
      note("# TODOs", "## Work", "### Client", "- [ ] a", "### Other", "- [ ] b"),
      "# TODOs"
    );
    expect(today).toBe(note("# TODOs", "## Work", "### Client", "- [ ] a", "", "### Other", "- [ ] b"));
    expect(previous).toBe("# TODOs");
  });

  test("without a todo heading, every todo goes below the heading it had", () => {
    const { today, previous } = rollOver(
      note("- [ ] top", "# One", "- [ ] a", "## Two", "- [ ] b", "text"),
      note("# One", "words"),
      {}
    );
    expect(today).toBe(note("- [ ] top", "", "# One", "words", "- [ ] a", "", "## Two", "- [ ] b"));
    expect(previous).toBe(note("# One", "## Two", "text"));
  });

  test("a heading that was empty before is left alone", () => {
    const { previous } = rollOver(note("# TODOs", "## A", "## B", "- [ ] b"), "");
    expect(previous).toBe(note("# TODOs", "## A"));
  });

  test("ignored headings are not searched, nor is code or frontmatter", () => {
    const content = note(
      "---", "list:", "- [ ] no", "---", "# TODOs", "```", "- [ ] no", "# no", "```",
      "## Morning Brief", "### Mail", "- [ ] no"
    );
    const result = rollOver(content, template);
    expect(result).toMatchObject({ today: template, previous: content, count: 0 });
  });
});

describe("nesting", () => {
  test("finished subtodos stay behind with their todo", () => {
    const { today, previous } = rollOver(
      note("# TODOs", "- [ ] release", "\t- [x] build", "\t\t- note", "\t- [ ] test", "\t\t- [ ] phone", "\ta detail"),
      "# TODOs"
    );
    expect(today).toBe(note("# TODOs", "- [ ] release", "\t- [ ] test", "\t\t- [ ] phone", "\ta detail"));
    expect(previous).toBe(note("# TODOs", "- [>] release", "\t- [x] build", "\t\t- note"));
    expect(rollOver(previous, today).count).toBe(0);
  });

  test("open subtodos of a finished todo move up", () => {
    const { today, previous } = rollOver(
      note("# TODOs", "- [x] trip", "    - [ ] photos", "        - [ ] print"),
      "# TODOs"
    );
    expect(today).toBe(note("# TODOs", "- [ ] photos", "    - [ ] print"));
    expect(previous).toBe(note("# TODOs", "- [x] trip"));
  });

  test("plain list items come along as context and stay", () => {
    const { today, previous } = rollOver(
      note("# TODOs", "- Shopping", "  - [ ] milk", "  - [x] bread", "- Other"),
      "# TODOs"
    );
    expect(today).toBe(note("# TODOs", "- Shopping", "  - [ ] milk"));
    expect(previous).toBe(note("# TODOs", "- Shopping", "  - [x] bread", "- Other"));
  });

  test("blank lines and code inside of a todo belong to it", () => {
    const todo = ["- [ ] script", "", "\t```", "\t- [ ] x", "\t```", "\t- [ ] run"];
    const { today, previous } = rollOver(note("# TODOs", ...todo, "", "text"), "# TODOs");
    expect(today).toBe(note("# TODOs", ...todo));
    expect(previous).toBe(note("# TODOs", "", "text"));
  });
});

describe("repeating", () => {
  const previous = note("# TODOs", "## Work", "- [ ] a", "\t- [ ] a1", "\t- [ ] a2", "- [ ] b");

  test("a second run adds nothing", () => {
    const once = rollOver(previous, template).today;
    expect(rollOver(previous, once).today).toBe(once);
  });

  test("todos that were finished or sorted in the meantime are recognised", () => {
    const today = note("# TODOs", "## Work", "- [x] b", "## Home", "- [ ] a", "\t- [x] a1");
    expect(rollOver(previous, today).today).toBe(
      note("# TODOs", "## Work", "- [x] b", "## Home", "- [ ] a", "\t- [x] a1", "\t- [ ] a2")
    );
  });

  test("the same text twice is two todos", () => {
    const twice = note("# TODOs", "## A", "- [ ] review", "- [ ] review", "## B", "- [ ] review");
    const { today, count } = rollOver(twice, "# TODOs");
    expect(count).toBe(3);
    expect(today.match(/review/g)).toHaveLength(3);
  });
});

describe("todo syntax", () => {
  const taken = (line, options = {}) => takeTodos(line, options).count;

  test.each(["- [ ] a", "* [ ] a", "+ [/] a", "1. [ ] a", "- [🟣] a", "- [👨‍👩‍👧‍👦] a", "- [ ]"])("%s is open", (line) =>
    expect(taken(line)).toBe(1)
  );
  test.each([
    "- [x] a", "- [X] a", "- [-] a", "- [>] a", "- [] a", "- [ab] a", "- [ ](link)", "-[ ] a", "[ ] a", "- a", "- [\u200B] a",
  ])("%s is not", (line) => expect(taken(line)).toBe(0));

  test("done markers can be chosen", () => {
    expect(taken("- [✅] a", { doneStatusMarkers: "✅x" })).toBe(0);
    expect(taken("- [-] a", { doneStatusMarkers: "✅x" })).toBe(1);
  });

  test("empty todos can be dropped", () => {
    const result = rollOver(note("- [ ] ", "- [ ] a", "\t- [ ]"), "", { removeEmptyTodos: true });
    expect(result).toMatchObject({ today: "- [ ] a\n", previous: "" });
  });

  test("Windows line ends are kept", () => {
    const { today, previous } = rollOver("# TODOs\r\n- [ ] a\r\n- [x] b", "# TODOs\r\n");
    expect(today).toBe("# TODOs\r\n- [ ] a\r\n");
    expect(previous).toBe("# TODOs\r\n- [x] b");
  });
});

test("a note with nothing but headings is untouched", () => {
  expect(isUntouched(template)).toBe(true);
  expect(isUntouched(`${template}\n\n- [x] a`)).toBe(false);
});

test("no todo is lost or doubled in random notes", () => {
  let seed = 1;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const randomNote = (prefix) => {
    const lines = random(2) ? ["# TODOs"] : [];
    let depth = 0;
    for (let i = 0; i < 25; i++) {
      const kind = random(12);
      if (kind === 0) lines.push(`${"#".repeat(1 + random(4))} H${random(4)}`);
      else if (kind === 1) lines.push("");
      else if (kind === 2) lines.push(`text ${prefix}${i}`);
      else {
        depth = random(Math.min(depth + 2, 5));
        const box = ["[ ] ", "[ ] ", "[x] ", ""][random(4)];
        lines.push(`${"\t".repeat(depth)}- ${box}${prefix}${i}`);
      }
    }
    return lines.join("\n");
  };
  const words = (text, pattern) => Array.from(text.matchAll(pattern), (m) => m[1]).sort();
  const open = /- \[ \] (\w+)/g;
  const done = /- \[x\] (\w+)/g;

  for (let round = 0; round < 3000; round++) {
    const options = random(3) ? settings : {};
    const [before, start] = [randomNote("p"), randomNote("t")];
    const result = rollOver(before, start, options);
    const message = `${before}\n=======\n${start}\n=======\n${result.today}`;
    expect(words(result.today, open), message).toEqual([...words(before, open), ...words(start, open)].sort());
    expect(words(result.previous, open), message).toEqual([]);
    expect(words(result.previous, done), message).toEqual(words(before, done));
    expect(words(result.today, done), message).toEqual(words(start, done));
    expect(words(result.previous, /(?:text|-) (p\d+)/g), message).toEqual(
      expect.arrayContaining(words(before, /text (p\d+)/g).filter((w) => new RegExp(`^text ${w}$`, "m").test(before)))
    );
    // Repeating it, with or without the todos removed, changes nothing.
    expect(rollOver(before, result.today, options).today, message).toBe(result.today);
    expect(rollOver(result.previous, result.today, options).today, message).toBe(result.today);
  }
});
