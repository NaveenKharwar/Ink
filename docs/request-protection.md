# Request protection

Authenticated requests use Postgres-backed per-writer windows. Sync permits 120 requests per minute; other authenticated API requests permit 300 per minute in a separate bucket. Search, Echoes, uploads, delete-link emails and export also use their narrower allowances. Temporary refusals return 429 with retry guidance and do not suspend accounts.

## Deletion-token endpoints

`DELETION_PROXY_IP` and `DELETION_IP_MAX_CLIENTS` together enable an additional check on `POST /api/account/deletion/check` and `POST /api/account/deletion`. Leaving both unset disables this check. Setting only one prevents startup.

The proxy address is the exact immediate Caddy peer seen by the API socket. The API does not enable general forwarding-header trust. It accepts exactly one valid `X-Ink-Visitor-IP` header from that peer and normalizes equivalent IPv6 and IPv4-mapped IPv6 spellings. Missing, duplicate, invalid or untrusted identity returns 503 before body parsing or account lookup. Client-supplied forwarding headers do not establish identity.

The verified address has one shared allowance of 30 deletion-token requests per minute across both endpoints. All attempts count, including invalid tokens. Exceeding the allowance returns 429 with `Retry-After: 60`; a refused request does not consume the deletion link.

Counts live in bounded process memory under randomly keyed address digests. Raw visitor addresses are not stored in this limiter or added to request logs. `DELETION_IP_MAX_CLIENTS` explicitly sets the maximum distinct windows held by each process. At capacity, an untracked visitor receives 429; live entries are not evicted to admit another visitor. Expired entries are periodically pruned during requests. Shared-IP visitors share an allowance. Restarting the API clears its counts; multiple API processes have separate allowances. These are not globally persistent counters.

## Deployment trust requirements

The settings alone do not authenticate Cloudflare or secure an origin. `TRUSTED_TUNNEL_IP` selects the tunnel-only Caddy configuration. It rejects other immediate peers and a missing `CF-Connecting-IP`, overwrites `X-Ink-Visitor-IP` before the API hop and removes incoming forwarding headers. The API validates the visitor address on the deletion-token routes. The default Caddy configuration is unchanged when this setting is unset.

The operator provides two isolated, persistent private hops: connector to web, then web to API. `TRUSTED_TUNNEL_IP` is the connector's fixed address on the first hop; `DELETION_PROXY_IP` is the web container's fixed address as seen by the API on the second. Neither setting accepts a subnet or a forwarded header as proof. Unrelated containers cannot share either trusted address or reach an ingress that accepts forged identity. Host and Docker administrators remain trusted. The Compose defaults still publish the web port and do not create these private networks. A staged deployment verifies the real Cloudflare route, recreates both containers, and removes direct host-port access before the guard is enabled. Health checks and authenticated routes remain independent of the optional deletion-token guard.

`compose.private.yaml` is an optional Compose definition that extends the standard services. It uses external bridge networks `ink-tunnel-edge` (`10.254.219.0/24`) and `ink-web-api` (`10.254.220.0/24`). The operator creates and maintains them before deployment. Web uses `10.254.219.20` on the tunnel network and `10.254.220.20` on the API network; API uses `10.254.220.30`. Web connects to that exact API address. The default network remains available for the embedder. Verify address availability, routing and network membership on the host. These fixed names and addresses are shared across deployments, so previews and a second copy must not use them simultaneously.

This definition retains the host port and does not configure the connector, switch its route or enable either guard. It does not prove that a deployment manager preserves the declared attachments. Verify generated Compose and actual peers after container recreation before relying on it.

## Authentication and edge coverage

Browser authentication talks directly to Supabase. App-hostname Cloudflare rules do not cover Supabase Auth endpoints. Supabase Auth rate limits, SMTP sending limits and optional CAPTCHA protection are separate settings. Their documented defaults do not establish a project's actual settings.

## Feedback delivery and kill switch

`POST /api/feedback` uses a Postgres-backed per-writer allowance of 3 submissions per hour and a bounded in-memory daily cap of 30 deliveries per API process. Active in-flight deduplication entries are never evicted while delivery is pending; when in-flight capacity is full, new distinct requests receive 503. The in-memory daily cap and 5-minute deduplication cache reset on API process restart.

Set `FEEDBACK_ENABLED=false` in the API environment to disable `POST /api/feedback` with 503 without affecting sign-in, account deletion, or operator alerts. The API reads `FEEDBACK_ENABLED` at startup, so changing it requires restarting or recreating the API process or container (`docker compose up -d api` or a Coolify redeploy).
