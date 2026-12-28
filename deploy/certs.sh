#!/bin/sh
# Run by the nginx image before nginx starts (/docker-entrypoint.d).
# nginx cannot start without a certificate, so until certbot has the real one a temporary
# self-signed one is used. Then this watches for new and renewed certificates and reloads nginx.
set -eu

live=/etc/letsencrypt/live/$DOMAIN
certs=/etc/nginx/certs
mkdir -p "$certs"
rm -f "$certs/fullchain.pem" "$certs/privkey.pem"

fingerprint() { cat "$live/fullchain.pem" 2>/dev/null | md5sum; }

use_real() {
    ln -sf "$live/fullchain.pem" "$certs/fullchain.pem"
    ln -sf "$live/privkey.pem" "$certs/privkey.pem"
}

seen=$(fingerprint)
if [ -s "$live/fullchain.pem" ]; then
    use_real
else
    echo "certs: no certificate yet, using a temporary one"
    openssl req -x509 -newkey rsa:2048 -nodes -days 7 -subj "/CN=$DOMAIN" \
        -keyout "$certs/privkey.pem" -out "$certs/fullchain.pem" 2>/dev/null
fi

(
    while sleep 30; do
        now=$(fingerprint)
        [ -s "$live/fullchain.pem" ] && [ "$now" != "$seen" ] || continue
        use_real
        if nginx -s reload; then
            seen=$now
            echo "certs: certificate loaded"
        fi
    done
) &
