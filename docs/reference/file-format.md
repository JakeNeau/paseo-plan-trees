# File format

A plan is a folder named `plan-trees/`. It holds Markdown and HTML files, so any program
can read and change it. The Paseo plugin in this repository is one such program.

```text
plan-trees/
├── plan.what.md                      What tree
├── plan.how.md                       How tree
├── tickets/
│   ├── plan.what/<id>/ticket.md      Ticket of a What item, with its mockups
│   └── plan.how/<id>/ticket.md       Ticket of a How step, with its mockups
└── .local/                           Files of this copy only, which Git ignores
    ├── .gitignore
    ├── lock
    └── history.json                  Marks and Undo records
```

Every part is optional. A missing tree file is an empty tree.

## Tree files

Trees are UTF-8 Markdown lists. `plan.what.md` holds the What tree:

```markdown
# Plan meals for the week

- Works for several people ^a1b2c3
  - Each person has their own diet ^d4e5f6
  - [?] What if two diets conflict? ^g7h8i9
    > Most planners pick the stricter diet.
- [=] How many days ahead? ^j1k2l3
  = Seven
- [-] Order groceries ^m4n5o6
```

`plan.how.md` holds the How tree:

```markdown
# First release

- [x] Save each person's diet ^p7q8r9
  what: ^d4e5f6
- [ ] Check for diet conflicts ^s1t2u3
  what: ^a1b2c3
  waits: ^p7q8r9
```

The marker before the text gives the kind or state of an item:

| Marker | Tree | Meaning |
|---|---|---|
| None | What | Want |
| `[?]` | What | Open question |
| `[=]` | What | Answered question |
| `[-]` | What | Not included |
| `[ ]` or none | How | Step that is not done |
| `[x]` | How | Step that is done |

- The first line is the title. Text between the title and the first item is an introduction.
- `^id` identifies an item, so links survive edits. An ID has 2 to 40 lowercase
  letters, digits, or hyphens, and does not start with a hyphen. It is unique in its file.
- `>` lines hold notes. A `=` line holds the answer to a question.
- `what:` holds the ID of one What item that the step delivers.
- `waits:` holds the IDs of one or more steps in the How tree, separated by commas.

