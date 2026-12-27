#!/usr/bin/env bash
# Secret scanning seluruh riwayat git dengan gitleaks terpin.
#
# Satu-satunya sumber versi + checksum gitleaks (v3.28, dedupe): dipakai
# job "Secret scanning (gitleaks)" di .github/workflows/deploy.yml
# (PR + push main, job verify yang required bergantung padanya) dan
# .github/workflows/secret-scan.yml (manual + mingguan). Naikkan versi =
# ganti dua nilai di bawah dari halaman rilis resmi gitleaks/gitleaks.
#
# Aturan: .gitleaks.toml. Bukti perilaku aturan dengan dummy palsu:
# scripts/check-secret-scan-rules.mjs (memakai binary gitleaks asli).
# Butuh checkout dengan fetch-depth: 0 supaya riwayat penuh terpindai.
set -euo pipefail

GITLEAKS_VERSION=8.30.1
GITLEAKS_SHA256=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb

work="${RUNNER_TEMP:-/tmp}/gitleaks-${GITLEAKS_VERSION}"
mkdir -p "$work"
curl -sSfLo "$work/gitleaks.tar.gz" \
  "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz"
echo "${GITLEAKS_SHA256}  $work/gitleaks.tar.gz" | sha256sum -c -
tar -xzf "$work/gitleaks.tar.gz" -C "$work" gitleaks
"$work/gitleaks" version

if [ "$(git rev-parse --is-shallow-repository)" = "true" ]; then
  echo "::error::Checkout dangkal: secret scan butuh fetch-depth: 0 (riwayat penuh)."
  exit 1
fi

"$work/gitleaks" git . --config .gitleaks.toml --redact --no-banner
node scripts/check-secret-scan-rules.mjs "$work/gitleaks"
