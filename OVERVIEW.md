Plan Trees adds a Plan panel where you and your agents plan a project in two linked trees.

The What tree holds what you want and the questions that you must answer first. The How tree holds build steps. A step can deliver one What item and wait for other steps, so the panel shows which steps you can start now.

## The panel

The panel shows one tree at a time as a map that you can zoom, with a list below it. Colors and icons show open questions, answers, and steps that are ready, waiting, or done. A search finds items by their words. When you stop typing, a model also finds items that fit a description.

Each item can have a ticket that describes its full scope. A ticket can contain interactive HTML mockups and Mermaid diagrams. Mockups run in an isolated frame without network access.

## How agents take part

Each Paseo agent gets tools that read the trees and tickets, and that add, change, move, or remove items. A change applies at once. The panel marks each changed item with a dot until you look at its card, which shows the reason for the change. You can undo a change or restore a removed item. If you edited the same content later, the panel does not offer Undo.

Each item also has a chat, below its card and in its ticket. The agent in the chat answers questions about the item. It can also change the item, its ticket, and everything in both trees that the change affects.

In a project that has plans, the plugin adds a short instruction to each agent's system prompt. The instruction tells the agent to use these tools.

## Setup

The plugin requires Paseo 0.22.0 or later. It needs no account of its own.

The AI search and the item chats need Claude, Codex, or OpenCode to be ready in Paseo. The plugin asks you to choose a model before it first uses one. You can change the model in Settings > Plugins > Plan Trees.

The plugin needs no API key. It uses the account that the provider already uses in Paseo. If `ANTHROPIC_API_KEY` is set for the Paseo daemon, Claude uses that key instead of your subscription.

## Data

The trees and tickets are Markdown files, and the mockups are HTML files, in a `plan-trees/` folder. The folder can be in the repository of your workspace, or in a repository that contains it. Version control can record them, and other programs can use them without Paseo. Marks, change records, and recovery copies stay in `plan-trees/.local/`, which Git ignores. Paseo stores the chats, and which item each one belongs to. A new checkout therefore starts without marks.

The plugin itself sends plan text only in these cases:

- **The AI search** runs each time you stop typing in the search field. It sends your question to the provider of the chosen model. It also sends the text, path, answer, note, and ticket summary of every item in the shown tree.
- **Item chats** send your messages to the provider of the chosen model. The first message also sends the item, its path, its ticket text, and the text of linked items. The agent can then read both trees, every ticket, and every mockup, and its provider receives what it reads.

Without the AI search and the item chats, the plugin itself sends nothing. Any other agent that reads the plan sends what it reads to its own provider.

## Limits

- An agent with file access can edit the Markdown files directly. The panel shows such an edit but does not mark it.
- With Claude and OpenCode, the AI search gets no tools, and a chat gets only the plan tools.
- Codex runs read-only, but it can still read files on the daemon machine and send their content to its provider.
- The plugin cannot limit other providers in this way, so you cannot choose their models. This includes custom Claude profiles.
- The AI search starts a helper agent for each search. Paseo 0.22.4 lets the plugin stop and archive this agent, but not delete it. Its record, which includes the plan text, stays in Paseo.
