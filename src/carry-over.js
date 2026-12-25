// Moves the open todos of one note into another one and keeps their structure:
// the headings they are under and the items they are nested in.

import {
  childItems,
  isBlank,
  lastLine,
  normalizeTitle,
  parseItems,
  parseNote,
  splitGraphemes,
} from "./note";

/** Marks a todo that stays behind because subtodos of it were done that day. */
export const CARRIED = ">";

function readOptions(settings = {}) {
  return {
    todoTitle: normalizeTitle(settings.todoHeading ?? ""),
    todoHeading: (settings.todoHeading ?? "").trim(),
    ignored: (settings.ignoredHeadings ?? "")
      .split(/[,\n]/)
      .map(normalizeTitle)
      .filter(Boolean),
    done: new Set([...splitGraphemes(settings.doneStatusMarkers ?? "xX-"), CARRIED]),
    dropEmpty: settings.removeEmptyTodos ?? false,
  };
}

const ancestry = (section) =>
  section.parent ? [...ancestry(section.parent), section] : [];
const isIgnored = (section, options) =>
  ancestry(section).some((s) => options.ignored.includes(normalizeTitle(s.title)));
const findTodoSection = (note, options) =>
  options.todoTitle
    ? note.sections.find(
        (s) => s.level > 0 && normalizeTitle(s.title) === options.todoTitle && !isIgnored(s, options)
      )
    : undefined;

/* ---- Taking todos out of the previous note ---- */

const stripIndent = (line, indent) =>
  line.startsWith(indent) ? line.slice(indent.length) : line.trimStart();

/**
 * Collects what is to be carried of an item. Done todos stay where they are;
 * open ones below them move up a level. `inTodo` says that the item belongs to
 * an open todo, in which case plain list items are notes that go with it.
 */
function takeItem(item, inTodo, context) {
  const { lines, options, removed, replaced } = context;
  const isTask = item.status !== null;
  const isDone = isTask && options.done.has(item.status);
  const moves = !isDone && (isTask || inTodo);

  const parts = [];
  for (const part of item.parts) {
    if (typeof part === "object") {
      const relative = stripIndent(part.indent, item.indent) || "\t";
      for (const taken of takeItem(part, moves, context)) parts.push({ ...taken, relative });
    } else if (moves) {
      parts.push(stripIndent(lines[part], item.indent));
      removed.add(part);
    }
  }

  const children = parts.filter((p) => typeof p === "object");
  if (isDone) return children;
  const taken = { head: item.head, text: item.text, isTask, relative: "", parts };
  // A plain list item outside of a todo only comes along as context.
  if (!moves) return children.length ? [taken] : [];

  const staysBehind = childItems(item).some((child) => !removed.has(child.line));
  if (!staysBehind) removed.add(item.line);
  else if (isTask)
    replaced.set(item.line, lines[item.line].replace(`[${item.status}]`, `[${CARRIED}]`));

  if (isTask && options.dropEmpty && !item.text && !parts.some((p) => typeof p === "object" || !isBlank(p)))
    return [];
  return [taken];
}

function withoutTaken(note, options, { removed, replaced }) {
  const { lines, sections } = note;
  const gone = new Set(removed);
  // From the last heading to the first, so that subheadings go first.
  for (const section of [...sections].reverse()) {
    if (section.level === 0 || normalizeTitle(section.title) === options.todoTitle) continue;
    let lostTodos = false;
    let isEmpty = true;
    for (let i = section.start; i < section.treeEnd; i++) {
      if (removed.has(i)) lostTodos = true;
      if (!gone.has(i) && !isBlank(lines[i])) isEmpty = false;
    }
    if (lostTodos && isEmpty)
      for (let i = section.line; i < section.treeEnd; i++) gone.add(i);
  }

  const kept = [];
  let cut = false;
  lines.forEach((line, i) => {
    if (gone.has(i)) {
      cut = true;
      return;
    }
    // Two blank lines that only met because of the cut become one.
    if (cut && isBlank(line) && kept.length && isBlank(kept.at(-1))) return;
    if (!isBlank(line)) cut = false;
    kept.push(replaced.get(i) ?? line);
  });
  return kept.join(note.eol);
}

const countTasks = (items) =>
  items.reduce(
    (sum, item) =>
      sum + (item.isTask ? 1 : 0) + countTasks(item.parts.filter((p) => typeof p === "object")),
    0
  );

