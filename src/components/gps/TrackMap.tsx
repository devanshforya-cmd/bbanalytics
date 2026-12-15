'use client';

/**
 * The map for GPS tracking, built on Leaflet. It draws what it is given — staff markers, accuracy
 * circles, routes, and store pins — and only re-fits the view when `fitKey` changes, so the live
 * page can refresh every few seconds without yanking the map out from under someone who is
 * panning around. Layers are only redrawn when their content really changed, so an open popup
 * stays open across a refresh. Load it with next/dynamic and ssr:false (Leaflet needs the browser).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './track-map.css';
import { clusterPoints } from '@/lib/map-cluster';
import type { PlaceKind } from '@/lib/gps-analysis';
import type { MapArrow, MapCircle, MapLine, MapMarker, MapStore } from './map-types';
import { arrowHtml, clusterHtml, clusterSize, PIN, stackPopupHtml, storePinHtml, storePopupHtml } from './store-icons';

export interface TrackMapProps {
  markers?: MapMarker[]; lines?: MapLine[]; circles?: MapCircle[]; stores?: MapStore[]; arrows?: MapArrow[];
  /** Change this to re-fit the view (e.g. the selected person or day). */
  fitKey: string;
  /** What to frame when re-fitting: the people and routes (default), or the store pins (a filter is on). */
  fitTo?: 'auto' | 'stores';
  /** Open this marker's or store's popup after drawing. */
  openId?: string | null;
  className?: string;
  label?: string;
  /** Rounded corners and a border (default). Off when the map fills the screen. */
  framed?: boolean;
}

const KATHMANDU: [number, number] = [27.7172, 85.324];
/** Names appear under pins from this zoom; pins shrink at or below the far zoom. */
const NEAR_ZOOM = 15;
const FAR_ZOOM = 12;

