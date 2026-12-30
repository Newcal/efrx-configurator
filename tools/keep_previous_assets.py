"""Copy the live site's hashed assets into the new build before deploying.

GitHub Pages caches index.html for up to 10 minutes, and an open app keeps its old version until the user presses
Update. Both still ask for the previous build's hashed files, which a plain deploy deletes, giving a black page.
Keeping the previous build's assets next to the new ones avoids that. The new service worker does not precache them.

Usage: python3 tools/keep_previous_assets.py https://newcal.github.io/efrx-configurator dist
Never fails the build.
"""
import json, os, re, sys, urllib.request

base, dist = sys.argv[1].rstrip('/'), sys.argv[2]

def get(url):
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'EFRX-Configurator-deploy', 'Cache-Control': 'no-cache'})
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.read()
    except Exception as e:
        print(f'skip {url}: {e}')
        return None

sw = get(f'{base}/sw.js?t=deploy')
m = re.search(rb'const FILES = (\[.*?\]);', sw or b'', re.S)
if not m:
    print('no previous service worker file list, nothing kept')
    sys.exit(0)
kept = 0
for f in json.loads(m.group(1)):
    if not f.startswith('./assets/'):
        continue
    rel = f[2:]
    out = os.path.join(dist, rel)
    if os.path.exists(out):
        continue
    data = get(f'{base}/{rel}')
    if data is None:
        continue
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'wb') as fh:
        fh.write(data)
    kept += 1
print(f'kept {kept} assets of the previous build')
