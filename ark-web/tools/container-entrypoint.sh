#!/bin/sh
# One image, two services. Which one this container is comes from SERVICE_ROLE.
#
# 🔴 WHY A SWITCH RATHER THAN TWO CONFIG FILES. The first attempt at this was
# `railway.keeper.json` with a different startCommand, which is the obvious
# shape and does not survive contact with Railway: selecting a config file is a
# per-service SETTING in the dashboard, not something `railway up` can be told,
# so a second service created from the CLI silently used railway.json and came
# up as a second copy of the website. A variable is the thing the CLI can
# actually set, so the variable is what decides.
#
# `contracts-ark/tools/container-entrypoint.sh` does the same job for the
# sweeper and the fee keeper, for the same reason.

set -e

case "${SERVICE_ROLE:-web}" in
  keeper)
    echo "[entrypoint] SERVICE_ROLE=keeper"

    # 🔴 A HEALTH PORT, BECAUSE THE KEEPER SHARES railway.json WITH THE WEBSITE
    # AND THAT FILE CARRIES healthcheckPath "/". A process that serves no HTTP
    # fails that check, gets killed, restarts, and fails it again - a crash loop
    # whose cause is a config file it never reads. Rather than strip the
    # healthcheck from the WEB service to accommodate this one, the keeper
    # answers.
    #
    # It is not decoration. A keeper that has stopped is invisible: the board
    # does not error, its 24h column just empties three hours later. This makes
    # "is it running" a question something can answer, and it is the only reason
    # Railway will restart it when it dies.
    node -e '
      const http = require("http");
      const started = Date.now();
      http.createServer((_, res) => {
        res.writeHead(200, {"content-type": "application/json"});
        res.end(JSON.stringify({role: "keeper", upSeconds: Math.round((Date.now() - started) / 1000)}));
      }).listen(process.env.PORT || 3100, "0.0.0.0");
    ' &

    # `exec` so the keeper is PID 1: it receives SIGTERM directly on a redeploy
    # and gets to finish the window it is writing instead of being killed
    # through a shell that forwards nothing.
    exec npx tsx tools/pnl-keeper/index.ts --loop "${KEEPER_LOOP_SECONDS:-300}"
    ;;
  *)
    echo "[entrypoint] SERVICE_ROLE=${SERVICE_ROLE:-web} (website)"
    exec npx next start -p "${PORT:-3100}" -H 0.0.0.0
    ;;
esac
