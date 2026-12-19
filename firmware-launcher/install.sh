#!/bin/sh
# Puts the launcher, or one app, on the board over USB.
#
#   ./install.sh launcher                 the launcher and the board's layout (do this first)
#   ./install.sh 0 path/to/app.bin        an app into slot 0, 1 or 2
#
# Load ESP-IDF first:  . ~/esp/esp-idf/export.sh
set -e
cd "$(dirname "$0")"
PORT=${PORT:-$(ls /dev/cu.usbmodem* 2>/dev/null | head -1)}
[ -n "$PORT" ] || { echo "No board found. Plug it in by USB (or set PORT=...)."; exit 1; }

case "$1" in
launcher)
    # Also writes the bootloader, the layout, and a blank "which slot next" record.
    idf.py -p "$PORT" flash
    ;;
0|1|2)
    [ -f "$2" ] || { echo "No such file: $2"; exit 1; }
    # Slots are 4 MB each and start after the launcher: see partitions.csv.
    SIZE=$(wc -c < "$2")
    [ "$SIZE" -le 4194304 ] || { echo "$2 is larger than a 4 MB slot."; exit 1; }
    OFFSET=$(printf '0x%x' $((0x220000 + $1 * 0x400000)))
    python -m esptool --chip esp32s3 -p "$PORT" write_flash "$OFFSET" "$2"
    ;;
*)
    sed -n '2,7p' "$0"; exit 1
    ;;
esac
