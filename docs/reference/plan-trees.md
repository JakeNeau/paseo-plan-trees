# Trees, files, and agent access

A project has one What tree and one How tree.

## What tree

An item is one of these kinds:

- **Want:** something the user wants. A want can contain smaller wants.
- **Question:** something the user must look into. A question can sit under any
  item. An answered question stays in the tree with its answer.
- **Not included:** something the user decided against. Everything inside it is not
  included either.

An item is settled when neither it nor anything inside it is an open question. A
question inside a "not included" item does not count.

## How tree

Each item is a step. A step can contain smaller steps.

- A step with smaller steps is done when all of them are done. The user marks
  only the innermost steps.
- A step can link one What item, at any depth. Several steps can link the same item.
- A step can wait for other steps in the tree. The plugin rejects a link that makes
  steps wait for each other.

Every step has one state:

- **Done:** the step is complete.
- **Waiting:** the step, or a step that contains it, has a reason to wait.
- **Ready:** the user can start the step now.

A step waits for one of these reasons, which its card states:

- It waits for an unfinished step, or for a step that no longer exists.
- Its What item is not settled, is not included, or no longer exists.
- The plugin cannot read the What tree that it links.

## Ticket

Every item can have a ticket, which describes its full scope. A ticket is Markdown.
It starts with a brief of at most 250 words:

- **Summary:** what the item is.
- **Background:** the facts that a reader needs who saw neither the chat nor the
  rest of the plan.
- **Effect:** what the item changes, and what stays out.
- **Assumptions:** what the agent decided without asking.

Other headings hold details. The plugin tells agents which details fit each kind of
item. The plugin requires a complete brief only from agents. A ticket has at most
50,000 characters.

A ticket can show two kinds of picture:

- **Mockup:** an HTML page of at most 200,000 characters. A line such as
  `![Empty state](empty.html)` places it. It can be interactive, but it has no
  network access or storage. A ticket has at most 6 mockups.
- **Diagram:** a Mermaid code block.

## Files

Trees are Markdown files in `plans/`, so version control can record their history.
`plan.what.md` holds the What tree:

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

