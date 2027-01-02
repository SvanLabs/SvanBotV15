#!/bin/sh
# Once per computer, as root, after tools/ship.sh: puts the version in /srv/svan/next in place and
# starts the bots, the website and the updater. From then on versions arrive by themselves or by
# the button on the website, without root. Safe to run again. Restarts the bots.
set -eu
[ "$(id -u)" = 0 ] || { echo "Run it with sudo." >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
bots_home=$(getent passwd bots | cut -d: -f6)
case "$bots_home" in
    /*) ;;
    *) echo "User bots does not exist or has a non-absolute home directory." >&2; exit 1 ;;
esac
home=$bots_home/svanbot-v15
next=/srv/svan/next
[ -d "$next" ] && [ ! -L "$next" ] && [ -x "$next/svan-update" ] && [ ! -L "$next/svan-update" ] || { echo "Nothing to install in $next: run tools/ship.sh first." >&2; exit 1; }
for dir in "$home" /var/lib/svan-update; do
    [ ! -L "$dir" ] || { echo "Refusing to use symlinked directory: $dir" >&2; exit 1; }
done
install -d -o bots -g bots -m 700 "$home" /var/lib/svan-update
# Checks the version file by file and lets it test itself before anything is touched.
runuser -u bots -- env SVAN_HOME="$home" SVAN_NEXT="$next" SVAN_DESK=/var/lib/svan-update "$next/svan-update" --first
systemctl disable --now svan-update.path 2>/dev/null || true
rm -f /etc/systemd/system/svan-update.path /usr/local/lib/svan/update.sh
install -m 644 "$here/svan-bot.service" "$here/svan-web.service" "$here/svan-update.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable svan-bot svan-web svan-update
systemctl restart svan-bot svan-web svan-update
sleep 5
rc=0
status_out=$(systemctl --no-pager --lines=0 status svan-bot svan-web svan-update) || rc=$?
printf '%s\n' "$status_out" | grep -E '^●|Active:' || true
if [ ! -s /etc/svan/signer ]; then
    cat >&2 <<'EOF'
WARNING: /etc/svan/signer is not installed; svan-update will accept unsigned offers.
Once a signed offer is in /srv/svan/next/SIGNATURE, lock updates to your trusted signer:
  tools/make_signer.sh trust
After locking, you can also set SVAN_REQUIRE_SIGNER=1 so a missing signer is refused.
EOF
fi
exit "$rc"
