#!/usr/bin/env bash
# Pasang age terpin (versi + SHA-256) untuk workflow backup DB (v3.28).
#
# Bukan apt: age di Ubuntu 24.04 masih 1.1.x dan tidak mengenal kunci
# post-quantum (age1pq1...) yang kini dibuat age-keygen bawaan >= 1.3.
# Checksum = SHA-256 arsip rilis resmi FiloSottile/age v1.4.0
# (linux-amd64) dari unduhan pertama 27 Des 2026 (TOFU, belum
# diverifikasi dari sumber kedua; lihat docs/BACKUP-DB.md). Naikkan
# versi = ganti dua nilai. Memasang age (enkripsi/dekripsi) dan
# age-keygen (identitas efemeral latihan restore) dari arsip yang sama.
set -euo pipefail

AGE_VERSION=1.4.0
AGE_SHA256=63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd

work="${RUNNER_TEMP:-/tmp}/age-${AGE_VERSION}"
mkdir -p "$work"
curl -sSfLo "$work/age.tar.gz" \
  "https://github.com/FiloSottile/age/releases/download/v${AGE_VERSION}/age-v${AGE_VERSION}-linux-amd64.tar.gz"
echo "${AGE_SHA256}  $work/age.tar.gz" | sha256sum -c -
tar -xzf "$work/age.tar.gz" -C "$work"
sudo install -m 0755 "$work/age/age" /usr/local/bin/age
sudo install -m 0755 "$work/age/age-keygen" /usr/local/bin/age-keygen
age --version
age-keygen --version
