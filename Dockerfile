# The site is static and the models are committed, so neither Blender nor a browser is needed here.
ARG NGINX=nginxinc/nginx-unprivileged:1.30-alpine
# The image of the release before. Its assets go along, for tabs that are open during the update. Empty: there is none.
ARG PREVIOUS=

FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY index.html tsconfig.json vite.config.ts ./
COPY scripts/pack-glb.ts scripts/
COPY public public
COPY src src
# The commit of this release, which goes along with a message of a player and with counts. Empty: no release.
ARG COMMIT=
# nginx sends the .gz next to a file. Sounds and pictures are compressed already, so they get none.
RUN pnpm build && find dist -type f \( -name '*.js' -o -name '*.css' -o -name '*.json' -o -name '*.glb' -o -name '*.html' \) -exec gzip -9 -k {} +
# The names of this release, for the build of the next one. The pattern is the one of deploy/nginx.conf.
RUN cd dist && find assets -type f | grep -E '(\.[0-9a-f]{8}\.[a-z0-9]+|-[A-Za-z0-9_-]{8}\.(js|css))(\.gz)?$' | sort > ../own-assets.txt

FROM ${PREVIOUS:-$NGINX} AS previous

# What only the release before has. Its own files, not those it had inherited, or the image would grow for ever.
FROM --platform=$BUILDPLATFORM node:24-alpine AS leftover
RUN --mount=type=bind,from=previous,target=/previous --mount=type=bind,from=build,source=/app/dist,target=/new <<'EOR'
set -eu
mkdir /www
[ -f /previous/srv/own-assets.txt ] || { echo "No release before this one."; exit 0; }
cd /previous/srv/www
while read -r file; do
  [ -e "/new/$file" ] || { mkdir -p "/www/${file%/*}"; cp -p "$file" "/www/$file"; }
done < ../own-assets.txt
echo "$(find /www -type f | wc -l) files of the release before go along."
EOR

# Runs as uid 101 and writes only to /tmp, so the root filesystem can be read-only.
FROM $NGINX
COPY deploy/nginx.conf /etc/nginx/nginx.conf
COPY --from=leftover /www /srv/www
COPY --from=build /app/dist /srv/www
# Next to the site, not in it: nobody can ask for it.
COPY --from=build /app/own-assets.txt /srv/
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
