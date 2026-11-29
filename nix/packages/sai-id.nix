{ pkgs }:

let
  version = (builtins.fromJSON (builtins.readFile ../../services/id/package.json)).version;

  # `services/id` depends on `packages/utils` through `file:../../packages/utils`
  # and installs it with `install-links=true` (see `services/id/.npmrc`), so the
  # build source has to provide both at their workspace-relative paths.
  clean = path: pkgs.lib.cleanSourceWith {
    src = path;
    filter = p: type:
      pkgs.lib.cleanSourceFilter p type
      && !(builtins.elem (baseNameOf p) [ "dist" "node_modules" ".turbo" ])
      && !(pkgs.lib.hasSuffix ".tsbuildinfo" (toString p));
  };

  src = pkgs.runCommand "sai-id-src.tar.gz" {
    nativeBuildInputs = [ pkgs.gnutar pkgs.gzip ];
  } ''
    mkdir -p $TMPDIR/services $TMPDIR/packages
    cp -r ${clean ../../services/id} $TMPDIR/services/id
    cp -r ${clean ../../packages/utils} $TMPDIR/packages/utils
    chmod -R u+w $TMPDIR
    tar -C $TMPDIR -czf $out services packages
  '';
in
pkgs.buildNpmPackage {
  pname = "sai-id";
  inherit version src;

  sourceRoot = "services/id";

  nodejs = pkgs.nodejs_26;

  npmDepsHash = "sha256-oPUfJJRjpOEWG8udGPxxF/9UsHN4F/BxpOkUU0rluYA=";
  makeCacheWritable = true;

  dontNpmBuild = true;

  nativeBuildInputs = [ pkgs.makeWrapper ];

  installPhase = ''
    mkdir -p $out/app
    cp -r node_modules *.ts package.json $out/app/

    # The interop packages are published as TypeScript source, and Node 26
    # refuses to strip .ts files inside node_modules. Keep the workspace source
    # outside node_modules so Node can load (and strip) it. The package's own
    # dependencies stay in `node_modules`, where Node resolves them from the
    # real path of this copied source.
    mkdir -p $out/app/packages
    cp -r ${clean ../../packages/utils} $out/app/packages/sai-utils
    rm -rf $out/app/node_modules/@hackers4peace/sai-utils
    ln -s ../../packages/sai-utils $out/app/node_modules/@hackers4peace/sai-utils

    makeWrapper ${pkgs.nodejs_26}/bin/node $out/bin/sai-id \
      --add-flags "http.ts" \
      --chdir "$out/app"
  '';

  meta = with pkgs.lib; {
    description = "serves WebID, soon CID";
    license = licenses.mit;
  };
}
