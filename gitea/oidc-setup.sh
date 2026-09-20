g() { su-exec git gitea "$@"; };
echo "Waiting for Gitea DB/schema...";
i=0;
until g admin auth list >/dev/null 2>&1; do
  i=$((i+1));
  [ $i -gt 100 ] && { echo "ERROR: gitea CLI never became ready"; exit 0; };
  echo "waiting for gitea ($i)...";
  sleep 3;
done;
echo "Ensuring a Gitea admin exists. 'admin' is a RESERVED name in Gitea, so the realm admin";
echo "cannot register under it; the IdentityProvisioner instead maps their nickname claim to";
echo "'siteadmin' (ProvisionerWorker.GiteaUsername) so sign-in LINKS to this account. The name";
echo "below and that one must stay in step.";
if g admin user list 2>/dev/null | grep -qw siteadmin; then
  echo "siteadmin already exists.";
else
  g admin user create --admin --username siteadmin --email "$GITEA_ADMIN_EMAIL" --password "$GITEA_ADMIN_PASSWORD" --must-change-password=false && echo "created siteadmin." || echo "ERROR: could not create siteadmin.";
fi;
existing=$(g admin auth list 2>/dev/null | grep -iw keycloak | head -n1 | awk '{print $1}');
if [ -n "$existing" ]; then
  echo "Updating Keycloak OAuth source (id $existing)...";
  g admin auth update-oauth --id "$existing" --name keycloak --provider openidConnect --key "$OIDC_CLIENT_ID" --secret "$OIDC_CLIENT_SECRET" --auto-discover-url "$OIDC_DISCOVERY_URL" --scopes openid --scopes email --scopes profile;
else
  echo "Adding Keycloak OAuth source...";
  g admin auth add-oauth --name keycloak --provider openidConnect --key "$OIDC_CLIENT_ID" --secret "$OIDC_CLIENT_SECRET" --auto-discover-url "$OIDC_DISCOVERY_URL" --scopes openid --scopes email --scopes profile;
fi;
echo "verifying...";
g admin auth list;
echo "Gitea OIDC setup done.";
