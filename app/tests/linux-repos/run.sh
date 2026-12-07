#!/usr/bin/env bash
# Installs the deb and rpm packages of three releases on several distributions and updates
# them through the signed APT and DNF repositories: beta.1 is installed from its file, which
# registers the beta repository; the system then upgrades to beta.2 and to the stable
# release. Removing the package must remove the repository again.
#
# Usage: app/tests/linux-repos/run.sh <work dir> <beta.1 dir> <beta.2 dir> <stable dir>
# The package folders hold the x64 deb and rpm files. GNUPGHOME holds the repository key.
set -euo pipefail

root="$(cd "$(dirname "$0")/../../.." && pwd)"
work="$1"
dirs=("$2" "$3" "$4")
versions=(0.0.1-beta.1 0.0.1-beta.2 0.0.1)
channels=(beta beta stable)
slug=$(node -p "require('$root/brand.json').slug")
product=$(node -p "require('$root/brand.json').productName")
env_prefix=$(printf '%s' "$slug" | tr 'a-z-' 'A-Z_')
port=8137
base="http://127.0.0.1:$port"
site="$work/site"
failures=0

check() { # description, expected, actual
  if [ "$2" = "$3" ]; then
    echo "ok    $1: $3"
  else
    echo "FAIL  $1: expected '$2', got '$3'"
    failures=$((failures + 1))
  fi
}

