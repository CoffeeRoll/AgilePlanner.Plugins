apk add --no-cache curl jq >/dev/null;
KC_PUB="$KC_PUBLIC_URL/realms/agileplanner";
KC_INT="$KC_INTERNAL_URL/realms/agileplanner";
gql() {
  curl -s -X POST "$WIKIJS_URL/graphql" -H "Content-Type: application/json" ${JWT:+-H "Authorization: Bearer $JWT"} --data "$1";
};
login_body() {
  jq -n --arg u "$ADMIN_EMAIL" --arg p "$ADMIN_PASSWORD" '{query:"mutation($u:String!,$p:String!){authentication{login(username:$u,password:$p,strategy:\"local\"){jwt responseResult{succeeded message}}}}",variables:{u:$u,p:$p}}';
};
JWT="";
i=0;
while [ $i -lt 100 ]; do
  i=$((i+1));
  JWT=$(gql "$(login_body)" | jq -r '.data.authentication.login.jwt // empty');
  [ -n "$JWT" ] && break;
  echo "waiting for wiki admin login ($i)...";
  sleep 3;
done;
[ -z "$JWT" ] && { echo "ERROR: admin login never succeeded; skipping OIDC setup."; exit 0; };
echo "got admin jwt; ensuring Contributors group...";
GID=$(gql '{"query":"{groups{list{id name}}}"}' | jq -r '.data.groups.list[] | select(.name=="Contributors") | .id' | head -n1);
if [ -z "$GID" ]; then
  gql '{"query":"mutation{groups{create(name:\"Contributors\"){responseResult{succeeded message}}}}"}' >/dev/null;
  GID=$(gql '{"query":"{groups{list{id name}}}"}' | jq -r '.data.groups.list[] | select(.name=="Contributors") | .id' | head -n1);
fi;
[ -z "$GID" ] && { echo "ERROR: could not ensure Contributors group"; exit 0; };
echo "Contributors group id: $GID; granting page permissions...";
group_body() {
  jq -n --argjson gid "$GID" '
    {query:"mutation($id:Int!,$n:String!,$r:String!,$p:[String]!,$pr:[PageRuleInput]!){groups{update(id:$id,name:$n,redirectOnLogin:$r,permissions:$p,pageRules:$pr){responseResult{succeeded message}}}}",
     variables:{id:$gid,n:"Contributors",r:"/",
       p:["read:pages","write:pages","manage:pages","delete:pages","read:comments","write:comments","read:assets","write:assets","read:source","read:history"],
       pr:[{id:"default",deny:false,match:"START",roles:["read:pages","write:pages","manage:pages","read:comments","write:comments","read:assets","read:source","read:history"],path:"",locales:[]}]}}';
};
GRES=$(gql "$(group_body)");
echo "group update: $(echo "$GRES" | jq -c '.data.groups.update.responseResult // .errors')";
echo "setting site host to $WIKI_PUBLIC_URL BEFORE the strategy update (passport bakes";
echo "the OAuth callback URL from the site host when strategies reload)...";
echo "also disabling securityIframe (would send X-Frame-Options: deny) - framing is instead";
echo "scoped to the app's origin by the FRAME_ANCESTORS CSP patched into the image (DockerFile),";
echo "so requirement pages embed in the app while other origins still can't frame the wiki.";
HRES=$(gql "$(jq -n --arg h "$WIKI_PUBLIC_URL" '{query:"mutation($h:String!){site{updateConfig(host:$h,securityIframe:false){responseResult{succeeded message}}}}",variables:{h:$h}}')");
echo "site host + iframe policy: $(echo "$HRES" | jq -c '.data.site.updateConfig.responseResult // .errors')";

