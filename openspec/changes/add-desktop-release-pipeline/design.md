# Design: Xinmo Desktop release delivery

## Build gates

The regular macOS CI job runs `cargo fmt`, `cargo test`, and `cargo build` against the checked-in Tauri manifest. The release job additionally runs the shared TypeScript checks and invokes the repository's `desktop:build` script so local and hosted builds use the same entry point.

## Artifacts

Tauri produces the macOS application and DMG under `src-tauri/target/release/bundle/`. The workflow archives the `.app` with `ditto --sequesterRsrc --keepParent` before upload so executable permissions, resource forks, and bundle metadata survive artifact transport. Tagged builds attach the DMG to the GitHub release; manual builds remain downloadable workflow artifacts.

## Signing boundary

Apple signing material is accepted only through GitHub Actions secrets. When a base64 P12 certificate is present, the workflow imports it into the ephemeral runner keychain and exposes the signing identity and notarization variables only to the build step. Without those secrets, artifacts are suitable for internal verification but are not represented as Gatekeeper-ready public releases.

## Local verification

The macOS release path was exercised through a real Tauri release build. The resulting application was verified with strict deep code-signature checks, packaged into a DMG, checksum-verified, mounted read-only, and verified again from inside the mounted image.
