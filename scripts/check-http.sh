#!/usr/bin/env bash
# Check a running server: health, page, headers, a missing file, and every file the page names, by its hashed name,
# with its size, its compression and its cache header.
#   bash scripts/check-http.sh http://localhost:8080 [curl options…]
# The right sizes come from dist/ if that is the build the server has, and from the server's manifest.json otherwise.
set -euo pipefail
base="${1:?usage: check-http.sh <url> [curl options]}"; base="${base%/}"; shift
options=("$@")
here="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
failed=0
fail() { echo "FAIL $*"; failed=$((failed + 1)); }
stop() { echo "FAIL $base: $*"; exit 1; }
# gzip only: with more to choose from Cloudflare would answer in a compression of its own.
ask() { curl -sS -m 180 --compressed -H 'Accept-Encoding: gzip' ${options[@]+"${options[@]}"} "$@"; }

for _ in $(seq 20); do curl -sf -m 2 ${options[@]+"${options[@]}"} -o /dev/null "$base/healthz" && break; sleep 0.5; done
ask -f "$base/healthz" | grep -qx ok || stop "/healthz does not say ok"
ask -f -o "$tmp/page" "$base/" || stop "no page"
grep -q 'id="asset-table"' "$tmp/page" || stop "the page has no table of assets"
ask -f -o "$tmp/manifest" "$base/assets/manifest.json" || stop "no manifest.json"

# want <path> <status> <header> <value>
want() {
  local got; got="$(ask -o /dev/null -w "%{http_code} %header{$3}" "$base$1")" || true
  [ "$got" = "$2 $4" ] || fail "$1: status and $3 are '$got', not '$2 $4'"
}
policy="$(sed -n 's/.*Content-Security-Policy "\(.*\)";$/\1/p' "$here/deploy/nginx.conf")"
want / 200 content-security-policy "$policy"
want / 200 cache-control 'no-cache, no-transform'
want / 200 content-type 'text/html; charset=utf-8'
want / 200 content-encoding gzip
want /assets/manifest.json 200 cache-control no-cache
want /assets/manifest.json 200 content-type application/json
for path in /licenses.md /privacy.md; do
  want "$path" 200 cache-control no-cache
  want "$path" 200 content-type 'text/plain; charset=utf-8'
done
for path in / /licenses.md /privacy.md /assets/manifest.json; do want "$path" 200 x-content-type-options nosniff; done
# One name as the build makes them, one without a hash.
for path in /assets/no-such-file.00000000.glb /assets/no-such-file.glb; do want "$path" 404 cache-control no-store; done

# The small server for messages and counts stands behind the same name. The image of the site alone has none and says 404.
if [ "$(ask -o /dev/null -w '%{http_code}' "$base/api/healthz")" = 404 ]; then echo "     no server for messages and counts here"
else
  want /api/healthz 200 cache-control no-store
  want /api/word 405 cache-control no-store
fi

# One curl for all files, four at a time: through https a new connection for each would take longer than the files.
node - "$base" "$tmp" "$here/dist" ${options[@]+"${options[@]}"} <<'EOJ' || failed=$((failed + 1))
const { spawnSync } = require('node:child_process');
const { existsSync, readFileSync, statSync, writeFileSync } = require('node:fs');
const [base, tmp, dist, ...options] = process.argv.slice(2);
const TYPES = { glb: 'model/gltf-binary', ogg: 'audio/ogg', webp: 'image/webp', json: 'application/json', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', txt: 'text/plain; charset=utf-8' };
const SHRINKS = /\.(js|css|json|glb)$/;

const page = readFileSync(`${tmp}/page`, 'utf8');
const table = JSON.parse(/id="asset-table"[^>]*>([^<]*)</.exec(page)[1]);
const listed = new Map(JSON.parse(readFileSync(`${tmp}/manifest`, 'utf8')).assets.map((a) => [a.path, a.bytes]));
const files = [...page.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)].map((m) => ({ name: m[1] }));
for (const [plain, name] of Object.entries(table)) files.push({ name: `assets/${name}`, bytes: listed.get(plain) ?? -1 });
// Another build's dist/ knows nothing about this server. An image names its release in the page, dist/ does not.
const plain = (html) => html.replace(/ data-build="[^"]*"/, '');
const own = existsSync(`${dist}/index.html`) && plain(readFileSync(`${dist}/index.html`, 'utf8')) === plain(page);
if (own) for (const f of files) f.bytes = statSync(`${dist}/${f.name}`, { throwIfNoEntry: false })?.size ?? -1;

writeFileSync(`${tmp}/list`, files.map((f, i) => `url = "${base}/${f.name}"\noutput = "${tmp}/${i}"\n`).join(''));
const said = spawnSync('curl', ['-sS', '--no-progress-meter', '--parallel', '--parallel-max', '4', '-m', '180', '--compressed', '-H', 'Accept-Encoding: gzip', ...options, '-K', `${tmp}/list`,
  '-w', '%{filename_effective}|%{http_code}|%{size_download}|%header{content-encoding}|%header{cache-control}|%header{x-content-type-options}|%header{content-type}\n'], { encoding: 'utf8' });
process.stdout.write(said.stderr);
const answers = new Map(said.stdout.split('\n').map((line) => line.split('|')).map(([file, ...rest]) => [file, rest]));
let bad = 0, whole = 0, sent = 0;
files.forEach((f, i) => {
  const [code, wire, encoding, cache, sniff, type] = answers.get(`${tmp}/${i}`) ?? ['none'];
  const size = statSync(`${tmp}/${i}`, { throwIfNoEntry: false })?.size ?? 0;
  const wrong = [];
  if (code !== '200') wrong.push(`status ${code}`);
  else {
    if (f.bytes === undefined ? size === 0 : size !== f.bytes) wrong.push(`${size} bytes, not ${f.bytes ?? 'more'}`);
    if (encoding !== (SHRINKS.test(f.name) ? 'gzip' : '')) wrong.push(`compression '${encoding}'`);
    if (cache !== 'public, max-age=31536000, immutable') wrong.push(`cache-control '${cache}'`);
    if (sniff !== 'nosniff') wrong.push('no nosniff');
    if (type !== TYPES[f.name.split('.').pop()]) wrong.push(`type '${type}'`);
  }
  whole += size; sent += Number(wire) || 0;
  if (wrong.length) { bad++; console.log(`FAIL /${f.name}: ${wrong.join(', ')}`); }
});
const mb = (n) => `${(n / 1e6).toFixed(1)} MB`;
console.log(`     ${files.length - bad} of ${files.length} files as they should be, ${mb(whole)}, ${mb(sent)} as sent. Sizes compared with ${own ? 'dist/' : "the server's manifest.json, which does not list scripts and styles"}.`);
process.exit(bad ? 1 : 0);
EOJ

[ "$failed" = 0 ] || stop "see above"
echo "ok   $base"