echo "injecting head script so an EMBEDDED wiki page (in an iframe, e.g. the requirements";
echo "editor's Wiki tab) hides its chrome - header, nav drawer, footer - leaving just the";
echo "content, headings and comments. Gated on window.self!==window.top so direct wiki";
echo "browsing keeps full chrome. Current theming values are preserved (only injectHead set).";
TCFG=$(gql '{"query":"{theming{config{theme iconset darkMode tocPosition injectCSS injectHead injectBody}}}"}' | jq '.data.theming.config');
EMBED_JS='<script>(function(){if(window.self===window.top)return;var s=document.createElement("style");s.setAttribute("data-agileplanner-embed","");s.textContent=".nav-header,.v-navigation-drawer,.v-footer{display:none!important}.v-main{padding-top:0!important}";document.head.appendChild(s);})();</script>';
TRES=$(gql "$(jq -n --argjson c "$TCFG" --arg inj "$EMBED_JS" '
  {query:"mutation($theme:String!,$iconset:String!,$darkMode:Boolean!,$tocPosition:String,$injectCSS:String,$injectHead:String,$injectBody:String){theming{setConfig(theme:$theme,iconset:$iconset,darkMode:$darkMode,tocPosition:$tocPosition,injectCSS:$injectCSS,injectHead:$injectHead,injectBody:$injectBody){responseResult{succeeded message}}}}",
   variables:{theme:($c.theme//"default"),iconset:($c.iconset//"mdi"),darkMode:($c.darkMode//false),tocPosition:($c.tocPosition//"left"),injectCSS:($c.injectCSS//""),injectHead:$inj,injectBody:($c.injectBody//"")}}')");
echo "embed chrome-hide inject: $(echo "$TRES" | jq -c '.data.theming.setConfig.responseResult // .errors')";

echo "configuring Keycloak strategy...";
strat_body() {
  jq -n --arg cid "$OIDC_CLIENT_ID" --arg csec "$OIDC_CLIENT_SECRET" --arg pub "$KC_PUB" --arg int "$KC_INT" --arg wiki "$WIKI_PUBLIC_URL" --argjson gid "$GID" '
    def w(x): {v:x}|tojson;
    {query:"mutation($s:[AuthenticationStrategyInput]!){authentication{updateStrategies(strategies:$s){responseResult{succeeded errorCode message}}}}",
     variables:{s:[
       {key:"local",strategyKey:"local",displayName:"Local",order:0,isEnabled:true,selfRegistration:false,domainWhitelist:[],autoEnrollGroups:[],config:[]},
       {key:"3f52a2b4-de52-4d0a-a8c5-1442e2f0e2a2",strategyKey:"oidc",displayName:"Keycloak",order:1,isEnabled:true,selfRegistration:true,domainWhitelist:[],autoEnrollGroups:[$gid],config:[
         {key:"clientId",value:w($cid)},
         {key:"clientSecret",value:w($csec)},
         {key:"authorizationURL",value:w($pub+"/protocol/openid-connect/auth")},
         {key:"tokenURL",value:w($int+"/protocol/openid-connect/token")},
         {key:"userInfoURL",value:w($int+"/protocol/openid-connect/userinfo")},
         {key:"issuer",value:w($pub)},
         {key:"logoutURL",value:w($pub+"/protocol/openid-connect/logout?client_id="+$cid+"&post_logout_redirect_uri="+($wiki|@uri))},
         {key:"emailClaim",value:w("email")},
         {key:"displayNameClaim",value:w("preferred_username")},
         {key:"mapGroups",value:w(false)},
         {key:"groupsClaim",value:w("groups")},
         {key:"skipUserProfile",value:w(false)},
         {key:"acrValues",value:w("")}
       ]}
     ]}}';
};
SRES=$(gql "$(strat_body)");
echo "strategy update: $(echo "$SRES" | jq -c '.data.authentication.updateStrategies.responseResult // .errors')";
echo "verifying stored strategies...";
gql '{"query":"{authentication{activeStrategies{key displayName isEnabled selfRegistration autoEnrollGroups}}}"}' | jq -c '.data.authentication.activeStrategies // .errors';
echo "enrolling existing users into Contributors (fixes accounts created before groups were set)...";
for uid in $(gql '{"query":"{users{list{id email}}}"}' | jq -r '.data.users.list[] | select(.id > 2) | .id'); do
  R=$(gql "{\"query\":\"mutation{groups{assignUser(groupId:$GID,userId:$uid){responseResult{succeeded message}}}}\"}");
  echo "assign user $uid: $(echo "$R" | jq -c '.data.groups.assignUser.responseResult // .errors')";
done;
echo "Wiki.js OIDC setup done.";
