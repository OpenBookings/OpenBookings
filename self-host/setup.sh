#!/usr/bin/env bash
# Sets up OpenBookings on this machine and starts it.
#
#   ./setup.sh          on your own domains; asks what it needs
#   ./setup.sh --demo   on this computer, with sample hotels and a test inbox
#   --build             build the images instead of downloading them; needs the whole repository
#
# The answers go into .env. Run it again to start with what is there.
set -euo pipefail
cd "$(dirname "$0")"

demo=false build=false
for arg in "$@"; do
  case "$arg" in
    --demo) demo=true ;;
    --build) build=true ;;
    *) sed -n '2,9s/^# \{0,1\}//p' "$0"; exit 1 ;;
  esac
done

fail() { echo "$1" >&2; exit 1; }
if $build && [[ ! -f compose.build.yml ]]; then
  fail "--build needs the whole repository: git clone https://github.com/OpenBookings/OpenBookings.git"
fi
docker compose version >/dev/null 2>&1 || fail "Install Docker with Compose first: https://docs.docker.com/engine/install/"
docker info >/dev/null 2>&1 || fail "Docker isn't running, or you may not use it."

secret() { od -An -tx1 -N"${1:-32}" /dev/urandom | tr -d ' \n'; }

# A line for .env. In single quotes Compose takes everything as it is, except a quote.
line() { printf "%s='%s'\n" "$1" "$(printf %s "$2" | sed "s/'/\\\\'/g")"; }

# ask <question> <pattern the answer must match> [default]
ask() {
  local answer
  while true; do
    read -r -p "$1${3:+ [$3]}: " answer || fail "Stopped: no answer."
    answer="${answer:-${3:-}}"
    [[ "$answer" =~ $2 ]] && break
    echo "  That doesn't look right." >&2
  done
  printf %s "$answer"
}

