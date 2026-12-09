const map = L.map('map', { zoomControl: true }).setView([12.9196, 80.1403], 16);

L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
  maxZoom: 19,
  attribution: 'Tiles &copy; Esri &mdash; OpenStreetMap contributors'
}).addTo(map);

const shadeLayer = L.layerGroup().addTo(map);
const communityLayer = L.layerGroup().addTo(map);

let pendingPinMarker = null;
let pendingCoords = null;
let pickModeActive = false;
let trackingWatchId = null;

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
});

function renderItems(items = []) {
  shadeLayer.clearLayers();
  communityLayer.clearLayers();
  const listEl = document.getElementById('communityList') || document.querySelector('.community-list');
  if (listEl) listEl.innerHTML = '';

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

  communityItems.forEach((item) => {
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lon)) return;
    const marker = L.marker([item.lat, item.lon], {
      icon: createConfirmedShadeIcon('community')
    }).bindPopup(`<strong>${item.name || 'Local shade spot'}</strong><br>${item.coverReason || 'Community / local shade'}`);
    marker.addTo(communityLayer);

    if (listEl) {
      const row = document.createElement('div');
      row.className = 'community-item';
      row.innerHTML = `
        <div>
          <div class="community-name">${item.name || 'Local shade spot'}</div>
          <div class="community-meta">${item.coverReason || 'Cover noted'} &bull; ${Number(item.lat).toFixed(4)}, ${Number(item.lon).toFixed(4)}</div>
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

function applySavedTheme() {
  const saved = localStorage.getItem('shade_theme');
  if (saved === 'light' || saved === 'dark') {
    document.documentElement.dataset.theme = saved;
  }
}

function findButtonByText(labelSubstring) {
  const target = labelSubstring.toLowerCase();
  return Array.from(document.querySelectorAll('button')).find((btn) =>
    (btn.textContent || '').toLowerCase().includes(target)
  );
}

function bindUiControls() {
  const byId = (id) => document.getElementById(id);

  // Theme toggle button
  const themeBtn = byId('themeToggle') || document.querySelector('[data-theme-toggle]') || document.querySelector('header button');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const root = document.documentElement;
      const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      root.dataset.theme = next;
      localStorage.setItem('shade_theme', next);
    });
  }

  // Use my location
  const locBtn = byId('useLocationBtn') || byId('locateBtn') || findButtonByText('use my location');
  if (locBtn && navigator.geolocation) {
    locBtn.addEventListener('click', () => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          map.setView([pos.coords.latitude, pos.coords.longitude], 17);
          scanCurrentArea().catch(() => {});
        },
        (err) => console.warn('Geolocation error:', err.message)
      );
    });
  }

  // Track my movement
  const trackBtn = byId('trackBtn') || byId('trackMovementBtn') || findButtonByText('track my movement');
  if (trackBtn && navigator.geolocation) {
    trackBtn.addEventListener('click', () => {
      if (trackingWatchId !== null) {
        navigator.geolocation.clearWatch(trackingWatchId);
        trackingWatchId = null;
        trackBtn.classList.remove('active');
        return;
      }
      trackingWatchId = navigator.geolocation.watchPosition(
        (pos) => map.panTo([pos.coords.latitude, pos.coords.longitude]),
        (err) => console.warn('Track error:', err.message),
        { enableHighAccuracy: true }
      );
      trackBtn.classList.add('active');
    });
  }

  // Scan current area
  const scanBtn = byId('scanAreaBtn') || byId('scanBtn') || findButtonByText('scan current area');
  if (scanBtn) {
    scanBtn.addEventListener('click', () => {
      scanCurrentArea().catch((err) => console.error('Scan failed:', err));
    });
  }

  // Find best shade
  const bestBtn = byId('bestShadeBtn') || byId('findBestShadeBtn') || findButtonByText('find best shade');
  if (bestBtn) {
    bestBtn.addEventListener('click', () => {
      scanCurrentArea().catch((err) => console.error('Best shade scan failed:', err));
    });
  }

  // + Add spot
  const addSpotBtn = byId('addSpotBtn') || byId('openAddSpotBtn') || findButtonByText('add spot');
  if (addSpotBtn) {
    addSpotBtn.addEventListener('click', () => {
      const formEl = byId('addSpotForm') || byId('communityForm') || document.querySelector('[data-add-spot-form]');
      if (formEl) {
        formEl.classList.toggle('hidden');
        formEl.style.display = formEl.style.display === 'none' ? 'block' : '';
      }
      window.ShadeCommonsApp.enableClickToPin();
    });
  }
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
  scanCurrentArea,
  submitCommunitySpot
};

applySavedTheme();
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bindUiControls);
} else {
  bindUiControls();
}
updateCoordinateReadout();
scanCurrentArea().catch(() => {});
