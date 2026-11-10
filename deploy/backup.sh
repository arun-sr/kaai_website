#!/bin/sh
# Nightly database backup: compressed custom-format dump, keeping KEEP_DAYS days.
# Restore: see docs/Deployment_Runbook.md ("Restore from backup").
#
# Dumps contain student personal data: they are written owner-only (umask 077) and the
# directory is locked to its owner. Copy them off this server as well (see the runbook);
# a backup that lives only on the machine it protects is lost with that machine.
set -eu
umask 077
chmod 700 /backups

stamp=$(date -u +%Y%m%d-%H%M%S)
file="/backups/kaai-${stamp}.dump"
trap 'rm -f "${file}.partial"' EXIT

pg_dump --format=custom --no-owner --file="${file}.partial"
mv "${file}.partial" "${file}"
chmod 600 /backups/kaai-*.dump
echo "backup: wrote ${file} ($(du -h "${file}" | cut -f1))"

find /backups -name 'kaai-*.dump' -type f -mtime +"${KEEP_DAYS:-14}" -print -delete
# Leftovers from runs that were killed before the trap could fire.
find /backups -name 'kaai-*.dump.partial' -type f -mmin +120 -print -delete
