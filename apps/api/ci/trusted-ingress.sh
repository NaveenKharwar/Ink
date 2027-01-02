#!/usr/bin/env bash
set -euo pipefail

# Runs after the regular API checks on the disposable CI runner.
edge="ink-ci-edge-$$"
backend="ink-ci-backend-$$"
cleanup() {
  docker rm -f trusted-web >/dev/null 2>&1 || true
  docker rm -f trusted-api >/dev/null 2>&1 || true
  docker network rm "$edge" "$backend" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker network create --subnet 10.254.219.0/24 "$edge"
docker network create --subnet 10.254.220.0/24 "$backend"

host_url() {
  node -e 'const url = new URL(process.argv[1]); url.hostname = "host.docker.internal"; console.log(url.href)' "$1"
}
api_database_url=$(host_url "$DATABASE_URL")
api_supabase_url=$(host_url "$SUPABASE_URL")
docker run -d --name trusted-api --network "$backend" --ip 10.254.220.30 --network-alias api \
  --add-host host.docker.internal:host-gateway --user "$(id -u):$(id -g)" \
  -v "$PWD/apps/api/logs:/app/apps/api/logs" \
  -e NODE_ENV=development -e DATABASE_URL="$api_database_url" \
  -e SUPABASE_URL="$api_supabase_url" -e SUPABASE_SERVICE_ROLE_KEY \
  -e DELETION_PROXY_IP=10.254.220.20 -e DELETION_IP_MAX_CLIENTS=4096 \
  ink-api:ci
for _ in $(seq 1 30); do
  if docker exec trusted-api node -e 'fetch("http://127.0.0.1:3001/health").then(r => { if (!r.ok) process.exit(1) }).catch(() => process.exit(1))'; then break; fi
  sleep 1
done
docker exec trusted-api node -e 'fetch("http://127.0.0.1:3001/health").then(r => { if (!r.ok) process.exit(1) }).catch(() => process.exit(1))'

for setting in TRUSTED_TUNNEL_IP=10.254.219.10 SUPABASE_URL=https://example.test SUPABASE_ANON_KEY=example INK_VERSION=ci; do
  if output=$(docker run --rm --network none -e SUPABASE_URL=https://example.test -e SUPABASE_ANON_KEY=example \
    -e "${setting}"$'\ninvalid' ink-web:ci 2>&1) || [[ "$output" != *"must be a single line"* ]]; then
    echo "Expected ${setting%%=*} to reject multiline input" >&2
    exit 1
  fi
done

start_web() {
  docker run -d --name trusted-web --network "$edge" --ip 10.254.219.20 \
    -e SITE_ADDRESS=:8080 -e API_UPSTREAM=api:3001 \
    -e TRUSTED_TUNNEL_IP=10.254.219.10 \
    -e SUPABASE_URL -e SUPABASE_ANON_KEY ink-web:ci
  docker network connect --ip 10.254.220.20 "$backend" trusted-web
}
start_web
[ -z "$(docker port trusted-web)" ] || { echo "Trusted web publishes a host port" >&2; exit 1; }
[ -z "$(docker port trusted-api)" ] || { echo "Trusted API publishes a host port" >&2; exit 1; }

docker run --rm --network "$edge" --ip 10.254.219.10 ink-api:ci node -e '
  (async () => {
    for (let i = 0; i < 30; i++) {
      try {
        const r = await fetch("http://10.254.219.20:8080/", {headers: {"CF-Connecting-IP": "203.0.113.7"}});
        if (r.status === 200) process.exit(0);
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error("trusted web did not become ready");
  })().catch(e => { console.error(e); process.exit(1); });
'

check_tunnel() {
  docker run --rm --network "$edge" --ip 10.254.219.10 -e TEST_IP="$1" ink-api:ci node -e '
    const http = require("node:http");
    function request(ip, extra = [], path = "/api/account/deletion/check") {
      return new Promise((resolve, reject) => {
        const headers = ["Host", "app.example.test", "Content-Type", "application/json", "CF-Connecting-IP", ip, ...extra];
        const req = http.request({host: "10.254.219.20", port: 8080, method: "POST", path, headers}, r => {
          r.resume();
          r.on("end", () => resolve(r.statusCode));
        });
        req.on("error", reject);
        req.end("{}");
      });
    }
    (async () => {
      const missing = await fetch("http://10.254.219.20:8080/", {});
      if (missing.status !== 403) throw Error("missing visitor identity");
      if (await request("2001:0db8::7") !== 404) throw Error("valid IPv6");
      if (await request("203.0.113.8", ["X-Ink-Visitor-IP", "198.51.100.1", "X-Forwarded-For", "198.51.100.1", "Forwarded", "for=198.51.100.1"]) !== 404) throw Error("spoofed forwarding");
      if (await request("203.0.113.9", ["CF-Connecting-IP", "198.51.100.1"]) !== 503) throw Error("duplicate visitor field");
      if (await request("not-an-ip") !== 503) throw Error("invalid visitor field");
      for (let i = 0; i < 30; i++) if (await request(process.env.TEST_IP) !== 404) throw Error("allowance " + i);
      if (await request(process.env.TEST_IP, [], "/api/account/deletion") !== 429) throw Error("shared per-IP limit");
      if (await request("203.0.113.11") !== 404) throw Error("separate IP");
    })().catch(e => { console.error(e); process.exit(1); });
  '
}
check_tunnel 203.0.113.10

docker run --rm --network "$edge" --ip 10.254.219.30 ink-api:ci node -e '
  fetch("http://10.254.219.20:8080/api/account/deletion/check", {
    method: "POST", headers: {"CF-Connecting-IP": "203.0.113.7", "X-Ink-Visitor-IP": "203.0.113.7"}, body: "{}"
  }).then(r => { if (r.status !== 403) throw Error("direct web bypass: " + r.status); }).catch(e => { console.error(e); process.exitCode = 1; });
'
docker run --rm --network "$edge" --ip 10.254.219.31 ink-api:ci node -e '
  fetch("http://10.254.220.30:3001/api/account/deletion/check", {
    method: "POST", headers: {"X-Ink-Visitor-IP": "203.0.113.7"}, body: "{}"
  }).then(r => { if (r.status !== 503) throw Error("direct API bypass: " + r.status); })
    .catch(e => { if (e.message?.startsWith("direct API bypass")) { console.error(e); process.exitCode = 1; } });
'
docker run --rm --network "$backend" --ip 10.254.220.31 ink-api:ci node -e '
  fetch("http://api:3001/api/account/deletion/check", {
    method: "POST", headers: {"X-Ink-Visitor-IP": "203.0.113.7"}, body: "{}"
  }).then(r => { if (r.status !== 503) throw Error("direct API bypass: " + r.status); }).catch(e => { console.error(e); process.exitCode = 1; });
'

docker rm -f trusted-web
start_web
check_tunnel 203.0.113.20
