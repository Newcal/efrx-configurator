import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { vehicle } from '../../vehicle/vehicle';
import { MAV_CMD } from '../../mavlink/enums';
import {
  COMMANDS, FRAME_ABS, FRAME_NAME, FRAME_REL, FRAME_TERRAIN, clearMission, downloadMission, hasPosition, missionDistance, newItem,
  parseWaypointsFile, toWaypointsFile, uploadMission,
} from '../../vehicle/mission';
import type { MissionItem } from '../../vehicle/mission';
import { ConfirmButton, downloadText, pickParam } from '../edits';
import { IconDownload, IconInfo, IconUpload, IconWarn } from '../icons';

// Plan state lives at module level so it survives tab switches.
const plan = signal<MissionItem[]>([]);
const selected = signal(-1);
const dirty = signal(false);
const busy = signal<{ label: string; n: number; total: number } | null>(null);
const notice = signal<{ kind: 'ok' | 'error'; text: string } | null>(null);
const defaultAlt = signal(30);
const baseLayer = signal<'map' | 'sat'>('sat');

const TILES = {
  map: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', max: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' },
  sat: { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', max: 19, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' },
};

const PERTH: [number, number] = [-31.9523, 115.8613];

function setPlan(next: MissionItem[], keepClean = false): void {
  plan.value = next;
  if (!keepClean) dirty.value = true;
}

function homeItem(): MissionItem {
  const h = vehicle.home.value ?? vehicle.position.value;
  return { ...newItem(16, h?.lat ?? 0, h?.lon ?? 0, 0), frame: FRAME_ABS };
}

/** Plan always starts with home at index 0, like ArduPilot stores it. */
function ensureHome(list: MissionItem[]): MissionItem[] {
  return list.length ? list : [homeItem()];
}

function homeOf(list: MissionItem[]): { lat: number; lon: number } | null {
  const h = list[0];
  if (h && (h.lat || h.lon)) return h;
  const v = vehicle.home.value ?? vehicle.position.value;
  return v ? { lat: v.lat, lon: v.lon } : null;
}

function addAt(lat: number, lon: number): void {
  const list = ensureHome(plan.value).slice();
  const last = [...list].reverse().find((it, i) => i < list.length - 1 && hasPosition(it));
  const item = newItem(16, lat, lon, last?.alt ?? defaultAlt.value);
  const at = selected.value > 0 && selected.value < list.length - 1 ? selected.value + 1 : list.length;
  list.splice(at, 0, item);
  setPlan(list);
  selected.value = at;
}

function addCommand(command: number): void {
  const list = ensureHome(plan.value).slice();
  const h = homeOf(list);
  let item = newItem(command, 0, 0, command === 22 ? defaultAlt.value : 0);
  if (command === 21 && h) item = newItem(21, 0, 0, 0);
  if (command === 178) item = { ...item, p1: 1, p2: 5, p3: -1 };
  if (command === 206) item = { ...item, p1: 20 };
  const at = command === 22 ? 1 : selected.value > 0 ? selected.value + 1 : list.length;
  list.splice(at, 0, item);
  setPlan(list);
  selected.value = at;
}

function update(i: number, patch: Partial<MissionItem>): void {
  const list = plan.value.slice();
  list[i] = { ...list[i], ...patch };
  setPlan(list);
}

function remove(i: number): void {
  if (i <= 0) return;
  const list = plan.value.slice();
  list.splice(i, 1);
  setPlan(list);
  selected.value = Math.min(i, list.length - 1);
  if (selected.value === 0) selected.value = -1;
}

function move(i: number, d: number): void {
  const j = i + d;
  if (i <= 0 || j <= 0 || j >= plan.value.length) return;
  const list = plan.value.slice();
  [list[i], list[j]] = [list[j], list[i]];
  setPlan(list);
  selected.value = j;
}

