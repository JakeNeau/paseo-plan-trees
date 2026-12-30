# Trees, files, and agent access

## What tree

An item is one of these kinds:

- **Want:** something the user wants. A want can contain smaller wants.
- **Question:** something the user must look into. A question can sit under any
  item. An answered question stays in the tree with its answer.
- **Not included:** something the user decided against.

A What tree is settled when it has at least one item and no open question. A
question inside a "not included" item does not count.

## How tree

Each item is a step. A step can contain smaller steps.

- A step with smaller steps is done when all of them are done. The user marks
  only the innermost steps.
- A step can link any number of What trees. Each What tree links to at most one
  step in the project.
- A step can wait for any other step in the same How tree. The plugin rejects a link
  that makes steps wait for each other.

Every step has one state:

- **Done:** the step is complete.
- **Waiting:** the step, or a step that contains it, waits for an unfinished step
  or links a What tree that is not settled.
- **Ready:** the user can start the step now.

## Ticket

Every item can have a ticket, which describes its full scope. A ticket is Markdown.
It starts with a brief of at most 250 words:

- **Summary:** what the item is.
- **Background:** the facts that a reader needs who saw neither the chat nor the
  rest of the plan.
- **Effect:** what accepting the item changes, and what stays out.
- **Assumptions:** what the agent decided without asking.

Other headings hold details. The plugin tells agents which details fit each kind of
item. The plugin requires a complete brief only from agents.

A ticket can show two kinds of picture:

- **Mockup:** an HTML page of at most 200,000 characters. A line such as
  `![Empty state](empty.html)` places it. It can be interactive, but it has no
  network access or storage. A ticket has at most 6 mockups.
- **Diagram:** a Mermaid code block.

## Files

Trees are Markdown files in `plans/`, so version control records their history:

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

```markdown
# First release

- [x] Save each person's diet ^p7q8r9
  what: profiles.what.md
- [ ] Check for diet conflicts ^s1t2u3
  what: meals.what.md
  waits: ^p7q8r9
```

- `<name>.what.md` holds a What tree. `<name>.how.md` holds a How tree.
- `^id` identifies an item, so links survive edits. The plugin adds missing IDs
  when it next writes the file.
- `tickets/<name>.<kind>/<id>/ticket.md` holds the ticket of an item. Its mockups are
  in the same folder. Removing an item in the panel removes its ticket and mockups.
- `>` lines hold notes.
- The plugin finds `plans/` in the workspace folder or the nearest folder above
  it, and stops at the home directory. A checkout under `repos/` therefore uses
  its project root's plans. Without existing plans, the plugin creates `plans/`
  in the workspace folder.
- The plugin never writes a file that it cannot read completely. It shows the
  line that it did not understand.

## Agent access

Every Paseo agent gets four tools:

- `plan_trees_read` returns the trees, step states, and open suggestions.
- `plan_trees_ticket` returns one ticket, its mockups, and its revision.
- `plan_trees_create` creates an empty tree. An empty tree records no decision, so
  it needs no approval.
- `plan_trees_change` adds, updates, moves, or removes items, and writes tickets.

An agent must include a ticket with a complete brief when it adds an item. It must
give a reason for any other change, except when it only reports progress.

By default, a change becomes a suggestion. The user accepts it, edits its text and
accepts it, or rejects it. Accepting a suggestion also accepts the suggested items
that it depends on. Rejecting a suggested item also rejects the suggestions that
depend on it.

A suggested ticket names the revision that it replaces. If the ticket changed since
then, the suggestion no longer applies. A suggestion that revises another suggested
ticket depends on it.

Two exceptions apply:

- An agent marks a step done or not done directly, because this reports progress.
  It cannot mark a waiting step done.
- The user can let agents edit freely for 15 minutes, 1 hour, or 4 hours, and can
  stop this early. The permission covers one project and expires by itself.

The rule guides agents but does not contain them. An agent with file access can
still edit the Markdown. When a project has plans, the plugin instructs its agents
to use the tools instead.

Suggestions and the free-edit expiry are not decisions. They stay in
`$PASEO_HOME/plugin-data/plan-trees/`, outside the repository.

## Panel

The "Plan" panel opens as a workspace tab or in the Explorer.

- A wide panel shows both trees side by side. A narrow panel shows one at a time.
- A How step shows its linked What trees and their open question counts. Pressing
  one opens that tree.
- Suggestions appear in place, with Accept, Edit, and Reject.
- A suggested item shows its brief, mockups, and diagrams. **Full ticket** shows the
  details.
- A suggested ticket revision shows the reason, the changed lines, and each changed
  mockup before and after. The plugin computes this comparison.
- **Ticket** opens the ticket of an item in its own tab.
- The user can send a question to the focused chat's message box. The user reviews
  and sends the message.
- The panel reads the files every two seconds, so outside edits appear.

## Limits

- A step links a whole What tree, not a single want.
- A step cannot wait for a step in another How tree.
- The panel cannot start an agent from a step.
- The panel cannot delete a tree. Delete its file and its folder in `plans/tickets/`
  instead.
- The panel does not warn when a ticket is outdated because a related item changed.
- The panel cannot edit the HTML of a mockup. Edit its file, or ask an agent.
