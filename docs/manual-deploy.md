# Manual deploy

Deploy the board by hand to Cloudflare. Automation
(`ou-9s6.8`) repeats this on merge to `main`; this guide is
for the first deploy and for recovery.

## Prerequisites

- Node 22+, `podman`, and a Cloudflare account on the
  Workers Paid plan (Containers).
- The custom domain's nameservers point at Cloudflare.
- A GitHub OAuth app (Settings → Developer settings →
  OAuth Apps) with callback
  `https://<team>.cloudflareaccess.com/cdn-cgi/access/callback`.

## 1. Base image

Publish the `bd` base image to GHCR (umbrella checkout):

```sh
scripts/publish-beads-base.sh --dry-run
GHCR_TOKEN=<write:packages token> GHCR_USER=<token owner> scripts/publish-beads-base.sh
```

Make the package public: GitHub → Packages →
`board-beads-base` → Package settings → Change visibility.

## 2. Access app

Zero Trust → Access controls → Applications → Create new
application → Self-hosted, public hostname = the domain.
Add GitHub as a login method first (Integrations → Identity
providers → GitHub, with the OAuth app's Client ID and
secret). Policy: Allow, Include → GitHub organization
`ouroboric-dev`. Note the app's audience tag.

Then make the board public and keep only sign-in protected.
In the application, go to Destinations → Manage public paths
and add, one per line:

```text
/
/epics
/epics/*
/graph
/needs-you
/issue/*
/assets/*
/fonts/*
/logo/*
/api/*
```

Access policies cannot tell a read from a write on the same
path, so `/api/*` is public too; the Worker refuses or
redirects unsigned writes itself. `/__signin` is deliberately
left out: unsigned writes redirect there, Access challenges
the browser, and the Worker bounces a signed-in visitor back
to `/`.

## 3. Configure

From the `products/freyja` checkout:

```sh
cd ui-react && npm ci && npm run build && cd ..
cp wrangler.toml.example wrangler.toml
```

Edit `wrangler.toml` (gitignored): `TEAM_DOMAIN`, `AUDIENCE`
(from step 2), `BOARD_ACTORS` (email → public name), and
`build_vars.BASE` = the GHCR ref from step 1. The
`[[routes]]` entry attaches the `ouroboric.dev` custom
domain on deploy, so no dashboard step is needed.

## 4. Secrets

```sh
npx wrangler@4 login
npx wrangler@4 secret put BOARD_REMOTE
base64 -w0 $HOME/.dolt/creds/*.jwk | npx wrangler@4 secret put DOLT_CRED_JWK
```

## 5. Deploy

Podman needs a shim for wrangler's build (see
`scripts/docker-shim.sh`): install it once, then deploy
through it:

```sh
mkdir -p /tmp/cf-shim
cp scripts/docker-shim.sh /tmp/cf-shim/docker
chmod +x /tmp/cf-shim/docker
PATH=/tmp/cf-shim:$PATH npx wrangler@4 deploy
```

## 6. Verify

- Guest: the board loads read-only; `/api/issues` returns
  issues without signing in.
- Signed in via Access: a write succeeds.
- Unsigned write: redirects to `/__signin` (302), never a
  write; an assertion that fails verification is refused
  (401).

Record the steps taken in tracker item `ou-9s6.3`, without
secrets.
