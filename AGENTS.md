# AGENTS.md: Freyja

Freyja is the public tracker board: a React UI, a Cloudflare
Worker and a bridge Container over the DoltHub tracker. This
repo is a submodule of the Ouroboric umbrella at
`products/freyja`; the umbrella's `AGENTS.md` invariants bind
here too (humans steer, failing test first, never merge, push
through the bot only, no secrets in committed files).

## Layout

- `ui-react/` — the React UI (Vite). Tests: `npm run test`
  from `ui-react/`; build: `npm run build`.
- `worker/` — the Cloudflare Worker (`worker/src/index.ts`,
  `worker/src/container.ts`). Tests: `node --test
  worker/test/access.test.ts`.
- `container/` — the bridge (`container/src/server.mjs`).
  Tests: `node --test container/test/bridge.test.mjs`.
- `wrangler.toml.example` — placeholder Worker config. Copy to
  `wrangler.toml` (gitignored, never commit real values).
- `api-contract.md` — the seven routes. Do not rename routes
  or fields without updating it.

## Checks

Run before opening a pull request:

```sh
node --test worker/test/access.test.ts container/test/bridge.test.mjs
cd ui-react && npm ci && npm run test && npm run build
```

CI runs the same tests (`.github/workflows/test.yml`) and the
base lint checks (`.github/workflows/lint.yml`).

## Tokens and fonts

Design tokens come only from the umbrella's
`scripts/tokens-copy.sh`; fonts are self-hosted in
`ui-react/public/fonts/`. Icons are Lucide.

## Deploy

By hand from this repo's root, following the README deploy
outline. The `bd` base image is published by the umbrella's
`scripts/publish-beads-base.sh` to GHCR — never build it
locally for a deploy. Merging to `main` deploys through
`.github/workflows/deploy.yml` once `ou-9s6.8` lands.

## Tracker and pull requests

Tasks live in the company's Beads tracker under epic
`ou-hez` (umbrella `scripts/beads.sh`). File or claim an item
before changing code, put its id in the pull request title,
mark `review` when the pull request opens, and close it with
`--reason` and the pull request link after the merge. Push
with `scripts/as-bot.sh freyja git push …` and open pull
requests with `scripts/pr-open.sh freyja …` from the umbrella
checkout. Never merge or approve a pull request.
