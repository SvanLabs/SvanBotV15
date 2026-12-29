#!/usr/bin/env bash
# Once per computer: makes the key that signs our versions, and tells the updater to take no others. Needs sudo for the
# second part. Safe to run again: a key that is there stays. Undo: sudo rm /etc/svan/signer
set -euo pipefail
key=~/.config/svan-sign/key.pem
if [ ! -s "$key" ]; then
    (umask 077 && mkdir -p "$(dirname "$key")" && openssl genpkey -algorithm ed25519 -out "$key")
fi
public=$(openssl pkey -in "$key" -pubout -outform DER | tail -c 32 | od -An -v -tx1 | tr -d ' \n')
[ ${#public} = 64 ] || { echo "The key could not be read." >&2; exit 1; }
if [ "${1:-}" != trust ]; then echo "Key: $public. Offer a signed version first, then: tools/make_signer.sh trust"; exit 0; fi
# Never lock the door before a signed version has been seen: the next one would be refused.
[ -s /srv/svan/next/SIGNATURE ] || { echo "The version on offer is not signed yet." >&2; exit 1; }
sudo install -d -m 755 /etc/svan
echo "$public" | sudo tee /etc/svan/signer >/dev/null
sudo chmod 644 /etc/svan/signer
echo "The updater now takes only versions signed with this key."
