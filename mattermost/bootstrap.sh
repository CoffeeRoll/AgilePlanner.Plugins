#!/bin/bash
# AgilePlanner wrapper around the stock Mattermost entrypoint. Three jobs:
#
#  1. Branding: the only SSO Team Edition supports is the GitLab provider, so the login
#     button ships with the GitLab fox logo. Keycloak is what's actually behind it, so the
#     fox is swapped for a neutral key icon by injecting a style override into the served
#     root.html (the icon is inline SVG compiled into the JS bundle — CSS is the stable way
#     to replace it). MM_GITLABSETTINGS_BUTTONTEXT renames the label.
#
#  2. Auto-join: Mattermost only adds an OAuth user to a team when the login URL carries a
#     team invite ("/oauth/gitlab/login?id=<inviteId>" — see GetTeamIdFromQuery); the
#     ExperimentalPrimaryTeam setting merely hides leave/join UI. So a tiny same-origin
#     script (allowed by the page's script-src 'self' CSP) rewrites the SSO button's href
#     to include the AgilePlanner team's invite id — every user lands in the team on first
#     login and nobody ever sees the team picker.
#
#  3. First-run provisioning over the local-mode socket (MM_SERVICESETTINGS_ENABLELOCALMODE
#     must be true): create the "AgilePlanner" team and the local service account the
#     AgilePlanner API uses for member-contact lookups. Both idempotent — create calls on
#     existing resources just fail quietly.

set -u

CLIENT_DIR=/mattermost/client
ROOT_HTML=$CLIENT_DIR/root.html
LOGIN_JS=$CLIENT_DIR/agileplanner-login.js

# ---- 1+2. root.html injection (idempotent: guarded by the style tag id) ----
# The login JS starts as a stub; the real content (with the team invite id) is written
# after the server is up and the team exists.
[ -f "$LOGIN_JS" ] || echo "/* agileplanner: populated after first-run provisioning */" > "$LOGIN_JS"
if ! grep -q "agileplanner-login-branding" "$ROOT_HTML" 2>/dev/null; then
  ICON="url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='%231c58d9' d='M7,14A2,2 0 0,1 5,12A2,2 0 0,1 7,10A2,2 0 0,1 9,12A2,2 0 0,1 7,14M12.65,10C11.83,7.67 9.61,6 7,6A6,6 0 0,0 1,12A6,6 0 0,0 7,18C9.61,18 11.83,16.33 12.65,14H17V18H21V14H23V10H12.65Z'/%3E%3C/svg%3E\")"
  STYLE="<style id=\"agileplanner-login-branding\">.external-login-button svg{display:none}.external-login-button::before{content:\"\";display:inline-block;flex:0 0 18px;width:18px;height:18px;background:$ICON center/contain no-repeat}</style>"
  SCRIPT="<script defer src=\"/static/agileplanner-login.js\"></script>"
  sed -i "s|</head>|$STYLE$SCRIPT</head>|" "$ROOT_HTML" \
    && echo "[bootstrap] login-button branding injected" \
    || echo "[bootstrap] WARNING: could not patch $ROOT_HTML"
fi

# ---- 3. Start the real server ----
/entrypoint.sh mattermost &
MM_PID=$!

# ---- 4. Provision team + service account once the server is up ----
(
  MMCTL=/mattermost/bin/mmctl
  tries=0
  until "$MMCTL" --local system status >/dev/null 2>&1; do
    tries=$((tries + 1))
    if [ "$tries" -gt 150 ]; then
      echo "[bootstrap] WARNING: server never became ready; skipping provisioning"
      exit 0
    fi
    sleep 2
  done

  # The team every user lands in (via the invite-id login link below).
  if "$MMCTL" --local team create --name agileplanner --display-name "AgilePlanner" >/dev/null 2>&1; then
    echo "[bootstrap] created team 'AgilePlanner'"
  else
    echo "[bootstrap] team 'agileplanner' already exists"
  fi

  # Bake the team's invite id into the login-page script so SSO logins auto-join.
  INVITE_ID=$("$MMCTL" --local team search agileplanner --json 2>/dev/null \
    | grep -o '"invite_id": *"[A-Za-z0-9]*"' | head -1 | grep -o '[A-Za-z0-9]*"$' | tr -d '"')
  if [ -n "$INVITE_ID" ]; then
    cat > "$LOGIN_JS" <<EOF
// Injected by the AgilePlanner bootstrap: route SSO logins through the AgilePlanner team's
// invite id so every user is auto-joined on first login (Mattermost only team-joins OAuth
// users when the login URL carries "?id=<inviteId>").
(function () {
  var INVITE_ID = "$INVITE_ID";
  function patch() {
    var links = document.querySelectorAll('a[href*="/oauth/"][href*="/login"]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      if (a.href.indexOf("id=") === -1) {
        a.href += (a.href.indexOf("?") === -1 ? "?" : "&") + "id=" + INVITE_ID;
      }
    }
  }
  patch();
  setInterval(patch, 500);
})();
EOF
    echo "[bootstrap] login auto-join script written (invite $INVITE_ID)"
  else
    echo "[bootstrap] WARNING: could not determine team invite id; users must pick the team manually"
  fi

  # Local service account for the AgilePlanner API's member-contact lookups. Note this
  # account exists before any SSO login, so it (not a human) takes Mattermost's
  # "first user becomes system admin" slot — the seeded realm admin is promoted below.
  if [ -n "${AP_SVC_USERNAME:-}" ] && [ -n "${AP_SVC_PASSWORD:-}" ]; then
    if "$MMCTL" --local user create \
        --email "${AP_SVC_EMAIL:-svc-mattermost@agileplanner.local}" \
        --username "$AP_SVC_USERNAME" \
        --password "$AP_SVC_PASSWORD" \
        --system-admin >/dev/null 2>&1; then
      echo "[bootstrap] created service account '$AP_SVC_USERNAME'"
    else
      echo "[bootstrap] service account '$AP_SVC_USERNAME' already exists"
    fi
  fi

  # The seeded realm admin only exists in Mattermost after their first SSO login, so keep
  # retrying in the background until they appear, then promote them to system admin.
  # (Their USERNAME needs no fixing here: "admin" is a reserved route name in Mattermost,
  # so Keycloak's mattermost client maps the username claim from the "mattermost_username"
  # attribute, which the IdentityProvisioner sets to "sysadmin" for the seeded admin —
  # usernames of SSO users can only come from the provider.)
  ADMIN_EMAIL="${AP_ADMIN_EMAIL:-admin@agileplanner.local}"
  tries=0
  while [ "$tries" -lt 240 ]; do
    tries=$((tries + 1))
    if "$MMCTL" --local user search "$ADMIN_EMAIL" --json 2>/dev/null | grep -q '"email"'; then
      "$MMCTL" --local roles system_admin "$ADMIN_EMAIL" >/dev/null 2>&1 \
        && echo "[bootstrap] promoted $ADMIN_EMAIL to system admin"
      break
    fi
    sleep 30
  done
) &

trap 'kill -TERM $MM_PID 2>/dev/null' TERM INT
wait $MM_PID