/**
 * Finds the open todos of a note. Returns them grouped by heading, their
 * number, and what the note looks like without them.
 */
export function takeTodos(content, settings) {
  const options = readOptions(settings);
  const note = parseNote(content);
  const todoSection = findTodoSection(note, options);
  const context = { lines: note.lines, options, removed: new Set(), replaced: new Map() };

  const groups = [];
  for (const section of note.sections) {
    if (isIgnored(section, options)) continue;
    const items = parseItems(note, section.start, section.end)
      .flatMap((item) => takeItem(item, false, context))
      .map((item) => ({ ...item, relative: "" }));
    if (!items.length) continue;
    let path = ancestry(section);
    // Todos outside of the todo heading are collected directly below it.
    if (todoSection) path = path.slice(path.indexOf(todoSection) + 1 || path.length);
    groups.push({ path: path.map(({ level, title }) => ({ level, title })), items });
  }

  const count = countTasks(groups.flatMap((g) => g.items));
  const changed = context.removed.size > 0 || context.replaced.size > 0;
  return { groups, count, rest: changed ? withoutTaken(note, options, context) : content };
}

/* ---- Adding them to today's note ---- */

function render(item, base = "") {
  const indent = base + item.relative;
  const lines = [indent + item.head];
  for (const part of item.parts) {
    if (typeof part === "object") lines.push(...render(part, indent));
    else lines.push(isBlank(part) ? "" : indent + part);
  }
  while (isBlank(lines.at(-1))) lines.pop();
  return lines;
}

const sameItem = (existing, item) =>
  existing.text === item.text && (existing.status !== null) === item.isTask;

/** Adds to an existing item what the carried one has and it does not. */
function mergeItem(note, existing, item, insertions) {
  const before = [];
  const after = [];
  const own = new Set(
    existing.parts.filter((p) => typeof p === "number").map((p) => note.lines[p].trim())
  );
  const free = childItems(existing);
  for (const part of item.parts) {
    if (typeof part === "string") {
      if (!isBlank(part) && !own.has(part.trim())) before.push(existing.indent + part);
      continue;
    }
    const at = free.findIndex((child) => sameItem(child, part));
    if (at >= 0) mergeItem(note, free.splice(at, 1)[0], part, insertions);
    else after.push(...render(part, existing.indent));
  }
  if (before.length) insertions.push({ at: existing.line + 1, lines: before });
  if (after.length) insertions.push({ at: lastLine(existing) + 1, lines: after });
}

const splice = ({ lines, eol }, at, added) =>
  parseNote([...lines.slice(0, at), ...added, ...lines.slice(at)].join(eol));

function insertHeading(note, at, heading) {
  // Keeps the blank lines at the end of the previous section behind it.
  while (at > note.bodyStart && isBlank(note.lines[at - 1])) at--;
  const isFirst = at === note.bodyStart;
  const afterHeading = note.sections.some((s) => s.line === at - 1 && s.line >= 0);
  const next = note.lines[at];
  const added = isFirst || afterHeading ? [heading] : ["", heading];
  if (next !== undefined && !isBlank(next)) added.push("");
  return splice(note, at, added);
}

function ensureTodoSection(note, groups, options) {
  if (!options.todoTitle || findTodoSection(note, options)) return note;
  const known = new Set(groups.flatMap((g) => g.path.slice(0, 1).map((p) => normalizeTitle(p.title))));
  const next = note.sections.find(
    (s) => s.level > 0 && (known.has(normalizeTitle(s.title)) || isIgnored(s, options))
  );
  const heading = /^#{1,6}\s/.test(options.todoHeading) ? options.todoHeading : `# ${options.todoHeading}`;
  return insertHeading(note, next ? next.line : note.lines.length, heading);
}

const subsections = (note, parent, options) =>
  note.sections.filter((s) => s.parent === parent && !isIgnored(s, options));

