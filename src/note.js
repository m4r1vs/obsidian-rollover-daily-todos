// Reads a Markdown note into headings and list items. Knows nothing about
// Obsidian, so that it can be tested on plain strings.

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const ITEM = /^([ \t]*)([-*+]|\d+[.)])(?:[ \t]+(.*))?$/;
const CHECKBOX = /^\[(.+?)\](?:[ \t]+(.*))?$/;
const FENCE = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?(`{3,}|~{3,})(.*)$/;
// These join or steer other characters and are no status of their own.
const INVISIBLE = ["\u202E", "\u200B", "\u200C", "\u200D"];

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
export const splitGraphemes = (text) =>
  Array.from(graphemes.segment(text), (s) => s.segment);

export const isBlank = (line) => line.trim() === "";
export const normalizeTitle = (heading) =>
  heading.trim().replace(/^#+(?=\s|$)/, "").replace(/\s+/g, " ").trim().toLowerCase();

function indentWidth(line) {
  let width = 0;
  for (const char of line) {
    if (char === "\t") width += 4 - (width % 4);
    else if (char === " ") width++;
    else break;
  }
  return width;
}

function parseItem(line) {
  const match = line.match(ITEM);
  if (!match) return null;
  const [, indent, , content = ""] = match;
  const box = content.match(CHECKBOX);
  const status = box ? splitGraphemes(box[1]) : [];
  const isTask = status.length === 1 && !INVISIBLE.includes(status[0]);
  return {
    indent,
    width: indentWidth(line),
    head: line.slice(indent.length),
    status: isTask ? status[0] : null,
    text: (isTask ? box[2] ?? "" : content).trim().replace(/\s+/g, " "),
  };
}

/**
 * A section is a heading with the lines up to the next heading (`start` to
 * `end`) and its subsections (up to `treeEnd`). The first section is the text
 * above all headings; it has level 0 and `line` -1.
 */
export function parseNote(content) {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);

  let bodyStart = 0;
  if (/^---[ \t]*$/.test(lines[0])) {
    const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)[ \t]*$/.test(l));
    if (end > 0) bodyStart = end + 1;
  }

  const fenced = new Set();
  const root = { level: 0, title: "", line: -1, start: bodyStart, parent: null };
  const sections = [root];
  let fence = null;
  for (let i = bodyStart; i < lines.length; i++) {
    const mark = lines[i].match(FENCE);
    if (fence) {
      fenced.add(i);
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && isBlank(mark[2]))
        fence = null;
      continue;
    }
    if (mark && !(mark[1][0] === "`" && mark[2].includes("`"))) {
      fence = mark[1];
      continue;
    }
    const heading = lines[i].match(HEADING);
    if (!heading) continue;
    const level = heading[1].length;
    sections.at(-1).end = i;
    let parent = sections.at(-1);
    while (parent.level >= level) parent = parent.parent;
    sections.push({ level, title: heading[2] ?? "", line: i, start: i + 1, parent });
  }
  sections.at(-1).end = lines.length;
  sections.forEach((section, i) => {
    const next = sections.slice(i + 1).find((s) => s.level <= section.level);
    section.treeEnd = next ? next.line : lines.length;
  });

  return { lines, eol, bodyStart, sections, fenced };
}

/**
 * The list items between two lines as trees. The `parts` of an item are, in
 * order, its child items and the numbers of its other indented lines.
 */
export function parseItems({ lines, fenced }, start, end) {
  const roots = [];
  let open = [];
  for (let i = start; i < end; i++) {
    if (isBlank(lines[i])) {
      let next = i + 1;
      while (next < end && isBlank(lines[next])) next++;
      const goesOn = open.length && next < end && indentWidth(lines[next]) > open[0].width;
      if (goesOn) open.at(-1).parts.push(i);
      else open = [];
      continue;
    }
    const width = indentWidth(lines[i]);
    while (open.length && open.at(-1).width >= width) open.pop();
    const item = fenced.has(i) ? null : parseItem(lines[i]);
    if (item) {
      item.line = i;
      item.parts = [];
      if (open.length) open.at(-1).parts.push(item);
      else roots.push(item);
      open.push(item);
    } else if (open.length) {
      open.at(-1).parts.push(i);
    }
  }
  return roots;
}

export const childItems = (item) => item.parts.filter((p) => typeof p === "object");

export function lastLine(item) {
  return item.parts.reduce(
    (last, p) => Math.max(last, typeof p === "object" ? lastLine(p) : p),
    item.line
  );
}

/** Whether nothing but headings was ever written into the note. */
export function isUntouched(content) {
  const { lines, bodyStart, sections } = parseNote(content);
  const headings = new Set(sections.map((s) => s.line));
  return lines.every((line, i) => i < bodyStart || headings.has(i) || isBlank(line));
}
