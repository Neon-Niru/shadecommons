const map = L.map('map', { zoomControl: true }).setView([12.9196, 80.1403], 16);

L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
  maxZoom: 19,
  attribution: 'Tiles &copy; Esri &mdash; OpenStreetMap contributors'
}).addTo(map);

// Real distance scale bar (metric)
L.control.scale({
  position: 'bottomleft',
  metric: true,
  imperial: false
}).addTo(map);

const shadeLayer = L.layerGroup().addTo(map);
const communityLayer = L.layerGroup().addTo(map);

const COMMUNITY_RADIUS_METERS = 500;

let pendingPinMarker = null;
let pendingCoords = null;
let pickModeActive = false;
let trackingWatchId = null;
let userLiveCoords = null;
let lastCommunityItems = [];
let communityWatchId = null;

function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getReferenceCoords() {
  if (userLiveCoords && Number.isFinite(userLiveCoords.lat) && Number.isFinite(userLiveCoords.lon)) {
    return { ...userLiveCoords, source: 'GPS' };
  }
  const c = map.getCenter();
  return { lat: c.lat, lon: c.lng, source: 'Map center' };
}

function getNearbyCommunitySpots(items) {
  const ref = getReferenceCoords();
  return items
    .filter((x) => x.source === 'Community' || x.category === 'community')
    .map((item) => ({
      ...item,
      _distanceMeters: Math.round(distanceMeters(ref.lat, ref.lon, item.lat, item.lon))
    }))
    .filter((item) => Number.isFinite(item._distanceMeters) && item._distanceMeters <= COMMUNITY_RADIUS_METERS)
    .sort((a, b) => a._distanceMeters - b._distanceMeters);
}

function createMagnifyingGlassIcon({ isPreview = false } = {}) {
  const ringColor = isPreview ? '#38bdf8' : '#f59e0b';
  const strokeColor = isPreview ? '#7dd3fc' : '#fbbf24';
  return L.divIcon({
    className: 'shade-magnifier-marker',
    html: `
      <div style="
        width: 28px;
        height: 28px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.92);
        border: 2px dashed ${ringColor};
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
      ">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="${strokeColor}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="7"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
      </div>
    `,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14]
  });
}

function createConfirmedShadeIcon(category = 'community') {
  const colorMap = {
    tree: '#22c55e',
    green_area: '#16a34a',
    park: '#10b981',
    garden: '#34d399',
    shelter: '#eab308',
    bus_shelter: '#f97316',
    covered_walkway: '#60a5fa',
    community: '#2dd4bf'
  };
  const fill = colorMap[category] || '#2dd4bf';
  return L.divIcon({
    className: 'shade-confirmed-marker',
    html: `
      <div style="
        width: 18px;
        height: 18px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.9);
        border: 2.5px solid ${fill};
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
      ">
        <span style="width: 6px; height: 6px; border-radius: 999px; background: ${fill};"></span>
      </div>
    `,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    popupAnchor: [0, -9]
  });
}

function isUnverifiedPotentialSpot(item) {
  if (!item) return true;
  if (item.verified === true) return false;
  if (item.source === 'Community') return false;
  return item.status === 'mapped_candidate' || item.hasCover === false;
}

function getTargetCoords() {
  if (pendingCoords && Number.isFinite(pendingCoords.lat) && Number.isFinite(pendingCoords.lon)) {
    return { lat: pendingCoords.lat, lon: pendingCoords.lon };
  }
  const c = map.getCenter();
  return { lat: Number(c.lat.toFixed(6)), lon: Number(c.lng.toFixed(6)) };
}

function updateCoordinateReadout() {
  const coords = getTargetCoords();
  const el = document.getElementById('pickedCoords') || document.getElementById('spotCoords');
  if (el) {
    const modeLabel = pendingCoords ? 'Pinned' : 'Map center';
    el.textContent = `${modeLabel}: ${coords.lat.toFixed(5)}, ${coords.lon.toFixed(5)}`;
  }
}

function placeMagnifierPin(lat, lon) {
  const cleanLat = Number(lat);
  const cleanLon = Number(lon);
  if (!Number.isFinite(cleanLat) || !Number.isFinite(cleanLon)) return;
  pendingCoords = { lat: cleanLat, lon: cleanLon };
  if (pendingPinMarker) {
    pendingPinMarker.setLatLng([cleanLat, cleanLon]);
    pendingPinMarker.setIcon(createMagnifyingGlassIcon({ isPreview: true }));
  } else {
    pendingPinMarker = L.marker([cleanLat, cleanLon], {
      icon: createMagnifyingGlassIcon({ isPreview: true }),
      draggable: true
    }).addTo(map);
    pendingPinMarker.on('dragend', () => {
      const pos = pendingPinMarker.getLatLng();
      pendingCoords = { lat: pos.lat, lon: pos.lng };
      updateCoordinateReadout();
    });
  }
  pendingPinMarker.bindPopup('Potential shade spot (unverified)').openPopup();
  updateCoordinateReadout();
}