export default function TrackMap({ markers = [], lines = [], circles = [], stores = [], arrows = [], fitKey, fitTo = 'auto', openId, className = 'h-[420px]', label = 'Map', framed = true }: TrackMapProps) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layers = useRef<{ lines: L.LayerGroup; arrows: L.LayerGroup; circles: L.LayerGroup; markers: L.LayerGroup; stores: L.LayerGroup } | null>(null);
  const fitted = useRef<string | null>(null);
  const opened = useRef<Map<string, L.Marker>>(new Map());
  const storeDrawn = useRef('');
  const [zoom, setZoom] = useState(12);

  // What the layers look like, as text: a layer is only redrawn when this changes, so the live page's
  // periodic refresh does not close a popup someone has open.
  const markerSig = useMemo(() => JSON.stringify(markers.map((m) => [m.id, m.lat, m.lng, m.html, m.popup, m.z, m.size, m.title])), [markers]);
  const lineSig = useMemo(() => JSON.stringify(lines.map((l) => [l.id, l.color, l.weight, l.dash, l.opacity, l.casing, l.popup, l.points.length, l.points[0], l.points[l.points.length >> 1], l.points[l.points.length - 1]])), [lines]);
  const arrowSig = useMemo(() => JSON.stringify(arrows.map((a) => [a.id, a.lat, a.lng, a.bearing, a.color])), [arrows]);
  const circleSig = useMemo(() => JSON.stringify(circles.map((c) => [c.id, c.lat, c.lng, c.radius, c.color, c.fill, c.dash])), [circles]);
  const storeSig = useMemo(() => JSON.stringify(stores.map((s) => [s.id, s.lat, s.lng, s.name, s.kind, s.state, s.number, s.showLabel, s.emphasis, s.popup, s.z])), [stores]);
  // Click handlers change identity on every render; keep the newest ones where Leaflet can reach them.
  const latest = useRef({ markers, stores });
  latest.current = { markers, stores };

  // Create the map once.
  useEffect(() => {
    if (!element.current || map.current) return;
    const instance = L.map(element.current, { center: KATHMANDU, zoom: 12, zoomControl: true, preferCanvas: true, attributionControl: true });
    const street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, opacity: 0.88, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' });
    const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Imagery &copy; Esri' });
    street.addTo(instance);
    L.control.layers({ Street: street, Satellite: satellite }, undefined, { position: 'topright', collapsed: true }).addTo(instance);
    L.control.scale({ imperial: false }).addTo(instance);
    layers.current = { circles: L.layerGroup().addTo(instance), lines: L.layerGroup().addTo(instance), arrows: L.layerGroup().addTo(instance), stores: L.layerGroup().addTo(instance), markers: L.layerGroup().addTo(instance) };
    map.current = instance;
    const sync = () => {
      const level = instance.getZoom();
      const container = instance.getContainer();
      container.classList.toggle('bb-zoom-near', level >= NEAR_ZOOM);
      container.classList.toggle('bb-zoom-far', level <= FAR_ZOOM);
      setZoom(level);
    };
    instance.on('zoomend', sync);
    sync();
    // The container can change size (tabs, side panels): keep tiles correct.
    // Older phones have no ResizeObserver; the window resize event covers a turn of the phone there.
    const resize = () => instance.invalidateSize();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    if (observer) observer.observe(element.current); else window.addEventListener('resize', resize);
    return () => { observer?.disconnect(); if (!observer) window.removeEventListener('resize', resize); instance.remove(); map.current = null; layers.current = null; fitted.current = null; storeDrawn.current = ''; };
  }, []);

  // Accuracy circles.
  useEffect(() => {
    const group = layers.current;
    if (!group) return;
    group.circles.clearLayers();
    for (const circle of circles) {
      L.circle([circle.lat, circle.lng], { radius: Math.max(3, circle.radius), color: circle.color, weight: 1, dashArray: circle.dash, fillColor: circle.color, fillOpacity: circle.fill ?? 0.12, interactive: false }).addTo(group.circles);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [circleSig]);

  // Routes.
  useEffect(() => {
    const group = layers.current;
    if (!group) return;
    group.lines.clearLayers();
    // All the white edges first, then all the coloured lines, so no edge ever covers another route.
    for (const line of lines) {
      if (line.points.length < 2 || !line.casing) continue;
      L.polyline(line.points, { color: '#ffffff', weight: (line.weight ?? 4) + 3, opacity: 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(group.lines);
    }
    for (const line of lines) {
      if (line.points.length < 2) continue;
      const drawn = L.polyline(line.points, { color: line.color, weight: line.weight ?? 4, opacity: line.opacity ?? 0.85, dashArray: line.dash, lineCap: line.butt ? 'butt' : 'round', lineJoin: 'round', interactive: !!line.popup }).addTo(group.lines);
      if (line.popup) drawn.bindPopup(line.popup);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineSig]);

  // Direction arrows on the routes.
  useEffect(() => {
    const group = layers.current;
    if (!group) return;
    group.arrows.clearLayers();
    for (const arrow of arrows) {
      L.marker([arrow.lat, arrow.lng], {
        icon: L.divIcon({ html: arrowHtml(arrow.bearing, arrow.color), className: 'bb-map-marker bb-route-arrow', iconSize: [16, 16], iconAnchor: [8, 8] }),
        interactive: false, keyboard: false, zIndexOffset: -100,
      }).addTo(group.arrows);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrowSig]);

  // People and other one-off markers.
  useEffect(() => {
    const group = layers.current;
    if (!group) return;
    group.markers.clearLayers();
    for (const id of [...opened.current.keys()]) if (id.startsWith('m:')) opened.current.delete(id);
    for (const marker of markers) {
      const size = marker.size ?? 30;
      const leaflet = L.marker([marker.lat, marker.lng], {
        icon: L.divIcon({ html: marker.html, className: 'bb-map-marker', iconSize: [size, size], iconAnchor: [size / 2, size / 2], popupAnchor: [0, -size / 2] }),
        title: marker.title, zIndexOffset: marker.z ?? 0, keyboard: true, alt: marker.title,
      });
      if (marker.popup) leaflet.bindPopup(marker.popup, { maxWidth: 280, closeButton: true });
      leaflet.on('click', () => latest.current.markers.find((m) => m.id === marker.id)?.onClick?.());
      leaflet.addTo(group.markers);
      opened.current.set(`m:${marker.id}`, leaflet);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markerSig]);

  // Store pins; pins that would overlap become one count bubble that zooms in when clicked.
  useEffect(() => {
    const group = layers.current;
    const instance = map.current;
    if (!group || !instance) return;
    const clusters = clusterPoints(stores, zoom);
    const drawn = `${storeSig}#${clusters.map((c) => c.items.map((i) => i.id).join(',')).join('|')}`;
    if (drawn === storeDrawn.current) return;
    storeDrawn.current = drawn;
    group.stores.clearLayers();
    for (const id of [...opened.current.keys()]) if (id.startsWith('s:')) opened.current.delete(id);

    for (const cluster of clusters) {
      if (cluster.items.length === 1) {
        const store = cluster.items[0];
        const leaflet = L.marker([store.lat, store.lng], {
          icon: L.divIcon({
            html: storePinHtml({ kind: store.kind, state: store.state, number: store.number, label: store.name, showLabel: store.showLabel, emphasis: store.emphasis }),
            className: 'bb-map-marker', iconSize: [PIN.width, PIN.height], iconAnchor: [PIN.anchorX, PIN.anchorY], popupAnchor: [0, -(PIN.height - 6)],
          }),
          title: store.name, alt: store.name, keyboard: true, riseOnHover: true, zIndexOffset: store.z ?? (store.emphasis ? 300 : store.number != null ? 150 : store.state ? 60 : 0),
        });
        leaflet.bindPopup(store.popup || storePopupHtml(store), { maxWidth: 280, closeButton: true });
        leaflet.on('click', () => latest.current.stores.find((s) => s.id === store.id)?.onClick?.());
        leaflet.addTo(group.stores);
        opened.current.set(`s:${store.id}`, leaflet);
        continue;
      }
      // Most common kind among the stores decides the bubble's colour.
      const counts = new Map<PlaceKind, number>();
      for (const item of cluster.items) counts.set(item.kind, (counts.get(item.kind) || 0) + 1);
      const kind = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const size = clusterSize(cluster.items.length);
      const bubble = L.marker([cluster.lat, cluster.lng], {
        icon: L.divIcon({ html: clusterHtml(cluster.items.length, kind), className: 'bb-map-marker', iconSize: [size, size], iconAnchor: [size / 2, size / 2] }),
        title: `${cluster.items.length} places`, alt: `${cluster.items.length} places`, keyboard: true, zIndexOffset: 20,
      });
      bubble.on('click', () => {
        const bounds = L.latLngBounds(cluster.items.map((item) => [item.lat, item.lng] as [number, number]));
        // Stores pinned at (almost) the same spot cannot be pulled apart by zooming: list them instead.
        if (bounds.getSouthWest().distanceTo(bounds.getNorthEast()) < 12) L.popup({ maxWidth: 300 }).setLatLng([cluster.lat, cluster.lng]).setContent(stackPopupHtml(cluster.items)).openOn(instance);
        else instance.fitBounds(bounds, { padding: [70, 70], maxZoom: 18 });
      });
      bubble.addTo(group.stores);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeSig, zoom]);

  // Open the requested popup once its marker exists.
  useEffect(() => {
    if (!openId) return;
    (opened.current.get(`m:${openId}`) || opened.current.get(`s:${openId}`))?.openPopup();
  }, [openId, markerSig, storeSig, zoom]);

  // Fit the view only when what we are looking at changes.
  useEffect(() => {
    const instance = map.current;
    if (!instance || fitted.current === fitKey) return;
    const own: L.LatLngExpression[] = [...markers.map((m) => [m.lat, m.lng] as [number, number]), ...lines.flatMap((l) => l.points)];
    const storePoints = stores.map((s) => [s.lat, s.lng] as [number, number]);
    const placePoints = stores.filter((s) => s.kind !== 'OFFICE').map((s) => [s.lat, s.lng] as [number, number]);
    // With a filter on, frame what is left; with nobody on the map, show the stores instead of an empty city.
    const points = fitTo === 'stores' && placePoints.length ? placePoints : own.length ? own : storePoints;
    if (!points.length) return;
    fitted.current = fitKey;
    instance.invalidateSize();
    if (points.length === 1) instance.setView(points[0], 16);
    else instance.fitBounds(L.latLngBounds(points), { padding: [36, 36], maxZoom: 17 });
  }, [fitKey, fitTo, markers, lines, stores]);

  // Leaflet adds its own classes (leaflet-container, zoom and drag state) to the element it is given. If React
  // owned that element's className, going full screen would change the class list and wipe them, which blanks
  // the map until a reload. So React styles the outer box, and Leaflet gets an inner box whose class never changes.
  return (
    <div role="region" aria-label={label} className={`${className} w-full overflow-hidden bg-slate-100 ${framed ? 'rounded-2xl border border-slate-200' : ''}`}>
      <div ref={element} className="bb-map-surface h-full w-full" />
    </div>
  );
}