async function readFromFc(): Promise<void> {
  notice.value = null;
  busy.value = { label: 'Reading', n: 0, total: 0 };
  try {
    const items = await downloadMission((n, total) => { busy.value = { label: 'Reading', n, total }; });
    setPlan(ensureHome(items), true);
    dirty.value = false;
    selected.value = -1;
    notice.value = { kind: 'ok', text: items.length > 1 ? `Read ${items.length - 1} mission items from the flight controller.` : 'The flight controller has no mission loaded.' };
  } catch (e) {
    notice.value = { kind: 'error', text: (e as Error).message };
  }
  busy.value = null;
}

async function writeToFc(): Promise<void> {
  notice.value = null;
  const list = ensureHome(plan.value).slice();
  if (!list[0].lat && !list[0].lon) list[0] = homeItem();
  busy.value = { label: 'Writing', n: 0, total: list.length };
  try {
    await uploadMission(list, (n, total) => { busy.value = { label: 'Writing', n, total }; });
    dirty.value = false;
    notice.value = { kind: 'ok', text: `Wrote ${list.length - 1} mission items. Read back to verify.` };
  } catch (e) {
    notice.value = { kind: 'error', text: (e as Error).message };
  }
  busy.value = null;
}

async function clearFc(): Promise<void> {
  notice.value = null;
  busy.value = { label: 'Clearing', n: 0, total: 0 };
  try {
    await clearMission();
    notice.value = { kind: 'ok', text: 'Mission cleared on the flight controller. The plan here is unchanged.' };
  } catch (e) {
    notice.value = { kind: 'error', text: (e as Error).message };
  }
  busy.value = null;
}

/** Cruise speed in m/s for the time estimate. */
function cruiseSpeed(): number {
  if (vehicle.family.value === 'plane') {
    const a = pickParam('AIRSPEED_CRUISE');
    if (a) return vehicle.param(a) ?? 15;
    const t = vehicle.param('TRIM_ARSPD_CM');
    return t ? t / 100 : 15;
  }
  if (vehicle.family.value === 'rover') return vehicle.param('WP_SPEED') ?? 2;
  return (vehicle.param('WPNAV_SPEED') ?? 1000) / 100;
}

function fmtDist(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;
}

function fmtTime(s: number): string {
  const m = Math.floor(s / 60);
  return m ? `${m} min ${Math.round(s % 60)} s` : `${Math.round(s)} s`;
}

function label(it: MissionItem): string {
  return COMMANDS[it.command]?.name ?? `MAV_CMD ${it.command}`;
}

// ---------------------------------------------------------------- map

