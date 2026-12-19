#!/bin/zsh
set -eu
root="$HOME/.greenpack"
if [[ ! -e "$root/status/initialized" ]]; then
 echo 'The HTTPS installation is missing. See OPERATIONS.md.'
 exit 1
fi
for job in database app https backup restore monitor queue; do
 label=ro.greenpack.$job
 if ! launchctl print "gui/$(id -u)/$label" >/dev/null 2>&1; then
  launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/$label.plist"
 fi
done
for i in {1..60}; do
 if /usr/bin/curl --noproxy '*' -fs --max-time 3 https://localhost:8443/readyz >/dev/null;then
  if [[ -s "$root/secrets/setup-code" ]];then
   open -R "$root/secrets/setup-code"
  fi
  open https://localhost:8443/
  exit 0
 fi
 sleep 1
done
echo "Check Greenpack service logs in $root/logs and certificate trust."
exit 1
