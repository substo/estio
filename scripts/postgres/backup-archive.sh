#!/bin/bash
# Called by backup-offsite.sh after acquiring the lock and making private staging.
set -euo pipefail
umask 077

if [[ $# != 3 ]]; then
    echo 'Usage: backup-archive.sh ARCHIVE STAGING_DIRECTORY AGE_RECIPIENT_FILE' >&2
    exit 2
fi
archive=$1
staging=$2
recipient=$3
[[ -d "$archive" && ! -L "$archive" ]]

files=(database.dump database.toc service-functions.tsv)
if [[ -e "$archive/erasure-watermark.json" || -L "$archive/erasure-watermark.json" ]]; then
    files+=(erasure-watermark.json)
fi
for file in "${files[@]}" SHA256SUMS; do
    if [[ ! -f "$archive/$file" || -L "$archive/$file" || ! -s "$archive/$file" ]]; then
        echo "Missing, empty or unsafe archive member: $file" >&2
        exit 1
    fi
done

# Check only expected files. Reject path traversal, duplicate or omitted entries.
# The unified exporter creates SHA256SUMS before the service grants are captured.
if ! awk -v watermark="$((${#files[@]} - 3))" '
    length($1) != 64 || $1 ~ /[^0-9a-fA-F]/ || NF != 2 || $0 != $1 "  " $2 { exit 1 }
    $2 !~ /^(database\.dump|database\.toc|service-functions\.tsv|erasure-watermark\.json)$/ { exit 1 }
    seen[$2]++ { exit 1 }
    END {
        if (!seen["database.dump"] || !seen["database.toc"] ||
            watermark != (seen["erasure-watermark.json"] ? 1 : 0)) exit 1
    }
' "$archive/SHA256SUMS"; then
    echo 'Invalid archive SHA256SUMS.' >&2
    exit 1
fi

(
    cd -- "$archive"
    shasum -a 256 -c SHA256SUMS >/dev/null
    awk '{ print }' SHA256SUMS > "$staging/SHA256SUMS"
    if ! grep -q '  service-functions\.tsv$' SHA256SUMS; then
        shasum -a 256 service-functions.tsv >> "$staging/SHA256SUMS"
    fi
)

# A private, quiescent input directory is required. Only include restore artifacts.
# pipefail prevents an incomplete tar stream from being treated as an archive.
tar -C "$archive" -cf - "${files[@]}" -C "$staging" SHA256SUMS |
    age -R "$recipient" -o "$staging/backup.tar.age"