function clearMagnifierPin() {
  pendingCoords = null;
  pickModeActive = false;
  map.getContainer().style.cursor = '';
  if (pendingPinMarker) {
    map.removeLayer(pendingPinMarker);
    pendingPinMarker = null;
  }
  updateCoordinateReadout();
}

map.on('click', (e) => {
  if (!pickModeActive && !pendingCoords) return;
  placeMagnifierPin(e.latlng.lat, e.latlng.lng);
  pickModeActive = false;
  map.getContainer().style.cursor = '';
});

map.on('moveend', () => {
  if (!pendingCoords) updateCoordinateReadout();
  if (!userLiveCoords) renderCommunityWithin500m();
});

function renderCommunityWithin500m(items = lastCommunityItems) {
  lastCommunityItems = Array.isArray(items) ? items : lastCommunityItems;
  communityLayer.clearLayers();
  const listEl = document.getElementById('communityList') || document.querySelector('.community-list');
  if (listEl) listEl.innerHTML = '';

  const ref = getReferenceCoords();
  const nearby = getNearbyCommunitySpots(lastCommunityItems);

  if (listEl && nearby.length === 0) {
    listEl.innerHTML = `<div class="community-empty">No community spots within 500 m (${ref.source}).</div>`;
    return;
  }

  nearby.forEach((item) => {
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lon)) return;
    const marker = L.marker([item.lat, item.lon], {
      icon: createConfirmedShadeIcon('community')
    }).bindPopup(
      `<strong>${item.name || 'Local shade spot'}</strong><br>${item._distanceMeters} m away &bull; ${item.coverReason || 'Community / local shade'}`
    );
    marker.addTo(communityLayer);

    if (listEl) {
      const row = document.createElement('div');
      row.className = 'community-item';
      row.innerHTML = `
        <div>
          <div class="community-name">${item.name || 'Local shade spot'}</div>
          <div class="community-meta">${item._distanceMeters} m away &bull; ${item.coverReason || 'Cover noted'}</div>
        </div>
        <button type="button" class="go-btn">Go</button>
      `;
      row.querySelector('.go-btn')?.addEventListener('click', () => {
        map.setView([item.lat, item.lon], 17);
        marker.openPopup();
      });
      listEl.appendChild(row);
    }
  });
}

function renderItems(items = []) {
  shadeLayer.clearLayers();

  const communityItems = items.filter((x) => x.source === 'Community' || x.category === 'community');
  const shadeItems = items.filter((x) => !(x.source === 'Community' || x.category === 'community'));

  shadeItems.forEach((item) => {
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lon)) return;
    const unverified = isUnverifiedPotentialSpot(item);
    const icon = unverified
      ? createMagnifyingGlassIcon({ isPreview: false })
      : createConfirmedShadeIcon(item.category);
    const title = item.name || (unverified ? 'Unverified potential shade' : item.coverReason || 'Shade spot');
    const marker = L.marker([item.lat, item.lon], { icon })
      .bindPopup(`<strong>${title}</strong><br>${item.coverReason || 'Potential shade'}`);
    marker.addTo(shadeLayer);
  });

  renderCommunityWithin500m(communityItems);
}

function startRealtime500mCommunityScan() {
  if (navigator.geolocation && communityWatchId === null) {
    communityWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        userLiveCoords = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        renderCommunityWithin500m();
      },
      () => {
        renderCommunityWithin500m();
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );
  }
}

async function scanCurrentArea() {
  const b = map.getBounds();
  const params = new URLSearchParams({
    south: b.getSouth(),
    west: b.getWest(),
    north: b.getNorth(),
    east: b.getEast()
  });
  const res = await fetch(`/api/shade?${params.toString()}`);
  const data = await res.json();
  if (data.ok && Array.isArray(data.items)) {
    renderItems(data.items);
    return data.items;
  }
  return [];
}

function highlightBestShade(items = []) {
  const ref = getReferenceCoords();
  const scored = items
    .filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lon))
    .map((x) => ({
      ...x,
      _dist: distanceMeters(ref.lat, ref.lon, x.lat, x.lon)
    }))
    .sort((a, b) => a._dist - b._dist);

  if (scored.length > 0) {
    const best = scored[0];
    map.setView([best.lat, best.lon], 18);
    L.popup()
      .setLatLng([best.lat, best.lon])
      .setContent(`<strong>Best nearby shade: ${best.name || best.coverReason || 'Shade spot'}</strong><br>${Math.round(best._dist)} m away`)
      .openOn(map);
  }
}

async function submitCommunitySpot({ name, coverReason }) {
  const cleanName = String(name || '').trim();
  const cleanReason = String(coverReason || 'Unverified potential shade — cover noted').trim();
  const { lat, lon } = getTargetCoords();
  if (!cleanName) throw new Error('Spot name is required');

  const res = await fetch('/api/community', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: cleanName,
      coverReason: cleanReason,
      lat,
      lon
    })
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Could not save community shade spot.');
  }
  clearMagnifierPin();
  await scanCurrentArea();
  return data.item;
}

