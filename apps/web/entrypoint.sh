#!/bin/sh
set -eu

if [ -z "${SUPABASE_URL:-}" ] || [ -z "${SUPABASE_ANON_KEY:-}" ]; then
	echo "SUPABASE_URL and SUPABASE_ANON_KEY must be set" >&2
	exit 1
fi

for value in "$SUPABASE_URL" "$SUPABASE_ANON_KEY" "${INK_VERSION:-}" "${TRUSTED_TUNNEL_IP:-}"; do
	case "$value" in
		*'
'*)
			echo "Each web configuration value must be a single line" >&2
			exit 1
			;;
	esac
done

if ! printf '%s\n' "$SUPABASE_URL" | grep -Eq '^https?://[A-Za-z0-9._~:/?#@!$&()*+,=%-]+$'; then
	echo "SUPABASE_URL must be an HTTP or HTTPS URL without whitespace" >&2
	exit 1
fi

if ! printf '%s\n' "$SUPABASE_ANON_KEY" | grep -Eq '^[A-Za-z0-9._-]+$'; then
	echo "SUPABASE_ANON_KEY contains an unsupported character" >&2
	exit 1
fi

if [ -n "${INK_VERSION:-}" ] && ! printf '%s\n' "$INK_VERSION" | grep -Eq '^[A-Za-z0-9._-]+$'; then
	echo "INK_VERSION contains an unsupported character" >&2
	exit 1
fi

if [ -n "${TRUSTED_TUNNEL_IP:-}" ]; then
	if ! printf '%s\n' "$TRUSTED_TUNNEL_IP" | grep -Eq '^[0-9A-Fa-f:.]+$' || printf '%s\n' "$TRUSTED_TUNNEL_IP" | grep -Fq '..'; then
		echo "TRUSTED_TUNNEL_IP must be one plain IP address" >&2
		exit 1
	fi
	if [ "$*" != 'caddy run --config /etc/caddy/Caddyfile --adapter caddyfile' ]; then
		echo "Trusted tunnel mode requires the standard Caddy command" >&2
		exit 1
	fi
	set -- caddy run --config /etc/caddy/Caddyfile.trusted --adapter caddyfile
fi

json_escape() {
	printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

supabase_url=$(json_escape "$SUPABASE_URL")
supabase_anon_key=$(json_escape "$SUPABASE_ANON_KEY")
ink_version=$(json_escape "${INK_VERSION:-development}")
cat > /srv/config.js <<EOF
window.__INK_CONFIG__ = Object.freeze({
  supabaseUrl: "$supabase_url",
  supabaseAnonKey: "$supabase_anon_key",
  version: "$ink_version"
});
EOF

cat > /srv/version.json <<EOF
{"version":"$ink_version"}
EOF

exec "$@"
