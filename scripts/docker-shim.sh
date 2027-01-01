#!/usr/bin/env bash
# Local-only docker shim for wrangler deploys on Podman hosts.
# Install once: mkdir -p /tmp/cf-shim && cp scripts/docker-shim.sh
# /tmp/cf-shim/docker && chmod +x /tmp/cf-shim/docker, then deploy
# with PATH=/tmp/cf-shim:$PATH. Fixes:
#  - podman 6.2.1 rejects the --provenance flag wrangler passes
#  - podman cannot read a Containerfile from /dev/stdin under
#    wrangler's detached child, so capture stdin to a temp file.
# Podman pushes an OCI index; Cloudflare's managed registry
# only serves the child manifest, so the index digest is
# "manifest unknown" there. Force Docker format for builds,
# and drop unpullable registry digests from `docker image
# inspect` output (see the filter below).
is_build=0
for a in "$@"; do [ "$a" = "build" ] && is_build=1; done
args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --provenance=*) shift ;;
    --provenance) shift ;;
    -f|--file)
      flag="$1"; shift
      if [ "$1" = "-" ]; then
        tmp=$(mktemp /tmp/cf-dockerfile.XXXXXX)
        cat > "$tmp"
        args+=("$flag" "$tmp")
        shift
      else
        args+=("$flag" "$1")
        shift
      fi
      ;;
    --file=-)
      tmp=$(mktemp /tmp/cf-dockerfile.XXXXXX)
      cat > "$tmp"
      args+=("--file=$tmp")
      shift
      ;;
    *)
      args+=("$1"); shift
      if [ "$is_build" -eq 1 ] && [ "${#args[@]}" -eq 1 ] && [ "${args[0]}" = "build" ]; then
        args+=(--format docker)
      fi
      ;;
  esac
done
# Wrangler takes the first RepoDigests entry for a repository,
# read from `docker image inspect` right after `docker push`,
# and sends it to the prepare-image API. Podman's list holds
# several digests (OCI index, local manifest, registry
# manifest) in an order that varies with the image's history,
# and only the registry manifest is served by the managed
# registry. Drop the unpullable registry.cloudflare.com
# entries from the list, testing each with a cached pull.
if [ "${#args[@]}" -ge 2 ] && [ "${args[0]}" = "image" ] && [ "${args[1]}" = "inspect" ]; then
  for a in "${args[@]}"; do case "$a" in *RepoDigests*) filter=1 ;; esac; done
  if [ "${filter:-0}" -eq 1 ]; then
    json=$(/usr/bin/podman "${args[@]}") || exit $?
    printf '%s' "$json" | python3 -c '
import json, subprocess, sys
digests = json.load(sys.stdin)
kept = []
for d in digests:
    if isinstance(d, str) and d.startswith("registry.cloudflare.com/") and "@sha256:" in d:
        repo, _, digest = d.partition("@")
        r = subprocess.run(["/usr/bin/podman", "pull", "-q", repo + "@" + digest],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if r.returncode != 0:
            continue
    kept.append(d)
print(json.dumps(kept))
'
    exit $?
  fi
fi
exec /usr/bin/podman "${args[@]}"