function wpIcon(n: number, it: MissionItem, sel: boolean): L.DivIcon {
  const cls = `wp-icon${sel ? ' sel' : ''}${it.command !== 16 && it.command !== 82 ? ' cmd' : ''}`;
  return L.divIcon({ className: '', html: `<div class="${cls}">${n}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] });
}

const HOME_ICON = L.divIcon({ className: '', html: '<div class="wp-icon home">H</div>', iconSize: [28, 28], iconAnchor: [14, 14] });

function vehicleIcon(): L.DivIcon {
  return L.divIcon({
    className: 'veh-icon',
    html: '<svg width="34" height="34" viewBox="-17 -17 34 34" aria-hidden="true"><path d="M0,-14 L10,11 L0,5 L-10,11 Z" fill="#ff2bd6" stroke="#0a0c10" stroke-width="2"/></svg>',
    iconSize: [34, 34], iconAnchor: [17, 17],
  });
}

function MissionMap() {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const tiles = useRef<L.TileLayer | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const veh = useRef<L.Marker | null>(null);
  const fitted = useRef(false);

  useEffect(() => {
    const m = L.map(el.current!, { zoomControl: true, attributionControl: true, maxZoom: 21 });
    const start = homeOf(plan.value) ?? vehicle.position.value;
    m.setView(start ? [start.lat, start.lon] : PERTH, start ? 17 : 11);
    m.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    layer.current = L.layerGroup().addTo(m);
    m.on('click', (e: L.LeafletMouseEvent) => { if (!busy.value) addAt(e.latlng.lat, e.latlng.lng); });
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current!);
    return () => { ro.disconnect(); m.remove(); map.current = null; veh.current = null; tiles.current = null; };
  }, []);

  // Base layer
  const which = baseLayer.value;
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    tiles.current?.remove();
    const t = TILES[which];
    tiles.current = L.tileLayer(t.url, { maxNativeZoom: t.max, maxZoom: 21, attribution: t.attribution, crossOrigin: true }).addTo(m);
  }, [which]);

  // Mission overlay
  const list = plan.value;
  const sel = selected.value;
  useEffect(() => {
    const g = layer.current;
    const m = map.current;
    if (!g || !m) return;
    g.clearLayers();
    const home = homeOf(list);
    const path: L.LatLngExpression[] = [];
    if (home) {
      path.push([home.lat, home.lon]);
      const hm = L.marker([home.lat, home.lon], { icon: HOME_ICON, draggable: list.length > 0, keyboard: false, title: 'Home' }).addTo(g);
      hm.on('dragend', () => { const p = hm.getLatLng(); if (list.length) update(0, { lat: p.lat, lon: p.lng }); });
    }
    list.forEach((it, i) => {
      if (i === 0 || !hasPosition(it)) return;
      path.push([it.lat, it.lon]);
      const mk = L.marker([it.lat, it.lon], { icon: wpIcon(i, it, i === sel), draggable: true, title: `${i} ${label(it)}` }).addTo(g);
      mk.on('click', () => { selected.value = i; });
      mk.on('dragend', () => { const p = mk.getLatLng(); update(i, { lat: p.lat, lon: p.lng }); selected.value = i; });
    });
    if (path.length > 1) L.polyline(path, { color: '#22e4f0', weight: 3, opacity: 0.9, interactive: false }).addTo(g);
    const last = list[list.length - 1];
    if (home && last && last.command === 20 && path.length > 1) {
      L.polyline([path[path.length - 1], path[0]], { color: '#ffe814', weight: 2, dashArray: '6 6', interactive: false }).addTo(g);
    }
    if (!fitted.current && path.length > 1) {
      m.fitBounds(L.latLngBounds(path as L.LatLngTuple[]).pad(0.2));
      fitted.current = true;
    }
  }, [list, sel, vehicle.home.value]);

  // Vehicle marker
  const pos = vehicle.position.value;
  useEffect(() => {
    const m = map.current;
    if (!m || !pos) return;
    if (!veh.current) veh.current = L.marker([pos.lat, pos.lon], { icon: vehicleIcon(), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(m);
    veh.current.setLatLng([pos.lat, pos.lon]);
    const svg = veh.current.getElement()?.querySelector('svg');
    if (svg) svg.style.transform = `rotate(${pos.heading}deg)`;
    if (!fitted.current && !homeOf(plan.value)) m.setView([pos.lat, pos.lon], 17);
  }, [pos]);

  const recentre = () => {
    const m = map.current;
    if (!m) return;
    const pts: L.LatLngTuple[] = [];
    const h = homeOf(plan.value);
    if (h) pts.push([h.lat, h.lon]);
    plan.value.forEach((it, i) => { if (i && hasPosition(it)) pts.push([it.lat, it.lon]); });
    if (pos) pts.push([pos.lat, pos.lon]);
    if (pts.length > 1) m.fitBounds(L.latLngBounds(pts).pad(0.2));
    else if (pts.length) m.setView(pts[0], 17);
  };

  return (
    <div class="panel" style={{ padding: '10px', gap: '10px' }}>
      <div class="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
        <div class="seg" role="group" aria-label="Map layer">
          <button type="button" aria-pressed={which === 'sat'} onClick={() => { baseLayer.value = 'sat'; }}>Satellite</button>
          <button type="button" aria-pressed={which === 'map'} onClick={() => { baseLayer.value = 'map'; }}>Map</button>
        </div>
        <div class="row" style={{ gap: '8px' }}>
          <span class="muted" style={{ fontSize: '12px' }}>Click the map to add a waypoint, drag to move</span>
          <button class="btn small" type="button" onClick={recentre}>Fit</button>
        </div>
      </div>
      <div class="map" ref={el} role="application" aria-label="Mission map" />
      {__SINGLE__ && <div class="muted" style={{ fontSize: '12px' }}>Map tiles are blocked in this embedded preview. They load in the installed app.</div>}
    </div>
  );
}

// ---------------------------------------------------------------- list and editor

function NumberInput({ value, onChange, step = 'any', id }: { value: number; onChange: (n: number) => void; step?: number | 'any'; id?: string }) {
  return (
    <input id={id} type="number" step={step} value={Number.isInteger(value) ? String(value) : String(+value.toFixed(7))}
      onChange={e => { const n = Number((e.target as HTMLInputElement).value); if (!Number.isNaN(n)) onChange(n); }} />
  );
}

function ItemEditor({ i }: { i: number }) {
  const it = plan.value[i];
  if (!it) return null;
  const c = COMMANDS[it.command];
  const params = c?.params ?? ['Param 1', 'Param 2', 'Param 3', 'Param 4'];
  const showPos = c ? c.nav && it.command !== 20 : true;
  const keys = ['p1', 'p2', 'p3', 'p4'] as const;
  return (
    <div class="panel" style={{ gap: '12px' }}>
      <div class="panel-head">
        <h2>Item {i}</h2>
        <div class="row" style={{ gap: '6px' }}>
          <button class="btn small" type="button" disabled={i <= 1} onClick={() => move(i, -1)} aria-label="Move up">Up</button>
          <button class="btn small" type="button" disabled={i >= plan.value.length - 1} onClick={() => move(i, 1)} aria-label="Move down">Down</button>
          <button class="btn small danger" type="button" onClick={() => remove(i)}>Delete</button>
        </div>
      </div>
      <div class="form-grid">
        <label class="field" for="mi-cmd">
          <span>Command</span>
          <select id="mi-cmd" value={String(it.command)} onChange={e => update(i, { command: Number((e.target as HTMLSelectElement).value) })}>
            {!c && <option value={String(it.command)}>MAV_CMD {it.command}</option>}
            {Object.entries(COMMANDS).map(([k, v]) => <option value={k}>{v.name}</option>)}
          </select>
          <span class="name">MAV_CMD {it.command}</span>
        </label>
        {showPos && (
          <label class="field" for="mi-frame">
            <span>Altitude frame</span>
            <select id="mi-frame" value={String(it.frame)} onChange={e => update(i, { frame: Number((e.target as HTMLSelectElement).value) })}>
              {![FRAME_ABS, FRAME_REL, FRAME_TERRAIN].includes(it.frame) && <option value={String(it.frame)}>{FRAME_NAME[it.frame] ?? `Frame ${it.frame}`}</option>}
              <option value={String(FRAME_REL)}>Relative to home</option>
              <option value={String(FRAME_ABS)}>Absolute (AMSL)</option>
              <option value={String(FRAME_TERRAIN)}>Above terrain</option>
            </select>
          </label>
        )}
        {(showPos || it.command === 22) && (
          <label class="field" for="mi-alt"><span>Altitude (m)</span><NumberInput id="mi-alt" value={it.alt} onChange={n => update(i, { alt: n })} /></label>
        )}
        {showPos && it.command !== 22 && (
          <>
            <label class="field" for="mi-lat"><span>Latitude</span><NumberInput id="mi-lat" value={it.lat} onChange={n => update(i, { lat: n })} /></label>
            <label class="field" for="mi-lon"><span>Longitude</span><NumberInput id="mi-lon" value={it.lon} onChange={n => update(i, { lon: n })} /></label>
          </>
        )}
        {keys.map((k, n) => params[n] ? (
          <label class="field" for={`mi-${k}`}><span>{params[n]}</span><NumberInput id={`mi-${k}`} value={it[k]} onChange={v => update(i, { [k]: v })} /></label>
        ) : null)}
      </div>
      {(it.command === 21 || it.command === 85) && (!it.lat && !it.lon) && <div class="muted" style={{ fontSize: '12px' }}>No position: lands where the vehicle is.</div>}
      {it.command === 22 && <div class="muted" style={{ fontSize: '12px' }}>Takeoff climbs vertically at the current position to the altitude set here.</div>}
    </div>
  );
}

function ItemList() {
  const list = plan.value;
  const home = homeOf(list);
  let prev = home;
  return (
    <div class="panel" style={{ gap: '8px' }}>
      <div class="panel-head"><h2>Plan</h2><span class="mono muted">{Math.max(0, list.length - 1)} items</span></div>
      <div class="list-scroll">
        <table>
          <thead><tr><th>#</th><th>Command</th><th>Alt</th><th>Leg</th></tr></thead>
          <tbody>
            <tr class={selected.value === 0 ? 'sel' : ''}>
              <td class="mono">H</td><td>Home</td><td class="mono muted">{home ? '' : 'no fix'}</td><td />
            </tr>
            {list.map((it, i) => {
              if (i === 0) return null;
              let leg = '';
              if (hasPosition(it) && prev) {
                leg = fmtDist(missionDistance([{ ...it, lat: prev.lat, lon: prev.lon }, it]));
                prev = it;
              }
              return (
                <tr class={selected.value === i ? 'sel' : ''} style={{ cursor: 'pointer' }} onClick={() => { selected.value = i; }}>
                  <td class="mono">{i}</td>
                  <td>{label(it)}</td>
                  <td class="mono">{hasPosition(it) || it.command === 22 ? `${Math.round(it.alt)} m${it.frame === FRAME_ABS || it.frame === 5 ? ' AMSL' : it.frame === FRAME_TERRAIN || it.frame === 11 ? ' AGL' : ''}` : ''}</td>
                  <td class="mono muted">{leg}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div class="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
        <button class="btn small" type="button" onClick={() => addCommand(22)}>+ Takeoff</button>
        <button class="btn small" type="button" onClick={() => addCommand(178)}>+ Speed</button>
        <button class="btn small" type="button" onClick={() => addCommand(206)}>+ Camera</button>
        <button class="btn small" type="button" onClick={() => addCommand(21)}>+ Land</button>
        <button class="btn small" type="button" onClick={() => addCommand(20)}>+ RTL</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- page

export function Missions() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const list = plan.value;
  const dist = missionDistance(list);
  const homeKnown = !!homeOf(list);
  const speed = cruiseSpeed();
  const b = busy.value;

  // Ask for home when the tab opens; ArduPilot only sends HOME_POSITION on request or change.
  useEffect(() => { if (vehicle.connected.value) void vehicle.command(MAV_CMD.REQUEST_MESSAGE, [242]); }, []);
  // Fill in home on a fresh plan once the vehicle reports it.
  useEffect(() => {
    const h = vehicle.home.value;
    if (h && plan.value.length && !plan.value[0].lat && !plan.value[0].lon) {
      const next = plan.value.slice();
      next[0] = { ...next[0], lat: h.lat, lon: h.lon, alt: h.alt };
      plan.value = next;
    }
  }, [vehicle.home.value]);

  const openFile = async (f: File) => {
    try {
      const items = parseWaypointsFile(await f.text());
      setPlan(ensureHome(items));
      selected.value = -1;
      notice.value = { kind: 'ok', text: `Loaded ${f.name}: ${Math.max(0, items.length - 1)} items. Not yet on the flight controller.` };
    } catch (e) {
      notice.value = { kind: 'error', text: `${f.name}: ${(e as Error).message}` };
    }
  };

  const save = () => {
    const text = toWaypointsFile(ensureHome(plan.value));
    downloadText('mission.waypoints', text);
    if (__SINGLE__) { setCopied(true); setTimeout(() => setCopied(false), 2000); }
  };

  return (
    <>
      <div class="page-head">
        <div><h1>MISSIONS</h1><div class="meta">Plan waypoints on the map, read and write the mission, load and save .waypoints files.</div></div>
        <div class="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
          <button class="btn" type="button" disabled={!!b} onClick={() => void readFromFc()}><IconDownload />Read from FC</button>
          <button class="btn primary" type="button" disabled={!!b || list.length < 2} onClick={() => void writeToFc()}><IconUpload />Write to FC</button>
        </div>
      </div>

      {b && (
        <div class="panel" style={{ gap: '8px' }}>
          <div class="panel-head"><h2>{b.label} mission</h2><span class="mono muted">{b.total ? `${b.n} / ${b.total}` : 'waiting'}</span></div>
          <div class="bar"><span style={{ width: `${b.total ? Math.round((b.n / b.total) * 100) : 5}%` }} /></div>
        </div>
      )}
      {notice.value && (
        <div class={`alert ${notice.value.kind === 'error' ? 'bad' : 'info'}`}>
          {notice.value.kind === 'error' ? <IconWarn /> : <IconInfo />}<span>{notice.value.text}</span>
        </div>
      )}
      {vehicle.armed.value && (
        <div class="alert"><IconWarn /><span>Vehicle is armed. Writing a mission in flight replaces the one being flown.</span></div>
      )}

      <div class="stats">
        <div class="stat"><span class="k">Items</span><span class="v mono">{Math.max(0, list.length - 1)}</span></div>
        <div class="stat"><span class="k">Distance</span><span class="v mono">{fmtDist(dist)}</span></div>
        <div class="stat"><span class="k">Est. time</span><span class="v mono">{dist ? fmtTime(dist / Math.max(0.5, speed)) : '0 s'}</span><span class="muted" style={{ fontSize: '11px' }}>at {speed.toFixed(1)} m/s</span></div>
        <div class="stat"><span class="k">Home</span><span class="v mono" style={{ fontSize: '13px' }}>{homeKnown ? (() => { const h = homeOf(list)!; return `${h.lat.toFixed(6)}, ${h.lon.toFixed(6)}`; })() : 'waiting for GPS'}</span></div>
        <div class="stat"><span class="k">Active</span><span class="v mono">{vehicle.missionSeq.value > 0 ? vehicle.missionSeq.value : 'none'}</span></div>
      </div>

      <div class="split">
        <MissionMap />
        <div style={{ display: 'grid', gap: '16px', minWidth: 0 }}>
          <ItemList />
          {selected.value > 0 && <ItemEditor i={selected.value} />}
        </div>
      </div>

      <div class="grid">
        <div class="panel" style={{ gap: '10px' }}>
          <div class="panel-head"><h2>Defaults and files</h2>{dirty.value && <span class="fix-pill weak">Not on FC</span>}</div>
          <div class="form-grid">
            <label class="field" for="mi-defalt"><span>Default altitude (m, relative)</span><NumberInput id="mi-defalt" step={1} value={defaultAlt.value} onChange={n => { defaultAlt.value = Math.max(1, n); }} /></label>
          </div>
          <div class="row" style={{ gap: '8px', flexWrap: 'wrap' }}>
            <button class="btn" type="button" onClick={() => fileRef.current?.click()}>Open .waypoints</button>
            <button class="btn" type="button" disabled={list.length < 2} onClick={save}>{__SINGLE__ ? (copied ? 'Copied' : 'Copy .waypoints') : 'Save .waypoints'}</button>
            <ConfirmButton label="New plan" ask="Discard this plan?" yes="Discard" skip={!dirty.value} onConfirm={() => { plan.value = []; dirty.value = false; selected.value = -1; notice.value = null; }} />
            <input ref={fileRef} type="file" accept=".waypoints,.txt,.mission" hidden onChange={e => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void openFile(f); (e.target as HTMLInputElement).value = ''; }} />
          </div>
          <div class="muted" style={{ fontSize: '12px' }}>QGC WPL 110 format, the same as Mission Planner and QGroundControl plain waypoint files.</div>
        </div>
        <div class="panel" style={{ gap: '10px' }}>
          <div class="panel-head"><h2>On the flight controller</h2></div>
          <div class="muted" style={{ fontSize: '13px' }}>Clearing removes every mission item stored on the FC. Home and rally points are kept.</div>
          <div class="row"><ConfirmButton class="btn danger" label="Clear mission on FC" ask="Erase the stored mission?" yes="Clear" disabled={!!b} onConfirm={() => void clearFc()} /></div>
        </div>
      </div>
    </>
  );
}
