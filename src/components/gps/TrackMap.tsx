'use client';

/**
 * The map for GPS tracking, built on Leaflet. It draws what it is given — staff markers, accuracy
 * circles, routes, numbered stops and store pins — and only re-fits the view when `fitKey` changes,
 * so the live page can refresh every few seconds without yanking the map out from under someone
 * who is panning around. Load it with next/dynamic and ssr:false (Leaflet needs the browser).
 */
import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { escapeHtml, type MapCircle, type MapDot, type MapLine, type MapMarker } from './map-types';

export interface TrackMapProps {
  markers?: MapMarker[]; lines?: MapLine[]; circles?: MapCircle[]; dots?: MapDot[];
  /** Change this to re-fit the view (e.g. the selected person or day). */
  fitKey: string;
  /** Open this marker's popup after drawing. */
  openId?: string | null;
  className?: string;
  label?: string;
}

const KATHMANDU: [number, number] = [27.7172, 85.324];

export default function TrackMap({ markers = [], lines = [], circles = [], dots = [], fitKey, openId, className = 'h-[420px]', label = 'Map' }: TrackMapProps) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layers = useRef<{ dots: L.LayerGroup; lines: L.LayerGroup; circles: L.LayerGroup; markers: L.LayerGroup } | null>(null);
  const fitted = useRef<string | null>(null);
  const opened = useRef<Map<string, L.Marker>>(new Map());

  // Create the map once.
  useEffect(() => {
    if (!element.current || map.current) return;
    const instance = L.map(element.current, { center: KATHMANDU, zoom: 12, zoomControl: true, preferCanvas: true, attributionControl: true });
    const street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' });
    const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Imagery &copy; Esri' });
    street.addTo(instance);
    L.control.layers({ Street: street, Satellite: satellite }, undefined, { position: 'topright', collapsed: true }).addTo(instance);
    L.control.scale({ imperial: false }).addTo(instance);
    layers.current = { dots: L.layerGroup().addTo(instance), circles: L.layerGroup().addTo(instance), lines: L.layerGroup().addTo(instance), markers: L.layerGroup().addTo(instance) };
    map.current = instance;
    // The container can change size (tabs, side panels): keep tiles correct.
    const observer = new ResizeObserver(() => instance.invalidateSize());
    observer.observe(element.current);
    return () => { observer.disconnect(); instance.remove(); map.current = null; layers.current = null; fitted.current = null; };
  }, []);

  // Draw whatever we were given.
  useEffect(() => {
    const group = layers.current;
    const instance = map.current;
    if (!group || !instance) return;
    group.dots.clearLayers(); group.circles.clearLayers(); group.lines.clearLayers(); group.markers.clearLayers();
    opened.current = new Map();
    const canvas = L.canvas({ padding: 0.5 });
    for (const dot of dots) {
      L.circleMarker([dot.lat, dot.lng], { renderer: canvas, radius: 4, color: '#ffffff', weight: 1, fillColor: dot.color || '#64748b', fillOpacity: 0.85 })
        .bindTooltip(escapeHtml(dot.label), { direction: 'top', offset: [0, -4] }).addTo(group.dots);
    }
    for (const circle of circles) {
      L.circle([circle.lat, circle.lng], { radius: Math.max(3, circle.radius), color: circle.color, weight: 1, dashArray: circle.dash, fillColor: circle.color, fillOpacity: circle.fill ?? 0.12, interactive: false }).addTo(group.circles);
    }
    for (const line of lines) {
      if (line.points.length < 2) continue;
      L.polyline(line.points, { color: line.color, weight: line.weight ?? 4, opacity: line.opacity ?? 0.85, dashArray: line.dash, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(group.lines);
    }
    for (const marker of markers) {
      const size = marker.size ?? 30;
      const leaflet = L.marker([marker.lat, marker.lng], {
        icon: L.divIcon({ html: marker.html, className: 'bb-map-marker', iconSize: [size, size], iconAnchor: [size / 2, size / 2], popupAnchor: [0, -size / 2] }),
        title: marker.title, zIndexOffset: marker.z ?? 0, keyboard: true, alt: marker.title,
      });
      if (marker.popup) leaflet.bindPopup(marker.popup, { maxWidth: 280, closeButton: true });
      if (marker.onClick) leaflet.on('click', marker.onClick);
      leaflet.addTo(group.markers);
      opened.current.set(marker.id, leaflet);
    }
    if (openId) opened.current.get(openId)?.openPopup();
  }, [markers, lines, circles, dots, openId]);

  // Fit the view only when what we are looking at changes.
  useEffect(() => {
    const instance = map.current;
    if (!instance || fitted.current === fitKey) return;
    const points: L.LatLngExpression[] = [...markers.map((m) => [m.lat, m.lng] as [number, number]), ...lines.flatMap((l) => l.points)];
    if (!points.length) return;
    fitted.current = fitKey;
    instance.invalidateSize();
    if (points.length === 1) instance.setView(points[0], 16);
    else instance.fitBounds(L.latLngBounds(points), { padding: [36, 36], maxZoom: 17 });
  }, [fitKey, markers, lines]);

  return <div ref={element} role="region" aria-label={label} className={`${className} w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100`} />;
}