/** Finds the section at `path` or creates it, in the order of the old note. */
function ensureSection(note, path, groups, options) {
  const base = () => findTodoSection(note, options) ?? note.sections[0];
  const titles = path.map((p) => normalizeTitle(p.title));
  let parent = base();
  for (let depth = 0; depth < path.length; depth++) {
    const find = (title) =>
      subsections(note, parent, options).find((s) => normalizeTitle(s.title) === title);
    let section = find(titles[depth]);
    // There is no heading below the sixth level.
    if (!section && parent.level === 6) break;
    if (!section) {
      const siblings = groups
        .filter((g) => g.path.length > depth && titles.slice(0, depth).every((t, i) => normalizeTitle(g.path[i].title) === t))
        .map((g) => normalizeTitle(g.path[depth].title));
      const own = siblings.indexOf(titles[depth]);
      const previous = siblings.slice(0, own).reverse().map(find).find(Boolean);
      const following = siblings.slice(own + 1).map(find).find(Boolean);
      const ignored = note.sections.find((s) => s.parent === parent && isIgnored(s, options));
      const at = previous?.treeEnd ?? following?.line ?? ignored?.line ?? parent.treeEnd;
      // Between its neighbours, or it would swallow the one or land in the other.
      const neighbours = note.sections.filter((s) => s.parent === parent);
      const highest = neighbours.find((s) => s.line === at)?.level ?? parent.level + 1;
      const lowest = neighbours.find((s) => s.treeEnd === at)?.level ?? 6;
      const level = Math.min(lowest, Math.max(highest, path[depth].level));

      const trail = titles.slice(0, depth);
      note = insertHeading(note, at, `${"#".repeat(level)} ${path[depth].title}`);
      parent = base();
      for (const title of trail)
        parent = subsections(note, parent, options).find((s) => normalizeTitle(s.title) === title);
      section = subsections(note, parent, options).find(
        (s) => normalizeTitle(s.title) === titles[depth]
      );
    }
    parent = section;
  }
  return { note, section: parent };
}

/**
 * Adds todos to a note, each below the heading it had. Todos that the note
 * already has are not added again, so this can be repeated.
 */
export function addTodos(content, groups, settings) {
  if (!groups.length) return content;
  const options = readOptions(settings);
  let note = ensureTodoSection(parseNote(content), groups, options);

  const occurrences = new Map();
  for (const item of groups.flatMap((g) => g.items))
    if (item.isTask) occurrences.set(item.text, (occurrences.get(item.text) ?? 0) + 1);
  const before = parseNote(content);
  const original = before.sections
    .filter((s) => !isIgnored(s, options))
    .flatMap((s) => parseItems(before, s.start, s.end));

  // Several old headings can end up as one section. Taking them together keeps
  // an item of the first from being mistaken for one that was there before.
  const targets = new Map();
  for (const { path, items } of groups) {
    const key = JSON.stringify(path.map((p) => normalizeTitle(p.title)));
    if (targets.has(key)) targets.get(key).items.push(...items);
    else targets.set(key, { path, items: [...items] });
  }

  for (const { path, items } of targets.values()) {
    const insertions = [];
    const added = [];
    const missing = [];

    // Someone may have sorted the todo under another heading. That is only
    // certain if its text is there once and carried once.
    for (const item of items) {
      const isUnique =
        item.isTask && item.text && occurrences.get(item.text) === 1 &&
        original.filter((o) => sameItem(o, item)).length === 1;
      const match = isUnique
        ? note.sections
            .filter((s) => !isIgnored(s, options))
            .flatMap((s) => parseItems(note, s.start, s.end))
            .find((o) => sameItem(o, item))
        : undefined;
      if (match) mergeItem(note, match, item, insertions);
      else missing.push(item);
    }
    note = applyInsertions(note, insertions);
    if (!missing.length) continue;

    let section;
    ({ note, section } = ensureSection(note, path, groups, options));
    insertions.length = 0;
    const free = parseItems(note, section.start, section.end);
    for (const item of missing) {
      const at = free.findIndex((existing) => sameItem(existing, item));
      if (at >= 0) mergeItem(note, free.splice(at, 1)[0], item, insertions);
      else added.push(...render(item));
    }
    if (added.length) {
      let at = section.end;
      while (at > section.start && isBlank(note.lines[at - 1])) at--;
      const next = note.lines[at];
      if (next !== undefined && !isBlank(next)) added.push("");
      insertions.push({ at, lines: added });
    }
    note = applyInsertions(note, insertions);
  }
  return note.lines.join(note.eol);
}

function applyInsertions(note, insertions) {
  // The last ones first: the line numbers before them stay valid. Of two at
  // the same line, the one that was asked for first ends up on top.
  const sorted = insertions
    .map((insertion, order) => ({ ...insertion, order }))
    .sort((a, b) => b.at - a.at || b.order - a.order);
  for (const { at, lines } of sorted) note = splice(note, at, lines);
  return note;
}
