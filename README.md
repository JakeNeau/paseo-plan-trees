# Plan Trees

Plan Trees is a [Paseo](https://paseo.sh) plugin. You and your agents work out
what you want, and how to build it, in two linked trees. The trees are Markdown
files in your project.

- [Plan with trees](docs/how-to/plan-with-trees.md) shows how to use the panel.
- [File format](docs/reference/file-format.md) defines the files, so that other programs
  can use the same plan.
- [Trees and agent access](docs/reference/plan-trees.md) states the exact
  rules, including what the plugin sends to a model provider.

If you used a version with several trees,
[move your items by hand](docs/how-to/plan-with-trees.md#move-items-from-an-older-version).

## Install

Paseo plugins are trusted code that runs without a sandbox. Read the source
before you install one. Plan Trees requires Paseo 0.22.0 or later.

```sh
paseo plugin install github:JakeNeau/paseo-plan-trees
```

### With Nix

The flake's default package is a folder that contains the bundled plugin. It
supports `aarch64-darwin`, `aarch64-linux`, and `x86_64-linux`.

Add the input:

```nix
inputs.paseo-plan-trees = {
  url = "github:JakeNeau/paseo-plan-trees";
  inputs.nixpkgs.follows = "nixpkgs";
};
```

Link the package to a stable path with Home Manager:

```nix
xdg.dataFile."paseo/plugins/plan-trees".source =
  inputs.paseo-plan-trees.packages.${pkgs.stdenv.hostPlatform.system}.default;
```

After you activate the home, install that path once:

```sh
paseo plugin install ~/.local/share/paseo/plugins/plan-trees
```

After an update, run `paseo plugin reload plan-trees`.

A configuration that bundles plugins itself can set `flake = false` on the input
and use the source.

## Develop

`nix develop` supplies Node.js. Without Nix, use Node.js 22.13 or later.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
nix flake check
```

`nix flake check` runs the type check and the tests, and it builds the package.

To try a change, install the checkout by its absolute path. After each edit, run
`paseo plugin reload plan-trees`.

| Path | Responsibility |
|---|---|
| `shared/contract.ts` | Schemas and RPC contracts of the plan |
| `shared/ticket.ts` | Ticket schemas, and how a ticket divides into sections |
| `shared/ai.ts` | RPC contracts of the AI search and the item chats |
| `shared/settings.ts` | The model setting, and which providers it allows |
| `server/markdown.ts` | Reads and writes tree files |
| `server/tickets.ts` | Reads, checks, and writes ticket files |
| `server/files.ts` | Reads, caches, and writes single files, and creates IDs |
| `server/transaction.ts` | Changes several files together, and completes or undoes an interrupted change |
| `server/lock.ts` | Lets only one process change a plan at a time |
| `server/notices.ts` | Finds, dismisses, and deletes the kept files behind the notices |
| `server/node-sqlite.d.ts` | Declares the part of `node:sqlite` that the lock uses |
| `server/operations.ts` | Applies one validated change to the trees |
| `server/proposals.ts` | States what an agent must explain, and which steps it cannot finish |
| `server/status.ts` | Computes step states and open questions |
| `server/history.ts` | Records changes by agents, marks, removed items, and chats |
| `server/reversal.ts` | Computes what Undo restores, or why it cannot |
| `server/summary.ts` | Describes a change in sentences |
| `server/places.ts` | Finds the plan of a workspace, and the folders that a new plan can go in |
| `server/local-folder.ts` | Creates `plan-trees/.local/`, and refuses one that Git tracks |
| `server/store.ts` | Serializes reads and writes, and keeps private state |
| `server/tools.ts` | Defines the agent tools and the instruction for agents |
| `server/ai-search.ts` | Runs the AI search, and limits the agents that the plugin starts |
| `server/chat.ts` | Starts, archives, and restores the item chats |
| `client/plan-panel.tsx` | Draws the Plan panel from the map, card, list, search, and chat |
| `client/map-layout.ts` | Computes the blocks of the map |
| `client/tree-index.ts` | Answers questions about one tree, such as states and word matches |
| `client/marks.ts` | Finds the items that the user has not looked at |
| `client/matches.ts` | Joins the word matches and the matches of the model |
| `client/attention.ts` | Decides whether the user looks at a changed item |
| `client/use-app-in-front.ts` | Tells whether Paseo is on screen and has the focus |
| `client/web.ts` | Holds all code that uses browser globals |
| `client/drafts.ts` | Keeps text that the user has not saved |
| `client/new-plan-place.tsx` | Lets the user choose the folder of a new plan |
| `client/plan-notices.tsx` | Draws the messages about the whole plan |
| `client/absence.ts` | Finds out why a ticket's item is not in the tree |
| `client/error-text.ts` | Decides which error messages the user sees |
| `client/ticket-panel.tsx` | Draws the Ticket tab |
| `client/settings-screen.tsx` | Draws the model setting |
| Other files in `client/` | Draw or support the parts of these screens |
| `tests/recovery.test.ts` | Tests interrupted changes, damaged files, and how long records stay |
| `tests/places.test.ts` | Tests which plan a workspace uses, and where a new one can go |
| `tests/local-folder.test.ts` | Tests that the local files stay out of Git, and that other programs can share a plan |
| `tests/other-process.ts` | Runs a second process for the lock tests |
| Other files in `tests/` | Test the trees, tickets, store, AI features, map, marks, and client text |

## License

You may use Plan Trees under either of these licenses, at your option:

- [MIT](LICENSE-MIT)
- [Apache License 2.0](LICENSE-APACHE)

Unless you state otherwise, any contribution that you submit for inclusion is
dual licensed as above, without additional terms, as the Apache-2.0 license
defines "contribution".
