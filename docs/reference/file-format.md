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
    └── lock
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
- `lock` belongs to all programs. See [Change the plan](#change-the-plan).
- Every other file belongs to one program. Its name starts with the name of the program
  and a dot, such as `paseo.json`. Leave the files of other programs unchanged.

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