- The plugin reads only these two tree files. It ignores tree files with other names,
  such as `meals.what.md`, and leaves them unchanged. The guide shows how to
  [move their items](../how-to/plan-with-trees.md#move-items-from-an-older-version).
- The first line is the title. Text between the title and the first item is an introduction.
- `^id` identifies an item, so links survive edits. An ID has 2 to 40 lowercase
  letters, digits, or hyphens, and does not start with a hyphen. The plugin adds
  missing IDs when it next writes the file.
- `what:` holds the ID of one What item, not the name of a file. `waits:` holds the
  IDs of one or more steps, separated by commas.
- `>` lines hold notes. A `=` line holds the answer to a question.
- [Handwritten lines](#handwritten-lines) lists the other forms that the plugin accepts.
- `tickets/plan.what/<id>/ticket.md` or `tickets/plan.how/<id>/ticket.md` holds the
  ticket of an item. Its mockups are in the same folder. Removing an item removes its
  ticket and mockups.
- The plugin manages `ticket.md` and only the mockups that it links. It leaves other files
  in the folder unchanged. It refuses a change that would overwrite one of them.
- The plugin never writes a tree file that it cannot read completely. The panel states
  the problem and its line.
- `plan.what.md` and `plan.how.md` can be symbolic links. A change writes the target and
  keeps the link. The panel reports a link to a missing file as a file that it cannot read.
- The plugin ignores a `ticket.md` or a mockup that is a symbolic link, and does not
  overwrite it.
- The same rule covers every ticket below a linked folder: `tickets`, `tickets/plan.what`,
  `tickets/plan.how`, or the folder of one item. Such a ticket reads as missing. The plugin
  refuses a change that would write it, and names the linked folder. The user can still
  remove the item, which leaves the link and its target unchanged. Restoring that item
  brings it back without a ticket.
- `plans/` itself can be a symbolic link.

### Where the plugin looks

The plugin looks for `plans/` in the workspace folder and then in each folder above it.
The search ends at the first folder whose parent is not inside a Git repository. A
repository inside another repository can therefore use the plan of the outer one, at any
depth. The folders need no particular names or structure.

- Outside a Git repository, the plugin looks only in the workspace folder.
- The search never reaches the home directory or a folder above it.
- The search follows the folders on disk. A worktree outside the folder of its main
  checkout does not find a plan that exists only there.

The plugin uses the first of these that exists:

1. The nearest `plans/` that contains `plan.what.md` or `plan.how.md`.
2. The nearest `plans/` that contains only tree files with other names.
3. A new `plans/`, which the plugin creates with the first item.

A new `plans/` can go in the workspace folder, or at the top of any repository that
contains it. The panel offers these folders when there are several. The default is the
outermost repository. An agent that adds the first item always uses the default.

### Handwritten lines

The plugin accepts these forms, and writes its own form at the next change of that tree:

- An item starts with `-`, `*`, or `+` and a space or a tab.
- Each level is indented by two spaces or by one tab.
- A marker such as `[?]` comes before the text. An item without one is a want or an open step.
- `>`, `=`, `what:`, and `waits:` lines are indented, and belong to the item above them.
- `what:` and `waits:` accept an ID with or without `^`.
- A repeated ID stays with the first item. The later item gets a new ID.
- Blank lines have no effect.

The panel reports these problems one at a time, each with its line number:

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

### Changes from several processes

Only one Paseo process at a time changes a plan. Another process waits up to 10 seconds. It
then stops with the message "Another Paseo process is still changing this plan. Try again
later."

The lock is the file `plans/.local/state.lock`. Do not delete it while Paseo runs, because
two processes could then change the plan at the same time. The file does not block the plan
after its process ends.

### Interrupted changes

A change can write several files. If a crash or an error interrupts it, the plugin repairs
the plan, at the latest when it next reads the plan. If nobody edited the files since then,
the plugin undoes the whole change.

The plugin never overwrites an edit that someone made in the meantime:

- If the edited file already had the new content, the plugin completes the rest of the
  change. If an agent removed an item in that change, the user can restore it under
  **Removed from here**.
- Otherwise, the plugin undoes the rest of the change.

After a repair around an edit, the panel shows a notice. It names a file in `plans/.local/`
that holds the earlier content of every file in the change:

- `state.kept-completed-<id>.md` after the plugin completed the change.
- `state.kept-undone-<id>.md` after the plugin undid the change.

If the recovery file is damaged, the plugin keeps it as `state.kept-journal-<id>.json`. The
panel then asks the user to check both trees.

A notice goes away when a panel has loaded it and the user then changes the plan or uses
Undo or Restore. A change by an agent does not remove it. The plugin keeps the file
for 30 more days, and deletes it at the next change after that.

## Agent access

Paseo agents get three tools:

- `plan_trees_read` returns both trees, the step states, and the changes that the user
  has not looked at. With an item ID, it returns only that item and everything inside it.
- `plan_trees_ticket` returns one ticket, its mockups, and its revision.
- `plan_trees_change` adds, updates, moves, or removes items in both trees, and writes
  tickets. One call takes at most 100 operations, and applies all of them or none.

The helper agent of **Ask AI** does not get these tools.

A change from an agent applies at once. The user approves nothing. These rules apply:

- An agent must include a ticket with a complete brief when it adds an item.
- An agent must give a reason for any other change, except when it only reports a step
  done or not done.
- An agent cannot mark a waiting step done. The user can.
- A new version of a ticket must name the revision that it replaces. If the ticket
  changed since then, the plugin rejects the call.

When a project has `plan.what.md` or `plan.how.md`, the plugin adds an instruction to
the system prompt of its agents. It tells them to use the tools instead of editing the
files. This guides agents but does not contain them. An agent with file access can still
edit the Markdown.

## Marks, Undo, and Restore

A dot marks an item that an agent added or changed and that the user has not looked at.
A ring marks an item that contains such items. An item can have both.

| Event | Mark |
|---|---|
| An agent adds or changes an item | A dot on the item |
| An agent removes an item | A dot on the item that contained it |
| Anyone removes a What item that a step delivers | A dot on the step |
| An agent reports a step done or not done | None |
| The user makes any other change in the panel | None |
| Someone edits a file directly | None |

- The dot goes away when the user selected the item and looks at its card. The card must be
  in sight, its tab must be shown, and Paseo must be in front with the focus.
- A change to the selected item that arrives while the user is away keeps its dot. The dot
  goes away when the user returns to the card.
- The panel cannot detect that a user left the computer. If Paseo keeps the focus and the
  card stays in sight, the user counts as looking.
- Seeing an item in the map or the list does not remove its dot. Neither does opening the
  panel on an item that was selected before.
- **Show next** selects the next marked item. It goes to the other tree when the shown
  tree has no more.
- **Mark all as looked at** removes every dot in both trees.
- The card of a step states how many items it relies on that the user has not looked at.

The card keeps the last change after the user looked at it: the agent, the time, what
changed, and the reason.

- **Undo this change** restores what the user last saw. Several changes that the user
  has not looked at form one change. Undoing an added item keeps the items that are now
  inside it.
- When Undo is not available, the card states why. The usual reason is that the same
  content changed again later.
- **Restore** brings back an item that an agent removed, with its ticket, everything
  inside it, and its links where they still fit. If its container is gone, the item
  returns to the nearest container that remains.
- The panel cannot restore an item that the user deleted. Use version control.

Marks and change records are not part of the plan. They stay in `plans/.local/`, with the
links between items and chats. The records contain the earlier text, tickets, and mockups.

- The folder contains its own `.gitignore`, so Git ignores it without a change to yours.
- Only a change through the plugin in this copy of the plan creates a mark. A new checkout
  has no marks, and a change that arrives through Git creates none.
- `git clean -fdx` deletes the folder, and so does deleting the worktree that holds the plan.
- The plugin creates the folder with the first change. Looking at a plan creates nothing.
- The plugin refuses to open a plan when Git tracks this folder. After an interruption, the
  plugin writes to the paths that the folder names, so they must come from this computer.

- The plugin always keeps a change or a removal that the user has not looked at.
- It keeps the others for 30 days, and always keeps the latest 200 changes and the latest
  200 removals. After that, the user cannot undo or restore them.
- If the history file is damaged, the plugin keeps it as `state.kept-state-<id>.json` and
  starts a new one. All marks, Undo and Restore records, and links between items and chats
  are lost. The trees and tickets stay. The panel shows a notice, which goes away like the
  notices of [interrupted changes](#interrupted-changes).

## Panel

The **Plan** panel opens as a workspace tab or in the Explorer. It shows one tree at a
time. The toggle at the top switches between **What I want** and **How to build it**. It
also shows the number of open questions, ready steps, and marked items.

Each tree keeps its section, its selection, and its search text in the tab. After a
switch, the panel outlines the items that link to the selected item. The panel reads the
files every two seconds, so outside edits appear. When it cannot refresh, it keeps the last
content and shows a message that the plan may be out of date.

When the plugin refuses to save text, the editor keeps the text and states the reason. The
Plan panel also keeps the text of an editor that the user closed, until the panel closes.

### Map

- The top block is the current section. Each level inside it is one row. The width of a
  block follows the number of innermost items in it.
- An innermost item has the color of its state. A question keeps its color when it
  contains other items. Other sections are neutral.
- A "not included" item is gray with its text struck through.
- The strip above the map shows the top-level sections and the current position.
- Pressing a block selects the item. Pressing a selected section again zooms in.
- Escape, **Up one level**, **Top**, and the path zoom out.

Every block is at least 24 pixels wide. When items would be narrower, the map does one of
these things:

- It joins neighbors that are all too narrow into one block.
- It widens a single narrow block, and takes the width from the widest block in the
  section.
- It joins all items of a section that has no room for this.

A joined block shows the number of its items, and the map draws nothing below it. It
keeps the dot, the ring, and the outline of those items. Pressing it selects the section
that contains them. In the current section, it outlines the items in the list instead.

### Card and list

The card shows the selected item: its state, answer, ticket summary, note, progress, and
reasons to wait. It also shows the last change, removed items, and links to the other tree.

The list shows two levels of the current section. Pressing the icon of an innermost step
marks it done or not done.

### Ticket tab

A ticket opens in its own tab. After an agent revises a ticket, the tab shows the reason
and the changed lines. It also shows each changed mockup before and after. The plugin
computes this comparison.

The comparison belongs to the last change of the item. It goes away when an agent changes
another part of the item after the user looked at the revision.

### Ask in the open chat

This action puts a request about a question or a ticket in the message box of the focused
chat. The user reviews and sends the message.

## Search and Ask AI

A search covers the whole shown tree.

- **While typing:** the panel finds items that contain every word in the text, answer,
  note, or ticket summary. This sends nothing to a model.
- **Enter or Ask AI:** a model returns up to five items, each with a reason.

The map outlines the matches in the current section, and the strip outlines top-level
sections that contain one. Searching does not move the map. Pressing a match selects it,
and zooms only when the match is outside the current section.

If the model does not answer in 60 seconds, the search fails. After any failure, the word
matches stay, with a message and **Try again**. A new question or the close button
discards a pending answer.

## Item chats

Every item has a chat. The tree itself has none.

- **Start chat** starts a background Paseo agent. Its instructions tell it to ask one
  question at a time before it changes the trees.
- The chat stays with the item when the item moves.
- A line above the chat states how many items the last change affected. **Undo all**
  takes back that change, which is one `plan_trees_change` call. The plugin tells the agent
  to make one call in each reply, but does not enforce this.
- When an item is removed, the plugin archives its chat after the agent finishes. This
  happens the next time that a panel reads the plan. **Restore** also restores the chat.

## Model setting

**Ask AI** and the item chats use one model for each Paseo host. No model is set at
first. The first **Ask AI** or **Start chat** asks for one, says that plan text goes to
its provider, and continues when the user chooses.

Settings > Plugins > Plan Trees changes the model later. A chat that already started
keeps its model.

The user can choose only models of Claude, Codex, and OpenCode, because the plugin can limit
only these. The list shows other providers, including custom Claude profiles, as not
available.

The plugin needs no API key. It uses the account that the provider already uses in Paseo. If
`ANTHROPIC_API_KEY` is set for the Paseo daemon, Claude uses that key instead of the
subscription.

## What leaves your machine

The plugin itself sends plan text only when the user uses **Ask AI** or an item chat, and
only after the user chose a model. The receiver is the provider of that model.

| Action | What the plugin sends |
|---|---|
| Enter or **Ask AI** | The question. For every item in the shown tree: ID, path, text, answer, note, and ticket summary. |
| **Start chat** | The message. For the item: its tree, path, ID, kind, text, answer, note, done mark, link IDs, and ticket text without mockups. For each linked item in the other tree: ID and text. |
| A later message in the chat | The message. The conversation so far belongs to the same agent. |

- **Ask AI** does not send mockups or the rest of a ticket.
- An agent in a chat can also read both trees, every ticket, and every mockup with its
  tools. Its provider receives what it reads.
- A Codex agent can also read files on the daemon machine. Its provider receives what it
  reads. [Limits of helper and chat agents](#limits-of-helper-and-chat-agents) states more.

Without **Ask AI** and the item chats, the plugin itself sends nothing. Any other agent
that reads the plan, with the tools or from the files, sends what it reads to its own
provider.

## Limits of helper and chat agents

The plugin blocks the provider's own tools with the settings below. It also gives Paseo a
policy that denies every other tool. **Ask AI** gets no tools. A chat gets the three plan
tools.

| Provider | Limit |
|---|---|
| Claude | The plugin turns off Claude's own tools and other MCP servers. A chat is limited to the plan tools even when the user's Claude settings allow Paseo's tools. |
| Codex | It runs in a read-only sandbox without web search. It can still read files on the daemon machine, in a search and in a chat. |
| OpenCode | The plugin denies every tool except the plan tools in a chat. |

If every mode of a provider runs tools without asking, the plugin refuses to use it.

Each **Ask AI** starts one helper agent, and the plugin removes it when the search ends.
In Paseo 0.22.4, plugins cannot delete an agent. The plugin then stops and archives the
helper, so its record, which includes the plan text, stays in Paseo. The plugin deletes
the helper on a Paseo version that lets plugins do so. If the plugin stops during a search,
it removes the helper when a panel next reads a plan.

## Other limits

- A step links at most one What item.
- The panel cannot start an agent that builds a step.
- The panel cannot delete a tree. Delete its file and its folder in `plans/tickets/`
  instead.
- The panel does not warn when a ticket is outdated because a related item changed.
- The panel cannot edit the HTML of a mockup. Edit its file, or ask an agent.
- **Ask AI** does not search the full text of tickets.
- The item chats need a Paseo app that can show a chat in a plugin. An older app shows
  **Chat is not available**.
