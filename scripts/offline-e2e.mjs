// Offline end-to-end check: real Worker code -> bridge stub -> real
// container server -> real bd. Only the Access JWKS fetch is
// intercepted (a test RSA key). No Cloudflare, no DoltHub.
//
// Run it with a bd 1.4.2 binary available:
//
//   BD_BIN=/path/to/bd node scripts/offline-e2e.mjs
//
// BD_BIN defaults to `bd` on PATH. The actor recorded by bd is
// OFFLINE_E2E_ACTOR (default "founder"). Exit 0 when every check
// passes, 1 otherwise. This is a manual check, not CI: the CI
// suites (worker/test, container/test) stub bd and the JWKS.
import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const BD = process.env.BD_BIN ?? "bd";
const ACTOR = process.env.OFFLINE_E2E_ACTOR ?? "founder";
const WORK = mkdtempSync(join(tmpdir(), "freyja-offline-e2e-"));
const PORT = 18099;
const TEAM_DOMAIN = "example-team";
const AUDIENCE = "example-audience";
// The container spawns `bd` by name, so its directory must be on PATH.
const env = { PATH: `${dirname(BD)}:${process.env.PATH ?? ""}`, HOME: join(WORK, "home"), BD_NON_INTERACTIVE: "1" };

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicExponent: 0x10001 });
const KID = "test-key-1";
const jwk = { ...(publicKey.export({ format: "jwk" })), kid: KID, alg: "RS256", use: "sig" };
const b64u = (input) => Buffer.from(input).toString("base64url");
function signAssertion(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT", kid: KID };
  const payload = { aud: AUDIENCE, exp: now + 3600, iat: now, iss: `https://${TEAM_DOMAIN}.cloudflareaccess.com`, sub: "user-1", email: "founder@example.test", ...overrides };
  const unsigned = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
  return `${unsigned}.${b64u(cryptoSign("sha256", Buffer.from(unsigned, "ascii"), privateKey))}`;
}
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (String(input).includes("/cdn-cgi/access/certs")) return Response.json({ keys: [jwk] });
  return realFetch(input, init);
};

// 1. Local beads repo with two open issues.
mkdirSync(WORK, { recursive: true });
try { execFileSync(BD, ["init", "--non-interactive", "--prefix", "t"], { cwd: WORK, env, stdio: "pipe" }); } catch {}
const create = (title) => JSON.parse(execFileSync(BD, ["create", "--json", "--title", title], { cwd: WORK, env, encoding: "utf8" }));
const a = create("Offline move target");
const b = create("Offline close target");
const idA = Array.isArray(a) ? a[0].id : a.id;
const idB = Array.isArray(b) ? b[0].id : b.id;
console.log("issues:", idA, idB);

// 2. Start the real container server (no BOARD_REMOTE: uses the pre-init repo).
const { startBoardServer } = await import(join(REPO_ROOT, "container/src/server.mjs"));
const server = await startBoardServer({ env: { ...env, BEADS_DIR: join(WORK, ".beads"), PORT: String(PORT) } });

// 3. Worker with a bridge stub that forwards to the local container.
const worker = (await import(join(REPO_ROOT, "worker/src/index.ts"))).default;
const bridge = {
  idFromName: () => ({}),
  get: () => ({
    fetch: async (request) => {
      const headers = new Headers(request.headers);
      headers.delete("host");
      const body = ["POST", "PATCH"].includes(request.method) ? await request.arrayBuffer() : undefined;
      const url = new URL(request.url);
      return realFetch(`http://127.0.0.1:${PORT}${url.pathname}${url.search}`, { method: request.method, headers, body });
    },
  }),
};
const workerEnv = { TEAM_DOMAIN, AUDIENCE, BOARD_BRIDGE: bridge, BOARD_CACHE_TTL: "0", BOARD_ACTORS: JSON.stringify({ "founder@example.test": ACTOR }) };
const call = (method, path, { body, headers = {} } = {}) =>
  worker.fetch(new Request(`https://board.test${path}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }), workerEnv);

let failures = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); if (!ok) failures++; };

// Unsigned PATCH -> 302 to /__signin, container never called.
let r = await call("PATCH", `/api/issues/${idA}`, { body: { status: "in_progress" } });
check("unsigned PATCH redirects to /__signin", r.status === 302 && r.headers.get("location") === "https://board.test/__signin", `got ${r.status}`);

// Signed PATCH via header -> 200 and bd actually moved it.
r = await call("PATCH", `/api/issues/${idA}`, { body: { status: "in_progress" }, headers: { "cf-access-jwt-assertion": signAssertion() } });
check("signed PATCH returns 200", r.status === 200, `got ${r.status}`);
const list = await (await call("GET", "/api/issues")).json();
check("bd moved issue to in_progress", list.find((i) => i.id === idA)?.status === "in_progress");

// Signed close via CF_Authorization cookie only -> 200 and bd closed it.
r = await call("POST", `/api/issues/${idB}/close`, { body: {}, headers: { cookie: `CF_Authorization=${signAssertion()}` } });
check("cookie-only close returns 200", r.status === 200, `got ${r.status}`);
const list2 = await (await call("GET", "/api/issues")).json();
check("bd closed issue", list2.find((i) => i.id === idB)?.status === "closed");

// Wrong audience -> 401.
r = await call("PATCH", `/api/issues/${idA}`, { body: { status: "open" }, headers: { "cf-access-jwt-assertion": signAssertion({ aud: "nope" }) } });
check("wrong-audience PATCH is 401", r.status === 401, `got ${r.status}`);

server.close();
console.log(failures ? `${failures} FAILURES` : "ALL PASS");
process.exit(failures ? 1 : 0);
