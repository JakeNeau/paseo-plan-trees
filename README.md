# Plan Trees

Plan Trees is a [Paseo](https://paseo.sh) plugin. You and your agents work out
what you want, and how to build it, in linked trees. The trees are Markdown
files in your project.

- [Plan with trees](docs/how-to/plan-with-trees.md) shows how to use the panel.
- [Trees, files, and agent access](docs/reference/plan-trees.md) states the exact
  rules.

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

`nix develop` supplies Node.js. Without Nix, use Node.js 22.6 or later.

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
| `shared/contract.ts` | Schemas and RPC contracts |
| `server/markdown.ts` | Reads and writes tree files |
| `shared/ticket.ts` | Ticket schemas, and how a ticket divides into sections |
| `server/tickets.ts` | Reads, checks, and writes ticket files |
| `server/proposals.ts` | States what an agent must explain |
| `server/operations.ts` | Applies one validated change to a project |
| `server/status.ts` | Computes step states and settled What trees |
| `server/suggestions.ts` | Applies the approval rule, accepts, and rejects |
| `server/store.ts` | Finds `plans/`, serializes writes, and keeps private state |
| `server/tools.ts` | Defines the agent tools |
| `client/` | Draws the panel |

## License

You may use Plan Trees under either of these licenses, at your option:

- [MIT](LICENSE-MIT)
- [Apache License 2.0](LICENSE-APACHE)

Unless you state otherwise, any contribution that you submit for inclusion is
dual licensed as above, without additional terms, as the Apache-2.0 license
defines "contribution".
