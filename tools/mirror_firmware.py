"""Mirror selected ArduPilot .apj builds from firmware.ardupilot.org into the site, so the app can download them
from its own origin (firmware.ardupilot.org does not allow direct browser downloads from other sites).

Usage: python3 tools/mirror_firmware.py firmware.json dist/fw
Never fails the build: missing builds are logged and skipped.
"""
import json, os, sys, time, urllib.request, urllib.error

cfg_path, out = sys.argv[1], sys.argv[2]
cfg = json.load(open(cfg_path))
BASE = 'https://firmware.ardupilot.org'
FILES = {'Copter': 'arducopter', 'Heli': 'arducopter-heli', 'Plane': 'arduplane', 'Rover': 'ardurover', 'Sub': 'ardusub'}

def get(url, binary=True):
    req = urllib.request.Request(url, headers={'User-Agent': 'EFRX-Configurator-mirror'})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
                return data if binary else data.decode('utf-8', 'replace').strip()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            time.sleep(2 + attempt * 3)
        except Exception:
            time.sleep(2 + attempt * 3)
    return None

entries = []
for build in cfg['builds']:
    vehicle = build['vehicle']
    top = 'Copter' if vehicle == 'Heli' else vehicle
    for release in build['releases']:
        for board in cfg['boards']:
            folder = f'{board}-heli' if vehicle == 'Heli' else board
            rel = f'{top}/{release}/{folder}'
            name = f"{FILES[vehicle]}.apj"
            apj = get(f'{BASE}/{rel}/{name}')
            if not apj:
                print(f'skip   {rel}/{name} (not on the server)')
                continue
            try:
                meta = json.loads(apj)
            except ValueError:
                print(f'skip   {rel}/{name} (not JSON)')
                continue
            version = get(f'{BASE}/{rel}/firmware-version.txt', binary=False) or ''
            git = get(f'{BASE}/{rel}/git-version.txt', binary=False) or ''
            os.makedirs(os.path.join(out, rel), exist_ok=True)
            with open(os.path.join(out, rel, name), 'wb') as f:
                f.write(apj)
            entries.append({
                'vehicle': vehicle, 'release': release, 'board': board, 'path': f'{rel}/{name}',
                'boardId': meta.get('board_id'), 'version': version.split('-')[0] if version else '',
                'versionFull': version, 'git': git.splitlines()[0].replace('commit ', '')[:12] if git else meta.get('git_identity', ''),
                'buildTime': meta.get('build_time', 0), 'size': len(apj),
            })
            print(f'mirror {rel}/{name} {len(apj) // 1024} kB {version}')

os.makedirs(out, exist_ok=True)
with open(os.path.join(out, 'index.json'), 'w') as f:
    json.dump({'generated': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'source': BASE, 'entries': entries}, f, indent=1)
print(f'{len(entries)} builds mirrored')
