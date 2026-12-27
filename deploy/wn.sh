#!/usr/bin/env bash
# Sets WantNote up on two Sprites, one step at a time. Read deploy/README.md first.
#   ORG=your-org bash deploy/wn.sh STEP
# Nothing here prints or stores a key on this computer.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ORG:?Set ORG first: export ORG=your-org-slug}"
ELF=wantnote-elf; SCOUT=wantnote-scout
ctl()   { ssh -T "$ORG@sprites.dev" "$@"; }                       # the control desk
on()    { local s=$1; shift; ssh -T "$s--default--$ORG@sprites.dev" "$@"; }  # inside one Sprite
ok()    { printf '✓ %s\n' "$*"; }
bad()   { printf '✗ %s\n' "$*"; exit 1; }
probe() { on "$ELF" "bash -lc 'cd ~/wantnote && node deploy/probe.mjs $*'"; }
send()  { tar cz --exclude=.DS_Store "${@:2}" | on "$1" "mkdir -p ~/wantnote && tar xz -C ~/wantnote"; }
service() { # sprite, name, command line
  # `node` on a Sprite is a small launcher that a service can't use, so the real file is looked up first.
  on "$1" "bash -lc 'export PATH=/.sprite/bin:\$PATH; N=\$(mise which node); sprite-env services create $2 --http-port 8080 -- /usr/bin/env HOME=\$HOME PORT=8080 PATH=/.sprite/bin:/opt/s2-default/bin:\$(dirname \$N):/usr/local/bin:/usr/bin:/bin WN_RELEASE=$(date +%s) $3'"
} # the changing WN_RELEASE makes the platform start the service again instead of keeping the old process
no_errors() { local out; out=$(cat); if grep -Eq '"(type":"error|error":\{)' <<<"$out"; then printf '%s\n' "$out"; bad "The platform reported an error above."; fi; }
scout_service() { service "$SCOUT" fetch "${1:-WN_DNS_GUARD=on} \$N \$HOME/wantnote/scout/server.mjs"; }

case "${1:-help}" in
check)
  fly version; ctl sprite list; ok "You are signed in to $ORG." ;;
create)
  # Made without labels (for example by an agent through the MCP connector)? Add them: fly sprites labels add -o ORG wn-elf wantnote-elf
  fly sprites create -o "$ORG" "$ELF"   --label wn-elf   --max-cpus 2 --max-ram-gb 4 --skip-console
  fly sprites create -o "$ORG" "$SCOUT" --label wn-scout --max-cpus 2 --max-ram-gb 4 --skip-console
  on "$ELF" 'bash -lc "sleep 5; node --version"' & a=$!
  on "$SCOUT" 'bash -lc "sleep 5; node --version"' & b=$!
  wait $a && wait $b && ok "Both ran at the same time." ;;
limits)
  fly sprites spend-limit set -o "$ORG" "$ELF" 0.60
  fly sprites spend-limit set -o "$ORG" "$SCOUT" 0.30
  ok "Each has a cap for this month." ;;
code)
  send "$ELF" elf shared deploy package.json
  send "$SCOUT" scout shared package.json
  printf '{"publicUrl":"https://http--%s--default--%s.sprites.app","reset":{"method":"grant"}}' "$ELF" "$ORG" | on "$ELF" "bash -lc 'node ~/wantnote/deploy/set-config.mjs'"
  service "$ELF" http "\$N \$HOME/wantnote/elf/server.mjs" | no_errors
  scout_service | no_errors
  ok "The code is running on both." ;;
grants)
  ctl "service-grant create wn-fetch --scope org --service fetch --source-label wn-elf --target-label wn-scout --description 'The elf may send the scout one job'" || true
  ctl "service-grant create wn-restore --scope org --service sprite.restore --source-label wn-elf --target-label wn-scout --description 'The elf may wipe the scout'" || true
  probe health
  if on "$SCOUT" "curl -sS -m 15 http://http--$ELF.sprite.internal/api/state" 2>/dev/null | grep -q wants; then bad "The scout can open the elf. Stop here."; fi
  ok "The elf reaches the scout, and the scout can't reach the elf." ;;
guard)
  ctl "sprite network-policy set $SCOUT --input-json '{\"rules\":[{\"domain\":\"*\",\"action\":\"allow\",\"methods\":[\"GET\",\"HEAD\"]}]}'" | no_errors
  sleep 5
  g=$(on "$SCOUT" "curl -sS -m 20 -o /dev/null -w '%{http_code}' https://example.com/" || true)
  p=$(on "$SCOUT" "curl -sS -m 20 -o /dev/null -w '%{http_code}' -X POST -d a=b https://example.com/" || true)
  echo "GET answered $g, POST answered $p"
  [ "$g" = 200 ] || bad "GET is blocked too."
  [ "$p" = 403 ] || bad "POST was not refused."
  if ! probe job; then
    echo "Trying again with the address check left to the platform."
    scout_service WN_DNS_GUARD=off | no_errors
    on "$SCOUT" 'rm -f ~/wantnote-scout-data/dirty'; sleep 3; probe job
  fi
  ok "The scout can only read." ;;
