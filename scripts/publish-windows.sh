#!/usr/bin/env bash
# Run only in the private release job, with the verified Windows files in cwd.
set -euo pipefail
trap 'echo "Release validation failed on line $LINENO" >&2' ERR
[[ $VERSION =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]
[[ $SOURCE_SHA =~ ^[0-9a-f]{40}$ && $EXPECTED_SHA256 =~ ^[0-9a-f]{64}$ ]]
tag="v$VERSION"
case "$GITHUB_REF" in
  refs/heads/main|"refs/tags/$tag") ;;
  *) echo 'Unexpected branch or tag/version mismatch' >&2; exit 1 ;;
esac
case "$MODE" in
  unsigned) suffix=-unsigned; status='Sin firma Authenticode. SmartScreen puede mostrar un aviso de editor desconocido.' ;;
  signed) suffix=''; status='Firma Authenticode verificada. Comprueba también el editor antes de instalar.' ;;
  *) exit 1 ;;
esac
exe="Plane-Desktop-$VERSION-x64$suffix.exe"
[[ -f $exe && ! -L $exe && -f SHA256SUMS.txt && ! -L SHA256SUMS.txt ]]
[[ $(tr -d '\r' < SHA256SUMS.txt) == "$EXPECTED_SHA256  $exe" ]]
printf '%s  %s\n' "$EXPECTED_SHA256" "$exe" > SHA256SUMS.txt
sha256sum --check --strict SHA256SUMS.txt
repo="repos/$GITHUB_REPOSITORY"
gh api "$repo" | jq -e '.private == true' >/dev/null
# An existing tag must never be repointed to different code.
refs=$(gh api "$repo/git/matching-refs/tags/$tag" | jq -r '.[].ref')
if grep -Fxq "refs/tags/$tag" <<< "$refs"; then
  [[ $(gh api "$repo/commits/refs/tags/$tag" --jq '.sha') == "$SOURCE_SHA" ]]
elif [[ $GITHUB_REF != refs/heads/main ]]; then
  exit 1
fi
flags=()
if [[ $VERSION == *-* ]]; then flags+=(--prerelease); fi
notes="Cliente independiente de Plane. $status

${CHANGELOG:-}

[Pruebas de Windows y Microsoft Defender](https://github.com/$GITHUB_REPOSITORY/actions/runs/$BUILD_RUN). Instalación automática sin detecciones en la VM. Compara el instalador con SHA256SUMS.txt antes de ejecutarlo. No desactives las protecciones de Windows.

SHA-256: \`$EXPECTED_SHA256\`"
# No --clobber: never replace previous releases or their assets.
gh release create "$tag" --repo "$GITHUB_REPOSITORY" --target "$SOURCE_SHA" "${flags[@]}" \
  --title "Plane Desktop $tag · Windows x64" --notes "$notes" "$exe" SHA256SUMS.txt
gh api "$repo/releases/tags/$tag" | jq -e --arg exe "$exe" --arg digest "sha256:$EXPECTED_SHA256" '
  .draft == false and (.assets | any(.name == $exe and .state == "uploaded" and .digest == $digest))
  and (.assets | any(.name == "SHA256SUMS.txt" and .state == "uploaded"))'
