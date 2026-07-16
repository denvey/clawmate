# Proposal: Add Xinmo Desktop release delivery

## Motivation

Xinmo Desktop had source-level and native compilation coverage, but no repository-owned path that proved a macOS application bundle and DMG could be produced and retained. A desktop product is not operationally deliverable until build artifacts can be generated consistently outside a developer workstation.

## Scope

- Strengthen macOS CI with Rust formatting, tests, and a native build.
- Add a manual and `desktop-v*` tag-triggered release workflow.
- Upload a DMG and a metadata-preserving ZIP of the macOS application.
- Support optional Apple Developer signing and notarization secrets without committing credentials.
- Document the internal-build boundary when signing credentials are absent.

## Non-goals

- Purchasing or provisioning an Apple Developer account.
- Storing certificates, passwords, or notarization credentials in the repository.
- Replacing Tauri's native bundling implementation.
