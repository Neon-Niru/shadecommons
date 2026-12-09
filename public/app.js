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
      <div style
