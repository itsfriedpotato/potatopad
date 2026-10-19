#!/bin/sh
# AF-113 (R3): the keeper image test. Runs deploy/image-check.mts inside each image: every script in /app/scripts
# imports and every operator command answers --help. No network, read-only root, uid 1000, no volume, no config.
#   keeper/deploy/image-test.sh                 build deploy/Dockerfile and deploy/Dockerfile.railway, check both
#   keeper/deploy/image-test.sh IMAGE [IMAGE…]  check images already built (the CI image job)
# Local builds are tagged argus-keeper-image-test:dockerfile and :dockerfile-railway and left in place.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
keeper=$(dirname "$here")
if [ $# -eq 0 ]; then
  for file in Dockerfile Dockerfile.railway; do
    tag="argus-keeper-image-test:$(printf '%s' "$file" | tr 'A-Z.' 'a-z-')"
    docker build --file "$here/$file" --tag "$tag" "$keeper"
    set -- "$@" "$tag"
  done
fi
for image in "$@"; do
  echo "== $image"
  docker run --rm --network none --read-only --tmpfs /tmp --user 1000:1000 \
    --volume "$here/image-check.mts:/check/image-check.mts:ro" "$image" node /check/image-check.mts
done
