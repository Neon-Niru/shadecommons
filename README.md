# SHADE COMMONS — INDIA

India-wide interactive shade discovery platform using OpenStreetMap, Leaflet, Overpass and pedestrian routing.

## Added live-navigation features

- Browser GPS current location.
- Optional continuous live-location tracking using `watchPosition`.
- Automatic refresh of nearby mapped shade candidates as the person moves.
- Straight-line distance for quick ranking.
- Pedestrian route calculation from the person's coordinates to a selected shade candidate.
- Estimated walking distance and time.
- Highlighted walking route on the Leaflet map.
- Turn-by-turn maneuver text when the routing service returns it.
- **Find best shade** compares walking routes to the nearest loaded candidates and recommends the candidate with the shortest estimated walking time.
- Route requests are limited to 20 km to keep the demo responsive.

## Important accuracy wording

The app never treats an OSM-mapped tree or shelter as field-verified shade. It is a **mapped candidate** unless separately verified. OSM coverage varies by area.

Walking distance/time are route estimates from the pedestrian routing service, not guaranteed real-time travel times. Traffic, temporary closures and local conditions can change actual travel time.

## Data/services

- Map: OpenStreetMap tiles + Leaflet.
- Shade discovery: Overpass API.
- Place search: Photon with Nominatim fallback.
- Reverse geocoding: Nominatim.
- Pedestrian routing: Valhalla, using OpenStreetMap road/path data.

Valhalla supports pedestrian routing and returns route distance, estimated elapsed time and maneuver instructions. The public endpoint is best-effort; the app displays a graceful fallback when routing is unavailable.

## Windows setup

1. Extract this ZIP.
2. Open the `shade-commons-india` folder in VS Code.
3. Open Terminal.
4. Run:

```bash
npm start
```

5. Open `http://localhost:3000`.
6. Click **Use my location** and allow location permission.
7. Click **Track my movement** for continuous GPS updates.
8. Click **Find best shade** to compare pedestrian routes to nearby loaded candidates.
9. Click **Walk** on any nearby candidate for route directions.

No API key is required for the default public routing endpoint, but public services are rate-limited and best-effort. For a production deployment, configure your own routing provider/server with `VALHALLA_URL`.

## Testing note

Local syntax/startup can be tested without external network access. Live GPS depends on the browser and device, and live OSM/Overpass/Valhalla calls depend on internet connectivity and public service availability. This environment cannot honestly certify every external service call.
