{
  description = "Plan Trees, a Paseo plugin for planning in linked What and How trees";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

  outputs =
    { self, nixpkgs }:
    let
      inherit (nixpkgs) lib;
      forAllSystems =
        perSystem:
        lib.genAttrs [
          "aarch64-darwin"
          "aarch64-linux"
          "x86_64-linux"
        ] (system: perSystem nixpkgs.legacyPackages.${system});

      # Modules that Paseo supplies to a plugin at runtime.
      hostModules = [
        "@getpaseo/plugin"
        "@tanstack/react-query"
        "react"
        "react-native"
        "zod"
      ];

      mkPlugin =
        pkgs:
        pkgs.runCommand "paseo-plan-trees"
          {
            nativeBuildInputs = [ pkgs.esbuild ];
            meta = {
              description = "Paseo plugin for planning in linked What and How trees";
              homepage = "https://github.com/JakeNeau/paseo-plan-trees";
              license = [
                lib.licenses.mit
                lib.licenses.asl20
              ];
            };
          }
          ''
            bundle() {
              esbuild "${self}/$1" --bundle --format=esm --jsx=automatic --outfile="$out/$1" \
                ${lib.escapeShellArgs (map (name: "--external:${name}") hostModules)} "''${@:2}"
            }
            bundle index.client.tsx --platform=neutral
            bundle index.server.ts --platform=node
            cp ${self}/{LICENSE-APACHE,LICENSE-MIT,OVERVIEW.md,package.json,paseo-plugin.json} "$out"
          '';

      mkSourceCheck =
        pkgs:
        pkgs.runCommand "paseo-plan-trees-source"
          {
            nativeBuildInputs = [
              pkgs.git
              pkgs.nodejs
            ];
          }
          ''
            cp -R ${self} source
            chmod u+w source
            cd source
            ln -s ${
              pkgs.importNpmLock.buildNodeModules {
                npmRoot = self;
                inherit (pkgs) nodejs;
              }
            }/node_modules node_modules
            npm run typecheck
            npm test
            touch "$out"
          '';
    in
    {
      packages = forAllSystems (pkgs: {
        default = mkPlugin pkgs;
      });

      checks = forAllSystems (pkgs: {
        package = mkPlugin pkgs;
        source = mkSourceCheck pkgs;
      });

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell { packages = [ pkgs.nodejs ]; };
      });

      formatter = forAllSystems (pkgs: pkgs.nixfmt-tree);
    };
}