# For the user name and password inside SMTP_URL.
urlencode() {
  local LC_ALL=C text="$1" char i
  for ((i = 0; i < ${#text}; i++)); do
    char="${text:i:1}"
    case "$char" in
      [a-zA-Z0-9._~-]) printf %s "$char" ;;
      *) printf '%%%02X' "'$char" ;;
    esac
  done
}

secrets() {
  line POSTGRES_PASSWORD "$(secret)"
  line R2_ACCESS_KEY_ID "$(secret 10)"
  line R2_SECRET_ACCESS_KEY "$(secret)"
  line WEB_AUTH_SECRET "$(secret)"
  line BUSINESS_AUTH_SECRET "$(secret)"
  line CRON_SECRET "$(secret)"
  line REVALIDATE_SECRET "$(secret)"
}

demo_settings() {
  local port="${HTTP_PORT:-8080}"
  line COMPOSE_PROJECT_NAME openbookings-demo
  line COMPOSE_PROFILES demo
  line BIND_ADDRESS 127.0.0.1
  line HTTP_PORT "$port"
  line HTTPS_PORT "${HTTPS_PORT:-8443}"
  line INBOX_PORT "${INBOX_PORT:-8025}"
  line WEB_HOST web.localhost
  line BUSINESS_HOST business.localhost
  line NEXT_PUBLIC_WEB_URL "http://web.localhost:$port"
  line NEXT_PUBLIC_BUSINESS_URL "http://business.localhost:$port"
  line NEXT_PUBLIC_BRAND_NAME "Demo Stays"
  line NEXT_PUBLIC_SUPPORT_EMAIL support@example.com
  line NEXT_PUBLIC_TERMS_URL https://example.com/terms
  line NEXT_PUBLIC_PRIVACY_URL https://example.com/privacy
  line TESTING true
  # Booking needs a Stripe test account: set these three before running this.
  line STRIPE_SECRET_KEY "${STRIPE_SECRET_KEY:-sk_test_demo}"
  line NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY "${NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY:-}"
  line STRIPE_CONNECT_ACCOUNT_ID "${STRIPE_CONNECT_ACCOUNT_ID:-}"
  line HOST_AGREEMENT_URL https://example.com/host-agreement
  line EMAIL_TRANSPORT smtp
  line SMTP_URL smtp://inbox:1025
  line EMAIL_FROM_ADDRESS demo@example.com
}

real_settings() {
  local domain='^([a-z0-9-]+\.)+[a-z]{2,}$' url='^https?://[^[:space:]]+$' email='^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' any='[^[:space:]]'
  local web business name logo support key publishable terms privacy agreement percent host port user password from
  {
    echo "Your platform"
    web=$(ask "  Domain of the guest site (stays.example.com)" "$domain")
    business=$(ask "  Domain of the host dashboard" "$domain" "business.$web")
    [[ "$web" != "$business" ]] || fail "The two sites each need their own domain."
    name=$(ask "  Name" "$any")
    company=$(ask "  Company behind it, as registered" "$any" "$name")
    logo=$(ask "  Logo for a dark background, as a link to a PNG (optional)" "^(${url:1:-1})?\$")
    support=$(ask "  Support email address" "$email")
    percent=$(ask "  Commission on the room price, in %" '^[0-9]{1,2}(\.[0-9]{1,2})?$' "4.5")

    echo "Your own legal documents (links)"
    terms=$(ask "  Terms for guests" "$url")
    privacy=$(ask "  Privacy policy" "$url")
    agreement=$(ask "  Agreement with your hosts" "$url")

    echo "Stripe, with Connect switched on (dashboard.stripe.com/apikeys)"
    key=$(ask "  Secret key" '^sk_(live|test)_[A-Za-z0-9_]+$')
    publishable=$(ask "  Publishable key" "^pk_${key:3:4}_[A-Za-z0-9_]+$")

    echo "The mail server that sends your emails"
    host=$(ask "  Server (smtp.example.com)" "$domain")
    port=$(ask "  Port" '^[0-9]{2,5}$' 465)
    user=$(ask "  User name" "$any")
    read -r -s -p "  Password: " password; echo
    from=$(ask "  Send from address" "$email" "$support")
  } >&2

  line WEB_HOST "$web"
  line BUSINESS_HOST "$business"
  line NEXT_PUBLIC_WEB_URL "https://$web"
  line NEXT_PUBLIC_BUSINESS_URL "https://$business"
  line NEXT_PUBLIC_BRAND_NAME "$name"
  line NEXT_PUBLIC_BRAND_COMPANY "$company"
  line NEXT_PUBLIC_BRAND_LOGO_URL "$logo"
  line NEXT_PUBLIC_SUPPORT_EMAIL "$support"
  line NEXT_PUBLIC_COMMISSION_RATE "$(awk -v p="$percent" 'BEGIN { printf "%.4f", p / 100 }')"
  line NEXT_PUBLIC_TERMS_URL "$terms"
  line NEXT_PUBLIC_PRIVACY_URL "$privacy"
  line NEXT_PUBLIC_HOST_PRIVACY_URL "$privacy"
  line HOST_AGREEMENT_URL "$agreement"
  line STRIPE_SECRET_KEY "$key"
  line NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY "$publishable"
  line STRIPE_APPLICATION_FEE_ENABLED true
  line EMAIL_TRANSPORT smtp
  # Port 465 is encrypted from the start; the others switch to it, and must.
  if [[ "$port" == 465 ]]; then
    line SMTP_URL "smtps://$(urlencode "$user"):$(urlencode "$password")@$host:$port"
  else
    line SMTP_URL "smtp://$(urlencode "$user"):$(urlencode "$password")@$host:$port?requireTLS=true"
  fi
  line EMAIL_FROM_ADDRESS "$from"
}

if [[ -f .env ]]; then
  echo "Using the settings in .env"
  if $demo && ! grep -q "^TESTING='true'" .env; then fail ".env is not a demo's. Move it away first."; fi
else
  umask 077
  {
    echo "# Settings: https://docs.openbookings.co/docs/self-hosted/reference/environment-variables"
    echo "# Keep a copy: without these secrets the data can't be used."
    $build && line COMPOSE_FILE compose.yml:compose.build.yml
    if $demo; then demo_settings; else real_settings; fi
    # Without Cloudflare Turnstile there is no bot check. See the settings page to add it.
    line NEXT_PUBLIC_TURNSTILE_DISABLED true
    secrets
  } >.env.new
  mv .env.new .env
fi

setting() { sed -n "s/^$1='\{0,1\}\([^']*\).*/\1/p" .env; }

if $build; then docker compose build; fi

# Stripe reports payments to these. Not for a demo: Stripe can't reach this computer.
if [[ "$(setting TESTING)" != true && -z "$(setting WEB_STRIPE_WEBHOOK_SECRET)" ]]; then
  echo "Adding the webhooks to Stripe"
  webhooks=$(docker compose run --rm --no-deps -T setup bun scripts/stripe-webhooks.ts)
  printf '%s\n' "$webhooks" >>.env
fi

docker compose up -d --wait --remove-orphans

echo
echo "Guest site:      $(setting NEXT_PUBLIC_WEB_URL)"
echo "Host dashboard:  $(setting NEXT_PUBLIC_BUSINESS_URL)"
if [[ "$(setting TESTING)" == true ]]; then
  echo "Inbox:           http://localhost:$(setting INBOX_PORT)"
  echo
  echo "Sign in as owner@openbookings.test (host) or guest@openbookings.test (guest);"
  echo "the sign-in email arrives in the inbox."
fi
