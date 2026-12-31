# Plan with trees in Paseo

Use the Plan panel to work out what you want, and then how to build it. The What
tree holds wants and questions. The How tree holds build steps.

If you used a version with several trees, first
[move your items](#move-items-from-an-older-version).

## Open the panel

1. Open a workspace of the project in Paseo.
2. Press `Ctrl+K` (`Cmd+K` on macOS), and choose **Open plan**.

To keep a chat beside the plan, open the Explorer with `Ctrl+E`. Then choose
**Plan** from its **+** menu.

## Choose where a new plan goes

When your repository is inside another repository, the plan can go in either one. The
outer one suits a plan that you do not want to commit with the code. If the panel shows
**Where to keep the plan**, choose a folder before you add the first item.

An agent that adds the first item uses the outermost repository. To choose another
folder, add the first item yourself. To move a plan later, move its `plan-trees/` folder.

## Work out what you want

1. Choose **What I want** at the top of the panel.
2. Choose **Add the first item**, or **Add item** in a tree that has items.
3. Type a want, and choose **Add**. An item that ends with `?` becomes a question.
4. To add smaller items, select an item, and choose **Edit** > **Add an item inside**.
5. When you know the answer to a question, select it, and choose **Edit** > **Answer**.

**Edit** also changes the wording, the note, the kind, and the place of an item.

**Delete** removes an item, everything inside it, and every ticket in it. The panel
cannot restore what you delete yourself, so commit `plan-trees/` first if you may need it.

## Work out how to build it

1. Choose **How to build it**.
2. Choose **Add the first step** or **Add step**, and add the steps.
3. Select a step, and choose **Edit** > **Delivers** to link the What item that it delivers.
4. Choose **Edit** > **Waits for** when a step needs other steps first.

| Icon | State | Meaning |
|---|---|---|
| Circle with a play sign | Ready | You can start the step. |
| Hourglass | Waiting | The step must wait. Select it to see the reason. |
| Circle with a check | Done | The step is complete. |

In the list, press the icon of an innermost step to mark it done. A step with
smaller steps is done when all of them are.

## Find your way in the map

The top block of the map is the current section. Each row below it is one level
deeper.

- Press a block to select the item and read its card.
- Press a selected section again to zoom into it. The magnifying glass at the top of its card
  does the same.
- Press Escape or choose **Up one level** to zoom out. Choose **Top** to see the whole tree.
- Press a block that shows only a number to reach items that are too narrow to draw.
- Press an item under **Delivers** or **Built by** to go to it in the other tree.

## Search the tree

1. Type words in the search field. The panel lists the matches and outlines them in the map.
2. If no word fits, describe the item. When you stop typing, a model also searches by meaning.
3. If the panel asks, choose a model of Claude, Codex, or OpenCode. The search then starts.
4. Press a match to select it.

Its matches appear under **Found by AI**. To search without a model, choose **Cancel** when
the panel asks for one.

The AI search sends text from the whole shown tree to the provider of the model. The
[reference](../reference/plan-trees.md#what-leaves-your-machine) lists what it sends.

## Ask about an item, or change it, in its chat

1. Select an item. Its chat is below the card. An open ticket shows the same chat at the bottom.
2. Type a question or a change, and press the send button.
3. If the panel asks, choose a model of Claude, Codex, or OpenCode. The chat then starts.
4. If the agent asks something, answer it.

The agent answers a question without a change to the plan. For a change, it updates the
item, its ticket, and everything in both trees that the change affects.

**Undo last change** takes back the last change that any agent made to the plan. The line
beside it names the author. One reply can make several changes.

To use a chat that is already open instead, keep the panel in the Explorer beside
it. Select a question, and choose **Edit** > **Ask in the open chat**. This puts a
message in the message box of the chat, and you decide whether to send it.

## Change the model

1. Open Settings > Plugins > Plan Trees in Paseo.
2. Under **AI model**, choose a model.

A chat that already started keeps its model. You cannot choose a model that the plugin
cannot limit to the plan tools. The list states this under the name of the provider.

You need no API key. The plugin uses the account that the provider already uses in Paseo.
If `ANTHROPIC_API_KEY` is set for the Paseo daemon, Claude uses that key instead of your
subscription.

## Look at what agents changed

Changes by agents apply at once. A dot marks an item that an agent added or changed.
A ring marks an item that contains such items.

1. Choose **Show next** to go to the next marked item. The dot goes away while its card is in sight.
2. Read **Last change** on the card. It states what changed and why.
3. If you disagree, choose **Undo this change**.
4. If an agent removed something, choose **Restore** under **Removed from here**.

**Mark all as looked at** removes every dot in both trees.

A change keeps its dot while you work in another tab or another app. If you leave the
computer with Paseo in front, the panel counts the open card as looked at.

The panel does not mark an edit that someone makes directly in a file. Use version
control to review those edits.

## Recover from a problem

- **Not saved:** the panel could not save your text and states why. Your text stays in the
  editor, so correct the problem and save again.
- **You have unsaved text:** you closed an editor before you saved. Choose **Continue** to
  go back to the text, or **Discard** to drop it. Closing the panel loses the text.
- **The ticket changed while you edited it:** choose **Replace it with my text** to
  overwrite the other change, or copy your text and choose **Discard**.
- **The plan may be out of date:** the panel cannot reach the plan. It tries again every
  two seconds.
- **Another program is still changing this plan:** wait a moment, and try again.
- **A change to the plan was interrupted:** Paseo stopped during a change, and someone edited
  a plan file before the plugin could repair it. The edit stays. Check both trees. The message
  names a file with the earlier content, so you can copy back what you miss.
- **The plan file cannot be read:** correct the line that the message names. If the plan file
  is a link, make sure that its target exists.
- **The marks and Undo records of this plan were lost:** the history file was
  damaged. The trees, tickets, and chats are not affected. The message names the old file.

## Describe an item in a ticket

A ticket holds the full scope of an item, with mockups and diagrams.

1. Select an item, and choose **Add ticket** or **View ticket**. The ticket opens in its own tab.
2. Choose **Write ticket** or **Edit** to write it yourself.
3. To let an agent write or change the ticket, use the chat at the bottom of the tab.
4. To use another chat that is already open, choose **Ask in the open chat**.

**Ask in the open chat** needs a focused chat, so keep the ticket in the Explorer
beside it.

## Edit the files

The What tree is `plan-trees/plan.what.md`, and the How tree is `plan-trees/plan.how.md`.
Commit the `plan-trees/` folder to the repository that contains it. The plugin does not
commit it for you. Git ignores `plan-trees/.local/`, which holds your marks and Undo records.

Keep each `^id` when you edit a file by hand, because links and tickets use it. The
panel names the problem when it cannot read a file, and leaves that file unchanged.

To delete a tree, delete its file and its folder in `plan-trees/tickets/`.

[File format](../reference/file-format.md) describes the files, also for other programs.

## Move items from an older version

Older versions used a folder named `plans/`, which the plugin no longer reads. If it already
holds `plan.what.md` or `plan.how.md`, rename the folder to `plan-trees/`. You are then done.

The oldest versions kept several trees, such as `meals.what.md` and `release.how.md`. The
plugin now reads only `plan.what.md` and `plan.how.md`. It ignores the other tree
files and leaves them unchanged, so their items do not appear until you move them.

The plugin discards suggestions that were still open in the older version. You cannot
recover them in the panel.

1. Commit or copy the `plans/` folder, and rename it to `plan-trees/`.
2. Create `plan-trees/plan.what.md` with the first line `# What I want`, unless it exists.
3. Create `plan-trees/plan.how.md` with the first line `# How to build it`, unless it exists.
4. In `plan.what.md`, add one want for each old What tree, such as `- Plan meals ^meals`.
5. Copy the items of that tree below the want, and indent every line by two more spaces.
6. Copy the items of the old How trees into `plan.how.md` in the same way.
7. In `plan.how.md`, replace each file name after `what:` with the ID of an item.
8. Make sure that no ID occurs twice in one file.
9. Move each ticket folder, as described below.
10. Open the panel. If it names a problem in a file, correct that line.

A link must name an item. For example, a step that delivered the whole meals tree now
links the want from step 4:

```diff
 - [ ] Check for diet conflicts ^s1t2u3
-  what: meals.what.md
+  what: ^meals
   waits: ^p7q8r9
```

A step can link only one item. If a step linked several trees, link an item that
contains them all, or divide the step. The panel cannot read a file that contains an old
link or a second link.

If you change an ID, also change the `waits:` lines that name it and the name of its
ticket folder.

Ticket folders keep their ID but move to the folder of the new tree:

| Old folder | New folder |
|---|---|
| `plan-trees/tickets/meals.what/a1b2c3/` | `plan-trees/tickets/plan.what/a1b2c3/` |
| `plan-trees/tickets/release.how/s1t2u3/` | `plan-trees/tickets/plan.how/s1t2u3/` |

After you check the result in the panel, you can delete the old files.
