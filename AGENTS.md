# AGENTS.md

## Project Overview

ClawMate is an OpenClaw companion plugin distributed via the npm package `@clawmate/clawmate`.

## NAS OpenClaw Deployment

The user's permanent NAS deployment target is:

- SSH: `admin@192.168.1.14`
- Verified ED25519 host fingerprint: `SHA256:ooHvGDdUjdqXqKPmNScHrl8bLdFcJAaEi5SSNeMoxYU`
- Docker container: `openclaw`
- Compose project: `/home/admin/apps/openclaw/docker-compose.yml`
- Host config mount: `/home/admin/apps/openclaw/config` → `/root/.openclaw`
- Installed plugin: `/root/.openclaw/plugins/clawmate-companion`
- Backup directory: `/home/admin/apps/openclaw/backups`

Use this LAN SSH target directly for future NAS deployment and inspection work; do not ask the user for the host again unless the connection fails or the verified host identity changes. Keep SSH host-key checking enabled and never bypass a mismatch with `StrictHostKeyChecking=no`.

The Gateway token is currently present in the container command line. Never print the full process command, token, environment, or unredacted configuration. Restart with `docker restart -t 30 openclaw`, allow roughly 70–90 seconds for startup, and require `docker inspect` to report `running` and `healthy` before declaring deployment successful.

## Common Commands

### Install
```bash
npx @clawmate/clawmate
```

Notes:
- This is the official npm install path.
- It uses the same installer flow as the earlier `npx github:BytePioneer-AI/clawmate` command, but pulls from published npm releases.
- Re-running it prompts before reinstalling/updating existing ClawMate config; it does not overwrite silently.

### Local Development
```bash
npm install
npm run clawmate:setup
npm run clawmate:plugin:check
```

### Release
```bash
# Bug fix release: x.y.z -> x.y.(z+1)
npm run release:patch

# Feature release: x.y.z -> x.(y+1).0
npm run release:minor

# Breaking release: x.y.z -> (x+1).0.0
npm run release:major

# Publish a specific version
npm run release -- 0.1.1 --publish

# Preview next patch version without changing files
npm run release -- patch --dry-run
```

The release script syncs versions across:

- `package.json`
- `packages/clawmate-companion/package.json`
- `packages/clawmate-companion/openclaw.plugin.json`

Then it runs:

- `npm install --package-lock-only`
- `npm run clawmate:plugin:check`
- `npm pack --dry-run`
- `npm publish --access public` (when `--publish` is used)