clean)
  on "$SCOUT" 'rm -f ~/wantnote-scout-data/dirty'
  ctl checkpoint "$SCOUT" clean | no_errors
  ok "Saved the clean scout." ;;
reset)
  probe reset && probe reset && ok "The scout is wiped after every page." ;;
reset-fork)
  for c in fork destroy; do ctl "service-grant create wn-$c --scope org --service sprite.$c --source-label wn-elf --target-label wn-scout --description 'The elf may $c scouts'" || true; done
  echo '{"reset":{"method":"fork"}}' | on "$ELF" "bash -lc 'node ~/wantnote/deploy/set-config.mjs'"
  probe reset && probe reset && ok "Every page gets a new scout." ;;
reset-self)
  service "$SCOUT" fetch "${DNS_GUARD:-WN_DNS_GUARD=on} WN_SELF_RESET_ID=clean-self \$N \$HOME/wantnote/scout/server.mjs" | no_errors
  on "$SCOUT" 'rm -f ~/wantnote-scout-data/dirty'
  ctl checkpoint "$SCOUT" clean-self | no_errors
  echo '{"reset":{"method":"self"}}' | on "$ELF" "bash -lc 'node ~/wantnote/deploy/set-config.mjs'"
  probe reset && probe reset && ok "The scout wipes itself after every page." ;;
save-elf)
  ctl checkpoint "$ELF" before-login | no_errors; ok "Saved the elf from before any login." ;;
claude)
  probe claude ;;
pushover)
  read -rsp 'Paste your Pushover User Key, then press Enter (it stays hidden): ' k; echo
  [[ $k =~ ^[A-Za-z0-9]{30}$ ]] || bad "A User Key has 30 letters and digits."
  printf '{"pushover":{"user":"%s"}}' "$k" | on "$ELF" "bash -lc 'node ~/wantnote/deploy/set-config.mjs'"; unset k
  service "$ELF" http "\$N \$HOME/wantnote/elf/server.mjs" >/dev/null
  probe push
  if on "$SCOUT" "bash -lc 'PATH=/.sprite/bin:\$PATH sprite-env connectors find pushover'" 2>/dev/null | grep -q '"connected"'; then bad "The scout can use Pushover. Limit the connector to $ELF."; fi
  ok "The elf can push, the scout can't." ;;
schedule)
  fly sprites automations create -o "$ORG" "$ELF" daily --cron '0 8,9 * * *' --timezone Asia/Taipei --exec --after sleep_if_woken --timeout 10m -- /bin/bash -lc 'cd ~/wantnote && $(mise which node) elf/check.mjs'
  ok "It looks every morning at 8:00, and once more at 9:00 for sites that were down." ;;
run-now)
  fly sprites automations run -o "$ORG" "$ELF" daily ;;
guard-elf)
  ctl "sprite network-policy set $ELF --input-json '{\"rules\":[{\"domain\":\"api.anthropic.com\",\"action\":\"allow\"},{\"domain\":\"platform.claude.com\",\"action\":\"allow\"}]}'" | no_errors
  sleep 5
  if probe health && probe claude && probe push; then ok "The elf can only reach Claude, the connector and the scout."
  else ctl sprite network-policy delete "$ELF"; bad "Something broke, so the rule was taken off again. Everything else still works."; fi ;;
update)
  send "$ELF" elf shared deploy package.json
  service "$ELF" http "\$N \$HOME/wantnote/elf/server.mjs" | no_errors
  ok "The elf has the new code. If scout/ or shared/ changed, run update-scout too." ;;
update-scout)
  v="clean-$(date +%m%d%H%M)"
  send "$SCOUT" scout shared package.json
  scout_service "${DNS_GUARD:-WN_DNS_GUARD=on}" | no_errors
  on "$SCOUT" 'rm -f ~/wantnote-scout-data/dirty'
  ctl checkpoint "$SCOUT" "$v" | no_errors
  printf '{"reset":{"cleanId":"%s"}}' "$v" | on "$ELF" "bash -lc 'node ~/wantnote/deploy/set-config.mjs'"
  service "$ELF" http "\$N \$HOME/wantnote/elf/server.mjs" >/dev/null
  probe reset ;;
sleep)
  ctl sprite list ;;
*)
  sed -n '2,5p' "$0"; echo "Steps in order: check create limits code grants guard clean reset save-elf claude pushover schedule run-now guard-elf" ;;
esac
