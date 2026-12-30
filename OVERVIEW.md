Plan Trees adds a Plan panel where you and your agents plan a task as linked trees.

A What tree holds what you want and the questions that you must answer first. A How tree holds build steps. A step can link What trees and wait for other steps, so the panel shows which steps you can start now.

## How agents take part

Each Paseo agent gets tools that read the trees, create an empty tree, and change items. A change from an agent appears as a suggestion that you accept, edit, or reject. An agent can mark a ready step done without approval. You can also let agents edit freely for 15 minutes, 1 hour, or 4 hours.

In a project that has plans, the plugin adds a short instruction to each agent's system prompt. The instruction tells the agent to use these tools.

## Data

The trees are Markdown files in the `plans/` folder of your project, so version control can record them. Suggestions and the free-edit expiry stay in the Paseo home folder on the daemon machine. The plugin sends nothing to an outside service itself. An agent that reads a tree sends its content to that agent's model provider.

## Limits

The approval rule guides agents but does not contain them. An agent with file access can still edit the Markdown files.

The plugin requires Paseo 0.22.0 or later. It needs no account or setup.
