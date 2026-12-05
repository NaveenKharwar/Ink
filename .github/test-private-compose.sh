#!/usr/bin/env bash
set -euo pipefail

export SUPABASE_URL=https://example.invalid SUPABASE_ANON_KEY=example
export DATABASE_SSL_CA_PEM=example EMBEDDER_SECRET=example-0123456789 INK_VERSION=example

docker compose -f compose.private.yaml config --no-env-resolution --format json | node -e '
  let input = "";
  process.stdin.on("data", chunk => { input += chunk; });
  process.stdin.on("end", () => {
    const c = JSON.parse(input);
    const assert = require("node:assert/strict");
    assert.equal(c.services.web.environment.API_UPSTREAM, "10.254.220.30:3001");
    assert.equal(c.services.web.networks.edge.ipv4_address, "10.254.219.20");
    assert.equal(c.services.web.networks.backend.ipv4_address, "10.254.220.20");
    assert.equal(c.services.api.networks.backend.ipv4_address, "10.254.220.30");
    assert.ok(c.services.api.networks.default);
    assert.ok(c.services.embedder.networks.default.aliases.includes("embedder.ink.internal"));
    assert.equal(c.networks.edge.name, "ink-tunnel-edge");
    assert.equal(c.networks.backend.name, "ink-web-api");
    assert.equal(c.networks.edge.external, true);
    assert.equal(c.networks.backend.external, true);
    assert.ok(c.services.web.ports.length);
    assert.ok(!c.services.web.environment.TRUSTED_TUNNEL_IP);
  });
'
