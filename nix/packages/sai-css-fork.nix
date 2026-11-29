{ pkgs }:

# Builds `dist/` for the `@solid/community-server` fork pinned in the workspace
# lockfile. The fork does not commit `dist/` and npm skips its `prepare` script
# inside the dependency cache, so the runtime derivation injects this output
# into `node_modules/@solid/community-server/dist` before building components.

let
  rev = "ed9224991944483b218e8a426d12142d9c5557d3";
  version = "8.0.0-alpha.3";
in
pkgs.buildNpmPackage {
  pname = "community-solid-server-dist";
  inherit version;

  src = pkgs.fetchFromGitHub {
    owner = "elf-pavlik";
    repo = "CommunitySolidServer";
    inherit rev;
    hash = "sha256-ivm6wb9ozvHR+2Plbq9XlGd+FCUSq3UqM+xmhHirmJY=";
  };

  nodejs = pkgs.nodejs_26;

  npmDepsHash = "sha256-bOu1fi+375kfi9FyLaHwwAqKZCOj55YC//8yU4vxv1k=";
  makeCacheWritable = true;

  # `npm run build` = `tsc` + `componentsjs-generator`; only `dist/` is needed.
  dontNpmInstall = true;
  installPhase = ''
    runHook preInstall
    mkdir -p $out
    cp -r dist $out/
    runHook postInstall
  '';

  meta = with pkgs.lib; {
    description = "Compiled dist of the CommunitySolidServer lws-sai fork";
    license = licenses.mit;
  };
}
