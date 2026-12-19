#!/bin/bash
# Offline launcher. The recovery worker requires native confirmation before activation.
set -euo pipefail
export GP_HOME="$HOME/.greenpack"
cd "$GP_HOME"
for job in database https;do
 if ! launchctl print "gui/$(id -u)/ro.greenpack.$job" >/dev/null 2>&1;then
  launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/ro.greenpack.$job.plist"
 fi
done
for i in {1..45};do
 if bin/pg_isready -h "$GP_HOME/run" -U postgres -d postgres -q;then break;fi
 sleep 1
done
echo 'Preparing the newest encrypted local recovery point. Confirm in the Mac dialog to proceed.'
bin/dr recover local latest
if curl --noproxy '*' -fsS --max-time 5 https://localhost:8443/readyz >/dev/null;then
 if [[ -s secrets/setup-code ]];then open -R "$GP_HOME/secrets/setup-code";fi
 open https://localhost:8443/
fi
