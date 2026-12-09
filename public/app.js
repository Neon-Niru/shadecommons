const map = L.map('map', { zoomControl: true }).setView([12.9196, 80.1403], 16);

L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
  maxZoom: 19,
  attribution: 'Tiles &copy; Esri &mdash; OpenStreetMap contributors'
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
          <line x1="21
