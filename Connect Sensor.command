#!/bin/bash
# Foreground serial adapter for a preconfigured local device.
set -euo pipefail
umask 077
export GP_SOCKET="$HOME/.greenpack/run/api.sock"
gateway="$HOME/.greenpack/bin/gateway"
[[ -x "$gateway" && -S "$GP_SOCKET" ]] || { echo "Start the local Greenpack service first."; exit 1; }
echo 'Choose a frame format. See IOT.md for sensor calibration and scale checks.'
echo '1  Bin percentage    2  Bin distance (mm)    3  Scale (manual)    4  Scale (operator armed)'
read -r -p 'Format number: ' choice
unset GP_EMPTY_MM GP_FULL_MM
case "$choice" in
  1) mode=bin ;;
  2) mode=bin
     read -r -p 'Empty distance in mm: ' GP_EMPTY_MM
     read -r -p 'Full distance in mm: ' GP_FULL_MM
     export GP_EMPTY_MM GP_FULL_MM ;;
  3) mode=scale ;;
  4) mode=auto-scale ;;
  *) echo 'Unknown format'; exit 1 ;;
esac
echo 'Available serial ports'
for device in /dev/cu.*; do if [[ -c "$device" ]]; then echo "$device"; fi; done
read -r -p 'Configured device path (including /dev/cu.): ' port
[[ "$port" =~ ^/dev/cu\.[^/]+$ && -c "$port" ]] || { echo 'Select a local serial port.'; exit 1; }
read -rs -p 'Paired device key (hidden): ' GP_DEVICE_KEY
echo
[[ "$GP_DEVICE_KEY" =~ ^[a-fA-F0-9]{64}$ ]] || { echo 'Check device key'; exit 1; }
export GP_DEVICE_KEY
echo 'Reading the serial stream. Control-C stops this connection.'
exec "$gateway" "$mode" < "$port"
