#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export PATH="$work:$PATH" LOG="$work/events"
sed -e "s|/home/ubuntu/trip-tracker|$work|" \
    -e "s|/run/trip-tracker-release|$work/release|" \
    -e "s|/usr/local/sbin/trip-tracker-test-compose-access|$work/access|" \
    -e "s|/usr/local/sbin/trip-tracker-test-backup|$work/check|" \
    docker/deploy-production.sh > "$work/deploy"
cat > "$work/access" <<'ACCESS'
#!/bin/sh
test -z "${TT_RELEASE_CHECKED:-}" || exit 1
test ! -f release.approved || exit 1
echo access >> "$LOG"
exit "$ACCESS_RESULT"
ACCESS
cat > "$work/check" <<'CHECK'
#!/bin/sh
test -z "${TT_RELEASE_CHECKED:-}" || exit 1
echo "tests $*" >> "$LOG"
exit "$RESULT"
CHECK
cat > "$work/docker" <<'DOCKER'
#!/bin/sh
test "$TT_RELEASE_CHECKED" = 1 || exit 1
case "$*" in
  *--no-deps*) test ! -f release.approved || exit 1 ;;
  *) test -f release.approved || exit 1 ;;
esac
echo "docker $*" >> "$LOG"
DOCKER
echo '#!/bin/sh' > "$work/timeout"
echo 'shift; exec "$@"' >> "$work/timeout"
chmod +x "$work/timeout"
ln -s /usr/bin/true "$work/flock"
chmod +x "$work/access" "$work/check" "$work/docker"
for mode in all api web; do
  : > "$LOG"
  if ACCESS_RESULT=17 RESULT=0 sh "$work/deploy" "$mode"; then exit 1; fi
  test "$(cat "$LOG")" = access
  test ! -f "$work/release.approved"
  : > "$LOG"
  if ACCESS_RESULT=0 RESULT=17 sh "$work/deploy" "$mode"; then exit 1; fi
  test "$(cat "$LOG")" = "$(printf 'access\ntests --production')"
  : > "$LOG"
  ACCESS_RESULT=0 RESULT=0 sh "$work/deploy" "$mode"
  test "$(head -2 "$LOG")" = "$(printf 'access\ntests --production')"
  test "$(wc -l < "$LOG")" -eq 3
  grep -q '^docker compose .* up ' "$LOG"
  if [ "$mode" = web ]; then grep -q -- '--no-deps web$' "$LOG"; fi
  test ! -f "$work/release.approved"
  echo "PASS $mode"
done