# Publishes the given releases (indexes into the arrays above) in the site folder.
publish() {
  local specs=()
  for i in "$@"; do
    specs+=("${versions[$i]}:${channels[$i]}:${dirs[$i]}")
    mkdir -p "$site/download/v${versions[$i]}"
    cp "${dirs[$i]}"/*.rpm "$site/download/v${versions[$i]}/"
  done
  node "$root/tools/linux-repo/repo.ts" build --site "$site" --download-base "$base/download/" "${specs[@]}" >/dev/null
}

mkdir -p "$site"
for dir in "${dirs[@]}"; do node "$root/tools/linux-repo/repo.ts" sign-rpms "$dir" >/dev/null; done
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$site" >"$work/http.log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true; docker rm -f repo-test >/dev/null 2>&1 || true' EXIT
sleep 1
if ! kill -0 "$server" 2>/dev/null; then
  echo "The repository server could not start; is port $port in use?" >&2
  exit 1
fi

# The Ubuntu containers use the mirror of the runner, where it has one of its own: the default
# archive can be slow or out of reach from the runner while that mirror is close to it. Newer
# runner images list their mirrors in apt-mirrors.txt instead of the sources. When the runner
# had to leave the Ubuntu mirrors (tools/ci/apt-install.sh), the containers use the mirror it
# chose, over plain HTTP since the images carry no certificates; apt checks the signatures.
# Only the mirror of an Azure runner is taken over: the regional mirror of an EC2 runner answers
# the many downloads of the containers with 503 Service Unavailable, so they keep the archive.
if [ -n "${UBUNTU_MIRROR:-}" ]; then
  ubuntu_mirror=${UBUNTU_MIRROR/#https:/http:}
else
  ubuntu_mirror=$(grep -rhoE 'https?://azure\.archive\.ubuntu\.com' /etc/apt/sources.list /etc/apt/sources.list.d /etc/apt/apt-mirrors.txt 2>/dev/null | head -1 || true)
  [ -z "$ubuntu_mirror" ] || ubuntu_mirror="$ubuntu_mirror/ubuntu"
fi

# Each part says when it starts: a runner whose network is slow shows in where the time goes.
part() { echo "$(date -u +%T) $*"; }

for image in ubuntu:22.04 ubuntu:24.04 debian:12 debian:13; do
  part "$image: pull"
  "$root/tools/ci/pull-images.sh" "$image"
  docker rm -f repo-test >/dev/null 2>&1 || true
  docker run -d --name repo-test --network host -v "$work:$work:ro" -v "${dirs[0]}:/packages:ro" "$image" sleep 3600 >/dev/null
  # The lists of a distribution mirror fail to load for a while when the mirror is being
  # updated, so a container reads them up to three times; it also retries the download of a
  # package, as the runners do, and an install whose packages the mirror does not have yet.
  inside() {
    docker exec -e DEBIAN_FRONTEND=noninteractive repo-test bash -c \
      "refresh() { for _ in 1 2; do apt-get update -qq >/dev/null 2>&1 && return; sleep 20; done; apt-get update -qq >/dev/null; }; retry() { for _ in 1 2; do \"\$@\" && return; sleep 30; refresh; done; \"\$@\"; }; $1"
  }
  # A download that stalls ends after 30 seconds instead of 120 and is tried again. The image
  # deletes what apt fetched each time apt reads the lists; without that, a new try goes on where
  # the last one stopped.
  inside "echo 'Acquire::Retries \"5\"; Acquire::http::Timeout \"30\"; Acquire::https::Timeout \"30\";' >/etc/apt/apt.conf.d/80-retries && rm -f /etc/apt/apt.conf.d/docker-clean"
  if [ -n "$ubuntu_mirror" ]; then
    inside "sed -i -E 's#https?://(archive|security)\.ubuntu\.com/ubuntu#$ubuntu_mirror#g' /etc/apt/sources.list /etc/apt/sources.list.d/*.sources 2>/dev/null || true"
  fi
  publish 0
  part "$image: install beta.1"
  # apt ends a download that stalls, but not one that only trickles: on 2026-12-07 the packages
  # for ubuntu:22.04 took 26 minutes from the Azure mirror, and the job ran out of time. So they
  # are fetched first, for at most five minutes a try, and an Ubuntu container turns from the
  # Azure mirror to the archive for the next try.
  fetched=no
  for try in 1 2 3; do
    if [ "$try" != 1 ]; then
      part "$image: fetch the packages again"
      sleep 20
      case $ubuntu_mirror in
        *azure.archive.ubuntu.com*) inside "sed -i 's#$ubuntu_mirror#http://archive.ubuntu.com/ubuntu#g' /etc/apt/sources.list /etc/apt/sources.list.d/*.sources 2>/dev/null || true" ;;
      esac
    fi
    inside "timeout 300 bash -c 'apt-get update -qq && apt-get install -y -qq --download-only /packages/*.deb' >/dev/null" && { fetched=yes; break; }
  done
  if [ "$fetched" = no ]; then
    echo "The packages for $image could not be fetched in three tries of five minutes each" >&2
    exit 1
  fi
  inside "refresh && retry env ${env_prefix}_REPO_URL=$base apt-get install -y -qq /packages/*.deb >/dev/null"
  check "$image installs beta.1 from its file" "0.0.1~beta.1" "$(inside "dpkg-query -W -f='\${Version}' $slug")"
  check "$image registers the beta repository" "Suites: beta" "$(inside "grep Suites /etc/apt/sources.list.d/$slug.sources")"
  publish 0 1
  inside "refresh && retry apt-get install -y -qq --only-upgrade $slug >/dev/null"
  check "$image upgrades to beta.2" "0.0.1~beta.2" "$(inside "dpkg-query -W -f='\${Version}' $slug")"
  check "$image keeps the command after the upgrade" "/opt/$product/$slug" "$(inside "readlink -f /usr/bin/$slug")"
  publish 1 2
  inside "refresh && retry apt-get install -y -qq --only-upgrade $slug >/dev/null"
  check "$image upgrades to the stable release" "0.0.1" "$(inside "dpkg-query -W -f='\${Version}' $slug")"
  inside "apt-get purge -y -qq $slug >/dev/null"
  check "$image removes the repository" "gone" "$(inside "test -e /etc/apt/sources.list.d/$slug.sources && echo present || echo gone")"
done

"$root/tools/ci/pull-images.sh" fedora:latest
latest=$(docker run --rm fedora:latest bash -c '. /etc/os-release; echo "$VERSION_ID"')
for image in "fedora:$latest" "fedora:$((latest - 1))"; do
  part "$image: pull"
  "$root/tools/ci/pull-images.sh" "$image"
  docker rm -f repo-test >/dev/null 2>&1 || true
  docker run -d --name repo-test --network host -v "$work:$work:ro" -v "${dirs[0]}:/packages:ro" "$image" sleep 3600 >/dev/null
  inside() { docker exec repo-test bash -c "$1"; }
  # rpm reports what the package's scripts print, errors included, without failing the
  # transaction; ours must print nothing. A report follows the line that names the script
  # and its package; dependencies may print their own. Prints the number of our reports.
  scripts() {
    inside "$1" 2>&1 >/dev/null | grep -A1 -E "scriptlet: $slug-[0-9]" | grep -c '^>>> Scriptlet output' || true
  }
  publish 0
  check "$image runs the scripts of beta.1 without output" 0 \
    "$(scripts "${env_prefix}_REPO_URL=$base dnf install -y -q /packages/*.rpm")"
  check "$image installs beta.1 from its file" "0.0.1~beta.1" "$(inside "rpm -q --qf '%{VERSION}' $slug")"
  check "$image registers the beta repository" "baseurl=$base/rpm/beta" "$(inside "grep baseurl /etc/yum.repos.d/$slug.repo")"
  publish 0 1
  check "$image runs the scripts of the upgrade to beta.2 without output" 0 \
    "$(scripts "dnf upgrade -y -q --refresh $slug")"
  check "$image upgrades to beta.2" "0.0.1~beta.2" "$(inside "rpm -q --qf '%{VERSION}' $slug")"
  check "$image keeps the command after the upgrade" "/opt/$product/$slug" "$(inside "readlink -f /usr/bin/$slug")"
  publish 1 2
  check "$image runs the scripts of the upgrade to the stable release without output" 0 \
    "$(scripts "dnf upgrade -y -q --refresh $slug")"
  check "$image upgrades to the stable release" "0.0.1" "$(inside "rpm -q --qf '%{VERSION}' $slug")"
  check "$image keeps the command after the second upgrade" "/opt/$product/$slug" "$(inside "readlink -f /usr/bin/$slug")"
  check "$image runs the scripts of the removal without output" 0 "$(scripts "dnf remove -y -q $slug")"
  check "$image removes the repository" "gone" "$(inside "test -e /etc/yum.repos.d/$slug.repo && echo present || echo gone")"
done

if [ "$failures" -gt 0 ]; then
  echo "$failures check(s) failed"
  exit 1
fi
echo "All repository checks passed"