[Trees and agent access](plan-trees.md#what-tree) defines when a question is settled and
when a step is ready.

### Handwritten lines

A program that reads a tree must also accept these forms:

- An item starts with `-`, `*`, or `+` and a space or a tab.
- Each level is indented by two spaces or by one tab.
- `>`, `=`, `what:`, and `waits:` lines are indented, and belong to the item above them.
- `what:` and `waits:` accept an ID with or without `^`.
- An item can have no ID. A program adds the ID when it next writes the file.
- A repeated ID stays with the first item. The later item gets a new ID.
- Blank lines have no effect.

These problems make a tree unreadable. A program must not write a tree that it cannot read
completely, because it would lose text:

- The title is missing or is not the first line.
- The indentation of an item mixes spaces and tabs, has an odd number of spaces, or skips a
  level.
- An item has no text.
- A marker has no meaning in the tree, such as `[x]` in the What tree.
- An item with the marker `[=]` has no answer.
- A `what:` line does not hold exactly one ID, or a step has two of these lines.
- A `waits:` line holds something other than IDs.
- A detail does not fit the item, such as an answer below a want.
- Other text follows the first item.
- The text is not valid UTF-8.

## Tickets

The ticket of an item is `ticket.md` in the folder that has the ID of the item.

- A line such as `![Empty state](empty.html)` places a mockup. The mockup is an HTML file
  in the same folder.
- A Mermaid code block holds a diagram.
- A program that removes an item also removes its ticket and the mockups that it links.
  Other files in the folder stay.
- A folder below `plan-trees/` must not be a symbolic link, because the link can lead
  outside the project. The two tree files and `plan-trees/` itself can be links.

## Find the plan

Start in the folder that the user works in, and then look in each folder above it. The
nearest `plan-trees/` that contains a tree file is the plan.

- End the search at the first folder whose parent is not inside a Git repository. A
  repository inside another repository can therefore use the plan of the outer one.
- Outside a Git repository, look only in the starting folder.
- Do not look in the home directory or above it.

The folders need no particular names or structure.

## Local files

`.local/` holds what must not reach other copies of the plan, such as marks and Undo
records. It is not part of the plan, and a program can work without it.

- The program that creates the folder must also create `.local/.gitignore` with the line `*`.
- `lock` keeps two programs from changing the plan together. See
  [Change the plan](#change-the-plan).
- `history.json` holds the marks and Undo records of every program. Its
  format does not depend on which program or agent made a change.
- Other files whose name starts with `history.` belong to
  [interrupted changes](#interrupted-changes).
- Leave files with other names unchanged.

### History

A program that changes the plan should add a record to `history.json`, unless the user makes
the change themselves. The program does not have to use AI. Without a record, the change
works, but the user gets no mark and cannot undo it.

```json
{
  "version": 1,
  "records": [
    {
      "id": "c739a4",
      "delta": {
        "tree": "what",
        "itemId": "d4e5f6",
        "before": { "kind": "want", "text": "Diets", "answer": "", "note": "", "done": false, "what": null, "waits": [], "ticket": null },
        "after": { "kind": "want", "text": "Each person has their own diet", "answer": "", "note": "", "done": false, "what": null, "waits": [], "ticket": null },
        "from": null,
        "to": "a1b2c3",
        "movedByUser": false
      },
      "seen": false,
      "author": "Planner",
      "changedAt": "2026-01-01T12:00:00.000Z",
      "reasons": ["The user has two eaters with different diets."],
      "linkText": null,
      "lostLink": null
    }
  ],
  "removals": [],
  "batch": null,
  "displaced": []
}
```

All five top-level fields and every field of an entry are required.

| Field | Content |
|---|---|
| `records` | The open or last change of each item, at most one for each item. |
| `removals` | Items that a program removed: `id`, `tree`, `items`, `place`, `links`, `records`, `reason`, `author`, `removedAt`, and `seen`. |
| `batch` | The last changes that a program applied together: `id`, `author`, `count`, `deltas`, `records`, and `removalIds`. Null if there is none. |
| `displaced` | Restored items whose earlier container is still removed: `tree`, `itemId`, `place`, and `to`. |

A record has these fields:

- `id` is a new random value after each further change of the item.
- `delta` compares what the user last saw with what the last change left. `before` is null
  for an added item. `after` is null for a removed item, which occurs only in a batch.
- `from` is the earlier place of an item that moved, or null. `to` is the ID of the container
  that holds the item now, or null at the top of the tree.
- `movedByUser` is true after the user moves the item themselves.
- `seen` is false until the user looks at the change. An unseen record is a mark.
- `author` is a name for the user to read, such as a person, a script, or an agent. Programs
  must not use it to treat changes differently.
- `linkText` is the text of the What item that the step delivered before.
- `lostLink` is the text of that item if someone removed it.

These parts occur in several places:

- **Content**, as in `before` and `after`, holds the fields of an item. `kind` is `want`,
  `question`, `excluded`, or `step`.
- **Ticket** is null, or an object with `body`, `mockups`, and `revision`. Each mockup has a
  `name` and its `html`.
- **Place**, as in `from` and `place`, has `path`, `parentText`, `preceding`, and `following`.
  `path` lists the IDs of the containers, outermost first. `preceding` and `following` list
  the IDs of the siblings above and below.
- **Items** in a removal hold content with `id` and `parentId`. The removed item comes first.
- **Links** in a removal name the steps that pointed to its items: `stepId`, `what`, and the
  whole earlier `waits` list.
- **Records** in a batch hold `tree`, `itemId`, and the `record` from before the batch, or
  null.

## Change the plan

A change can write several files, so a program must hold the lock from the last read before
the change until the last write:

1. Create `.local/` and its `.gitignore` if they are missing.
2. Open `.local/lock` as a SQLite database, and run `BEGIN EXCLUSIVE`.
3. If SQLite reports that the database is busy, wait and try again.
4. Read the files, and write the change.
5. Close the database.

- The operating system releases the lock when a program ends, so a lock is never stale.
- The database stays empty. Do not delete the file, because two programs could then hold
  different locks.
- A program that finds no `.local/` can read without the lock.
- A text editor does not take the lock. A program must therefore expect that a file changed
  since it read the file.

### Interrupted changes

A program that writes several files should first write a journal, so that another program can
repair the plan after a crash. The journal is `.local/history.journal.<phase>.json`. If one
exists while you hold the lock, the program that wrote it stopped. Repair the plan before you
read or change it. If you cannot, stop, and leave all files unchanged.

| Phase | Meaning | Repair |
|---|---|---|
| `staging` | No file of the plan has changed. | Delete the journal. |
| `applying` | Some files can have the new content. | Undo each entry. |
| `undoing` | Some files can be back at the earlier content. | Undo each entry. |
| `settled` | The files agree. | Delete the journal. |

The journal has an `id` and a list of `entries`. Each entry has the absolute `path` of a file,
its `name`, `realBelow`, and its content `before` and `after` the change in Base64. Null means
that the file did not exist. `realBelow` is null, or a folder below which no folder in the path
can be a symbolic link.

- First compare each file with its entry. If a file equals neither `before` nor `after`,
  someone edited it. Stop, and leave all files unchanged. A partial repair could make the
  files disagree.
- To undo an entry, write `before` if the file equals `after`. Go through the entries from
  last to first.
- Then delete the files that end with `.tmp` and contain the `id`, and the journal.
- Refuse the plan if Git tracks `.local/`. Someone else could then choose the paths in the
  journal.

A file named `history.kept-*` holds contents that a program saved for the user, such as a
damaged history. Programs do not read it back.
