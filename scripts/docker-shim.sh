#!/usr/bin/env bash
# Local-only docker shim for wrangler deploys on Podman hosts.
# Install once: mkdir -p /tmp/cf-shim && cp scripts/docker-shim.sh
# /tmp/cf-shim/docker && chmod +x /tmp/cf-shim/docker, then deploy
# with PATH=/tmp/cf-shim:$PATH. Fixes:
#  - podman 6.2.1 rejects the --provenance flag wrangler passes
#  - podman cannot read a Containerfile from /dev/stdin under
#    wrangler's detached child, so capture stdin to a temp file.
# Cloudflare Containers rejects Podman's default OCI manifest
# ("image is invalid or does not exist in this account"): force
# Docker format for builds.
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
# Wrangler takes the first RepoDigests entry for a repository, but
# Podman lists the config digest first and the manifest digest
# second (Docker lists only the manifest). Reverse the array so
# wrangler uses the manifest digest Cloudflare actually has.
if [ "${#args[@]}" -ge 2 ] && [ "${args[0]}" = "image" ] && [ "${args[1]}" = "inspect" ]; then
  for a in "${args[@]}"; do case "$a" in *RepoDigests*) reorder=1 ;; esac; done
  if [ "${reorder:-0}" -eq 1 ]; then
    /usr/bin/podman "${args[@]}" | python3 -c 'import json,sys; print(json.dumps(json.load(sys.stdin)[::-1]))'
    exit $?
  fi
fi
exec /usr/bin/podman "${args[@]}"
