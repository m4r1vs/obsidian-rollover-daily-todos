# Rollover Daily Todos (Structured)

Moves the open todos of the previous daily note into today's, and keeps their structure: the headings they are under and the items they are nested in.

A fork of [Rollover Daily Todos](https://github.com/lumoe/obsidian-rollover-daily-todos) by Lukas Mölschl and Matthew Sessions. It has its own plugin id, so Obsidian does not replace it with an update of the original. Turn the original off when you use this one.

```markdown
Yesterday, before             Yesterday, after              Today

# Thoughts                    # Thoughts                    # Thoughts
A quiet day.                  A quiet day.
# TODOs                       # TODOs                       # TODOs
## Work                       ## Work                       ## Work
- [ ] Release                 - [>] Release                 - [ ] Release
	- [x] Build                   	- [x] Build                 	- [ ] Test
	- [ ] Test                                                ## Home
## Home                                                     - [ ] Water plants
- [ ] Water plants
```

## What is different

- **Headings are kept.** A todo goes below the heading it had. Missing headings are added in the same order, emptied ones are removed from the old note.
- **Finished subtodos stay** on the day they were done. Their todo stays with them as `[>]`, and moves on without them.
- **It waits for the template.** The original writes into a new note while other plugins, such as Journals, are still filling it. Then the template can be lost, or the todos. This one waits until the note has not changed for 1.5 seconds.
- **It can be repeated.** Todos that today's note already has are recognised, even if they were finished or sorted under another heading.
- **It also works for notes that already exist**, because they were created a day early or on another device. It runs once a day on each device.
- **It can create today's note, after syncing.** See below.
- Todos are added to today's note before they are removed from the old one. Undo refuses to run if one of the notes was changed since.

## Settings

| Setting | |
| --- | --- |
| Todo heading | The heading that holds the todos, such as `# TODOs`. Open todos from elsewhere in the note are collected below it. If empty, every todo goes below the heading it had. |
| Ignored headings | Todos below these are left alone. |
| Remove todos from the previous note | Moves instead of copies. Off by default. |
| Drop empty todos | Checkboxes without text are not rolled over. |
| Roll over automatically | On by default. Otherwise use the command “Rollover todos now”. |
| Create today's note | When Obsidian starts and when a new day begins. Off by default. |
| Open today's note on startup | Off by default. |
| Done status markers | `xX-` by default. `[>]` always counts as finished. |

Folder and date format come from the core plugin Daily notes, or from Periodic Notes. The previous note is the latest one before today that has more in it than headings.

## With Self-hosted LiveSync

If a plugin creates today's note as soon as Obsidian starts, the one from another device has not arrived yet. Then there are two notes without a common history, and LiveSync asks which one to keep. The todos of the second one can also be old, if the previous note was not up to date.

- **It syncs first**, creates the note only if there is still none, and syncs again after the rollover. Turn on “Create today's note”, and turn off the options for it in other plugins. In Journals, both creating notes automatically and opening a journal on startup do so. The note is still created by Journals, if it has a daily journal for the same path.
- **Offline**, it creates the note after 30 seconds, but only rolls over once a sync worked. It also waits while the note or the previous one has an open conflict.
- **If two notes were created anyway**, the one that has only headings and open todos the other one has too is dropped without asking. In all other cases LiveSync asks as usual.

LiveSync has no API for this. If an update changes its internals, notes are created and rolled over without waiting, and LiveSync asks again.

## Install

```sh
nix develop            # or bring Node.js 24 and pnpm
pnpm install
pnpm build
pnpm install-vault <vault>
```

Then turn the plugin on under Community plugins. `pnpm test` runs the tests.