function setThemeMode(mode) {
  const cleanMode = mode === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = cleanMode;
  document.body.dataset.theme = cleanMode;
  document.documentElement.classList.toggle('dark-theme', cleanMode === 'dark');
  document.body.classList.toggle('dark-theme', cleanMode === 'dark');
  try {
    localStorage.setItem('shade_theme', cleanMode);
  } catch (_) {}
}

function applySavedTheme() {
  let saved = 'light';
  try {
    const stored = localStorage.getItem('shade_theme');
    if (stored === 'dark' || stored === 'light') saved = stored;
  } catch (_) {}
  setThemeMode(saved);
}

function findButtonByText(labelSubstring) {
  const target = labelSubstring.toLowerCase();
  return Array.from(document.querySelectorAll('button, [role="button"]')).find((btn) =>
    (btn.textContent || btn.getAttribute('aria-label') || btn.title || '').toLowerCase().includes(target)
  );
}

function attachOnce(el, handler) {
  if (!el || el.dataset.shadeBound === 'true') return;
  el.dataset.shadeBound = 'true';
  el.addEventListener('click', (e) => {
    handler(e);
  });
}

function bindUiControls() {
  const byId = (id) => document.getElementById(id);

  // Theme toggle button
  const themeBtn =
    byId('themeToggle') ||
    byId('themeBtn') ||
    document.querySelector('[data-theme-toggle]') ||
    document.querySelector('header button');
  attachOnce(themeBtn, () => {
    const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    setThemeMode(current === 'dark' ? 'light' : 'dark');
  });

  // 1. Use my location
  const locBtn = byId('useLocationBtn') || byId('locateBtn') || findButtonByText('use my location');
  attachOnce(locBtn, () => {
    if (!navigator.geolocation) {
      renderCommunityWithin500m();
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        userLiveCoords = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        map.setView([userLiveCoords.lat, userLiveCoords.lon], 17);
        renderCommunityWithin500m();
        scanCurrentArea().catch(() => {});
      },
      (err) => {
        console.warn('Geolocation error:', err.message);
        renderCommunityWithin500m();
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });

  // 2. Track my movement
  const trackBtn = byId('trackBtn') || byId('trackMovementBtn') || findButtonByText('track my movement');
  attachOnce(trackBtn, () => {
    if (!navigator.geolocation) return;
    if (trackingWatchId !== null) {
      navigator.geolocation.clearWatch(trackingWatchId);
      trackingWatchId = null;
      trackBtn.classList.remove('active', 'is-active');
      trackBtn.setAttribute('aria-pressed', 'false');
      return;
    }
    trackingWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        userLiveCoords = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        map.panTo([userLiveCoords.lat, userLiveCoords.lon]);
        renderCommunityWithin500m();
      },
      (err) => console.warn('Track error:', err.message),
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );
    trackBtn.classList.add('active', 'is-active');
    trackBtn.setAttribute('aria-pressed', 'true');
  });

  // 3. Scan current area
  const scanBtn = byId('scanAreaBtn') || byId('scanBtn') || findButtonByText('scan current area');
  attachOnce(scanBtn, () => {
    renderCommunityWithin500m();
    scanCurrentArea().catch((err) => console.error('Scan failed:', err));
  });

  // 4. Find best shade
  const bestBtn = byId('bestShadeBtn') || byId('findBestShadeBtn') || findButtonByText('find best shade');
  attachOnce(bestBtn, async () => {
    const items = await scanCurrentArea().catch(() => []);
    highlightBestShade(items);
  });

  // + Add spot
  const addSpotBtn = byId('addSpotBtn') || byId('openAddSpotBtn') || findButtonByText('add spot');
  attachOnce(addSpotBtn, () => {
    const formEl = byId('addSpotForm') || byId('communityForm') || document.querySelector('[data-add-spot-form]');
    if (formEl) {
      formEl.classList.toggle('hidden');
      if (formEl.style.display === 'none') formEl.style.display = 'block';
    }
    window.ShadeCommonsApp.enableClickToPin();
  });
}

window.ShadeCommonsApp = {
  map,
  placeMagnifierPin,
  clearMagnifierPin,
  enableClickToPin: () => {
    pickModeActive = true;
    map.getContainer().style.cursor = 'crosshair';
  },
  getTargetCoords,
  getNearbyCommunitySpots,
  renderCommunityWithin500m,
  scanCurrentArea,
  highlightBestShade,
  submitCommunitySpot,
  setThemeMode
};

applySavedTheme();
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bindUiControls);
} else {
  bindUiControls();
}
updateCoordinateReadout();
startRealtime500mCommunityScan();
scanCurrentArea().catch(() => {});
