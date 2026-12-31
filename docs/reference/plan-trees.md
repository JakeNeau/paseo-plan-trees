# Trees and agent access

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

The trees and tickets are files in `plan-trees/`. [File format](file-format.md) defines
them, and also how another program can use the same plan. The plugin follows that page and
adds these rules:

- It reads only `plan.what.md` and `plan.how.md`. It ignores tree files with other names,
  such as `meals.what.md`, and leaves them unchanged. The guide shows how to
  [move their items](../how-to/plan-with-trees.md#move-items-from-an-older-version).
- The panel names the first problem of a tree that it cannot read, with its line number.
  It reports a link to a missing file in the same way.
- It accepts [handwritten lines](file-format.md#handwritten-lines), and writes its own form
  at the next change of that tree.
- It manages `ticket.md` and only the mockups that it links. It refuses a change that would
  overwrite another file in the folder.
- It ignores a `ticket.md` or a mockup that is a symbolic link, and does not overwrite it.
- A ticket below a linked folder reads as missing. The plugin refuses a change that would
  write it, and names the linked folder. The user can still remove the item, which leaves
  the link and its target unchanged. Restoring that item brings it back without a ticket.

### Where a new plan goes

The plugin [finds a plan](file-format.md#find-the-plan) in the workspace folder or above it.
The search follows the folders on disk. A worktree outside the folder of its main checkout
does not find a plan that exists only there.

If there is no plan, the first item creates `plan-trees/`:

- It can go in the workspace folder, or at the top of any repository that contains it. The
  panel offers these folders when there are several.
- The default is the outermost repository. An agent that adds the first item always uses
  the default.
- If a `plan-trees/` holds only tree files with other names, the plugin uses the nearest one.

### Changes from several programs

Only one program at a time changes a plan. The plugin waits up to 10 seconds for the
[lock](file-format.md#change-the-plan). It then stops with the message "Another program is
still changing this plan. Try again later."

A change by another program appears in the panel. If that program adds a record to the
[history](file-format.md#history), the panel shows a mark and offers Undo, as for any agent.
Otherwise the change counts as an edit by hand.

### Interrupted changes

A change can write several files. If a crash or an error interrupts it, the plugin repairs
the plan, at the latest when it next reads the plan. If nobody edited the files since then,
the plugin undoes the whole change.

The plugin never overwrites an edit that someone made in the meantime:

- If the edited file already had the new content, the plugin completes the rest of the
  change. If an agent removed an item in that change, the user can restore it under
  **Removed from here**.
- Otherwise, the plugin undoes the rest of the change.

After a repair around an edit, the panel shows a notice. It names a file in `plan-trees/.local/`
that holds the earlier content of every file in the change:

- `history.kept-completed-<id>.md` after the plugin completed the change.
- `history.kept-undone-<id>.md` after the plugin undid the change.

If the recovery file is damaged, the plugin keeps it as `history.kept-journal-<id>.json`. The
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

The helper agent of an AI search does not get these tools.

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

Marks and change records are not part of the plan. They stay in `plan-trees/.local/`, in a
[format](file-format.md#history) that every program can use. The records contain the earlier
text, tickets, and mockups. They do not identify agents.

- The folder contains its own `.gitignore`, so Git ignores it without a change to yours.
- Only a change that a program records in this copy of the plan creates a mark. A new checkout
  has no marks, and a change that arrives through Git creates none.
- `git clean -fdx` deletes the folder, and so does deleting the worktree that holds the plan.
- The plugin creates the folder with the first change. Looking at a plan creates nothing.
- The plugin refuses to open a plan when Git tracks this folder. After an interruption, the
  plugin writes to the paths that the folder names, so they must come from this computer.

- The plugin always keeps a change or a removal that the user has not looked at.
- It keeps the others for 30 days, and always keeps the latest 200 changes and the latest
  200 removals. After that, the user cannot undo or restore them.
- If the history file is damaged, the plugin keeps it as `history.kept-state-<id>.json` and
  starts a new one. All marks, and all Undo and Restore records, are lost. The trees, tickets,
  and chats stay. The panel shows a notice, which goes away like the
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
- The magnifying glass on the card zooms to the selected section, or to the section that contains
  the selected item. It is absent when the map already shows that section.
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

## Search

A search covers the whole shown tree.

- **While typing:** the panel finds items that contain every word in the text, answer,
  note, or ticket summary. This part sends nothing to a model.
- **After a pause of about a second:** a model looks for items by meaning. The search needs at
  least three characters. It returns up to five items, each with a reason. **Found by AI** shows
  those that are not word matches.

Enter starts the AI search at once. If the user cancels the choice of a model, typing sends
nothing until the panel opens again. Search text that the tab restored starts no AI search.

The map outlines the matches in the current section, and the strip outlines top-level
sections that contain one. Searching does not move the map. Pressing a match selects it,
and zooms only when the match is outside the current section.

If the model does not answer in 60 seconds, the search fails. After any failure, the word
matches stay, with a message and **Try again**. A new question or the close button
discards a pending answer.

## Item chats

Every item has a chat. The tree itself has none.

- The chat is below the card of the selected item, and at the bottom of the ticket tab. Both
  places show the same conversation.
- In a wide Plan panel and in the ticket tab, the chat stays in sight while the rest scrolls.
- The first message starts a background Paseo agent. Its instructions tell it to answer a
  question without a change. For a change, they tell it to update the item, its ticket, and
  everything in both trees that the change affects. It asks first when a request is unclear.
- A chat keeps the instructions that it started with, also after an update of the plugin.
- The panel keeps a first message that the user did not send, until the panel closes.
- Escape does not zoom out while the focus is in the chat.
- The chat stays with the item when the item moves.
- Paseo stores which item a chat belongs to. The files of the plan do not name chats. After
  you move or rename the folder that holds the plan, items start new chats. The earlier
  chats stay in Paseo.
- A line above the chat names the author of the last change to the plan, and states how many
  items it affected. This can be another agent than the one in the chat. **Undo last
  change** takes back that change, which is one `plan_trees_change` call. The plugin tells a
  chat to make one call in each reply, but does not enforce this.
- When an item is removed, the plugin archives its chat after the agent finishes. This
  happens the next time that a panel reads the plan. **Restore** also restores the chat.

## Model setting

The AI search and the item chats use one model for each Paseo host. No model is set at
first. The first AI search or chat message asks for one, and says that plan text goes to
its provider. It continues when the user chooses.

Settings > Plugins > Plan Trees changes the model later. A chat that already started
keeps its model.

The user can choose only models of Claude, Codex, and OpenCode, because the plugin can limit
only these. The list shows other providers, including custom Claude profiles, as not
available.

The plugin needs no API key. It uses the account that the provider already uses in Paseo. If
`ANTHROPIC_API_KEY` is set for the Paseo daemon, Claude uses that key instead of the
subscription.

## What leaves your machine

The plugin itself sends plan text only when the user uses the AI search or an item chat. The
user must choose a model first. After that, each search sends plan text without a question. The receiver is the provider of that model.

| Action | What the plugin sends |
|---|---|
| A pause while typing in the search field, or Enter | The question. For every item in the shown tree: ID, path, text, answer, note, and ticket summary. |
| The first message in a chat | The message. For the item: its tree, path, ID, kind, text, answer, note, done mark, link IDs, and ticket text without mockups. For each linked item in the other tree: ID and text. |
| A later message in the chat | The message. The conversation so far belongs to the same agent. |

- The AI search does not send mockups or the rest of a ticket.
- An agent in a chat can also read both trees, every ticket, and every mockup with its
  tools. Its provider receives what it reads.
- A Codex agent can also read files on the daemon machine. Its provider receives what it
  reads. [Limits of helper and chat agents](#limits-of-helper-and-chat-agents) states more.

Without the AI search and the item chats, the plugin itself sends nothing. Any other agent
that reads the plan, with the tools or from the files, sends what it reads to its own
provider.

## Limits of helper and chat agents

The plugin blocks the provider's own tools with the settings below. It also gives Paseo a
policy that denies every other tool. The AI search gets no tools. A chat gets the three plan
tools.

| Provider | Limit |
|---|---|
| Claude | The plugin turns off Claude's own tools and other MCP servers. A chat is limited to the plan tools even when the user's Claude settings allow Paseo's tools. |
| Codex | It runs in a read-only sandbox without web search. It can still read files on the daemon machine, in a search and in a chat. |
| OpenCode | The plugin denies every tool except the plan tools in a chat. |

If every mode of a provider runs tools without asking, the plugin refuses to use it.

Each AI search starts one helper agent, and the plugin removes it when the search ends.
In Paseo 0.22.4, plugins cannot delete an agent. The plugin then stops and archives the
helper, so its record, which includes the plan text, stays in Paseo. The plugin deletes
the helper on a Paseo version that lets plugins do so. If the plugin stops during a search,
it removes the helper when a panel next reads a plan.

## Other limits

- A step links at most one What item.
- The panel cannot start an agent that builds a step.
- The panel cannot delete a tree. Delete its file and its folder in `plan-trees/tickets/`
  instead.
- The panel does not warn when a ticket is outdated because a related item changed.
- The panel cannot edit the HTML of a mockup. Edit its file, or ask an agent.
- The AI search does not search the full text of tickets.
- The item chats need a Paseo app that can show a chat in a plugin. An older app shows
  **Chat is not available**.
