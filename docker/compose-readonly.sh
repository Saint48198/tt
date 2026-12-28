#!/bin/sh
# Forward Docker plugin metadata and all arguments to Ubuntu's packaged Compose.
set -eu
readonly_command() {
  [ "${1:-}" = compose ] || return 1
  shift
  while [ "$#" -gt 0 ]; do
    case "$1" in
      ps|logs|images|top|port|config|ls|events|version) return 0 ;;
      -f|--file|-p|--project-name|--project-directory|--env-file|--profile|--ansi|--progress|--parallel)
        [ "$#" -ge 2 ] || return 1
        shift 2 ;;
      --file=*|--project-name=*|--project-directory=*|--env-file=*|--profile=*|--ansi=*|--progress=*|--parallel=*|--dry-run|--compatibility)
        shift ;;
      *) return 1 ;;
    esac
  done
  return 1
}
if readonly_command "$@"; then
  export TT_RELEASE_CHECKED=readonly
  if [ "$PWD" = /home/ubuntu/trip-tracker ] && [ -z "${COMPOSE_ENV_FILES:-}" ]; then
    export COMPOSE_ENV_FILES="$PWD/docker/compose.env"
  fi
fi
exec /usr/libexec/docker/cli-plugins/docker-compose "$@"
