echo "Waiting for Wiki.js at $WIKIJS_URL ...";
for i in $(seq 1 100); do
  # NOT `$(curl ... || echo 000)`: on a failure curl's -w still prints 000 AND the fallback
  # appends another, so the result is "000000" - which is not equal to "000", so the wait
  # below ends on the very first attempt. The POST then lands before the setup routes are
  # registered, 404s, and Wiki.js is left sitting on its wizard forever.
  code=$(curl -s -o /dev/null -w "%{http_code}" "$WIKIJS_URL/") || code=000;
  echo "attempt $i: HTTP $code";
  # Wait for an actual answer, not merely a socket: 000 is "no connection", and anything
  # 4xx/5xx means the server is up but not yet serving the wizard.
  case "$code" in 2??|3??) break ;; esac;
  sleep 3;
done;
echo "Finalizing Wiki.js setup...";
curl -s -o /tmp/resp -w "finalize HTTP %{http_code}\n" -X POST "$WIKIJS_URL/finalize" \
  -H "Content-Type: application/json" \
  -d "{\"adminEmail\":\"$ADMIN_EMAIL\",\"adminPassword\":\"$ADMIN_PASSWORD\",\"adminPasswordConfirm\":\"$ADMIN_PASSWORD\",\"siteUrl\":\"$SITE_URL\",\"telemetry\":false}" || true;
echo "response: $(cat /tmp/resp 2>/dev/null)";
echo "Wiki.js setup finalize attempted.";
