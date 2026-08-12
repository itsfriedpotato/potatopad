# higher.fm — static site.
#
# There is no backend and no build step. The whole app is two hand-written HTML
# files that talk to Robinhood Chain from the browser, so this serves them and
# nothing else.
#
# Deliberately its OWN service. The repo root is linked to the Railway project
# that serves potato.fm; deploying this from there would replace a live site.
FROM nginx:1.27-alpine

# Railway assigns $PORT at runtime, so the listen directive cannot be baked in.
# nginx's entrypoint runs envsubst over /etc/nginx/templates/*.template and
# writes the result into conf.d, which is the supported way to parameterise it.
ENV PORT=8080
# Default upstream. Override on the service with a keyed endpoint; nginx's
# entrypoint substitutes it into the config at boot.
ENV UPSTREAM_RPC=https://rpc.mainnet.chain.robinhood.com
COPY nginx.conf.template /etc/nginx/templates/default.conf.template

COPY index.html      /usr/share/nginx/html/index.html
COPY app/index.html  /usr/share/nginx/html/app/index.html

EXPOSE 8080
