import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Circle, GeoJSON, MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { colorHex } from './Vehicles';

// Interactive OpenStreetMap for Sakay All (Leaflet + React Leaflet).
// - Streets and landmarks: OpenStreetMap tiles.
// - Barangay boundaries: official PSA/NAMRIA polygons served by ngilo-api (/api/coverage).
// - Road routes: OSRM, requested by ngilo-api (/api/fare or /api/maps/routes), drawn in each service's colour.
// - Addresses: Nominatim, also through ngilo-api, only when a point is chosen (never while panning).

// OpenStreetMap's own tile server is free for light use and must show the attribution below.
// Set REACT_APP_TILE_URL in ngilo-app/.env to use another tile provider.
const TILE_URL = process.env.REACT_APP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · Routes: OSRM';

// Starting view: Kalibo and Numancia, Aklan.
const START_CENTER = [11.705, 122.355];
const START_ZOOM = 13;

const NAVY = '#142B4A';
const DESTINATION_RED = '#C8402F';

const pinIcon = (fill, letter) =>
  L.divIcon({
    className: 'osm-icon',
    html: `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="46" viewBox="0 0 36 48">
      <path d="M18 1.5C9 1.5 1.5 8.7 1.5 17.6 1.5 29.8 18 46.5 18 46.5s16.5-16.7 16.5-28.9C34.5 8.7 27 1.5 18 1.5z" fill="${fill}" stroke="#fff" stroke-width="2.5"/>
      <text x="18" y="23" font-family="Arial, sans-serif" font-size="15" font-weight="700" fill="#fff" text-anchor="middle">${letter}</text>
    </svg>`,
    iconSize: [34, 46],
    iconAnchor: [17, 45],
    popupAnchor: [0, -40],
  });

const ICONS = {
  pickup: pinIcon(NAVY, 'P'),
  destination: pinIcon(DESTINATION_RED, 'D'),
  transfer: L.divIcon({
    className: 'osm-icon',
    html: '<span class="osm-transfer">T</span>',
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  }),
  current: L.divIcon({
    className: 'osm-icon',
    html: '<span class="osm-current"></span>',
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  }),
  driver: L.divIcon({
    className: 'osm-icon',
    html: '<span class="osm-driver"><i class="bi bi-car-front-fill"></i></span>',
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  }),
};

const serviceIcon = (color, verified) =>
  L.divIcon({
    className: 'osm-icon',
    html: `<span class="osm-service ${verified ? '' : 'unverified'}" style="background:${colorHex(color)}"></span>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });

// Decodes an encoded polyline (precision 5, the format OSRM returns) into [lat, lng] pairs.
function decodePolyline(encoded) {
  const points = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    for (const axis of [0, 1]) {
      let result = 0;
      let shift = 0;
      let byte;
      do {
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += delta;
      else lng += delta;
    }
    points.push([lat / 1e5, lng / 1e5]);
  }
  return points;
}

const toLatLng = (p) => (p && p.lat != null ? [Number(p.lat), Number(p.lng)] : null);
const formatKm = (m) => `${(m / 1000).toFixed(1)} km`;
const formatMin = (s) => `${Math.max(1, Math.round(s / 60))} min`;

let placesCache = null; // { at, data } shared by every map on the page
let coverageCache = null; // barangay boundaries, loaded once

// Marker details. While the passenger is choosing spots, a popup would sit on top of the map and swallow
// the next tap, so the details appear as a hover/press tooltip instead.
function Info({ asTooltip, children }) {
  return asTooltip ? <Tooltip direction="top" offset={[0, -10]}>{children}</Tooltip> : <Popup>{children}</Popup>;
}

// Passes map clicks to the page.
function ClickHandler({ onClick }) {
  useMapEvents({
    click: (event) => onClick?.({ lat: event.latlng.lat, lng: event.latlng.lng }),
  });
  return null;
}

// Fits the view to the trip when it changes, and gives the parent a handle to move the map.
function ViewController({ fitPoints, fitKey, mapRef }) {
  const map = useMap();
  const lastKey = useRef('');
  mapRef.current = map;
  useEffect(() => {
    if (!fitKey || lastKey.current === fitKey || !fitPoints.length) return;
    lastKey.current = fitKey;
    if (fitPoints.length === 1) map.setView(fitPoints[0], Math.max(map.getZoom(), 15));
    else map.fitBounds(L.latLngBounds(fitPoints), { padding: [40, 40], maxZoom: 16 });
  }, [map, fitKey, fitPoints]);
  return null;
}

function MapView({
  apiRequest,
  pickup,
  destination,
  segments = [],
  routes: givenRoutes = null, // routes already worked out by /api/fare; otherwise the map asks /api/maps/routes
  pickupPoint = null,
  destinationPoint = null,
  currentLocation = null, // passenger's GPS position { lat, lng, accuracy }
  onMapClick, // ({ lat, lng }) — the passenger taps the map to choose a spot
  onMovePoint, // (role, { lat, lng }) — lets the passenger drag the pickup / destination pin
  showCoverage = false, // shade the barangays each service covers
  driverLocation = null, // { location: {lat,lng}, accuracy, heading } — assigned driver, live ride only
  selfLocation = null, // a driver's own position on their dashboard
  availableDriver = null, // booking: the online driver picked for the first ride ({ name, serviceName, status, location })
  activeSegmentSeq = null,
  editablePlaces = false, // admin: drag place markers to their real position
  onPlaceMoved,
  refreshKey = 0,
  eyebrow = 'ROUTE MAP',
  title = 'Kalibo and Numancia, Aklan',
  note,
}) {
  const mapRef = useRef(null);
  const [places, setPlaces] = useState([]);
  const [coverage, setCoverage] = useState(coverageCache);
  const [placesError, setPlacesError] = useState('');
  const [fetchedRoutes, setFetchedRoutes] = useState([]);
  const [routeError, setRouteError] = useState('');
  const [routeLoading, setRouteLoading] = useState(false);
  const [tilesFailing, setTilesFailing] = useState(false);

  // Barangay boundaries, shaded in the colour of the service that covers them (grey = no service yet).
  useEffect(() => {
    if (!showCoverage || coverageCache) return undefined;
    let ignore = false;
    apiRequest('/coverage')
      .then((data) => {
        coverageCache = data;
        if (!ignore) setCoverage(data);
      })
      .catch((error) => {
        if (!ignore) setPlacesError(error.message);
      });
    return () => {
      ignore = true;
    };
  }, [showCoverage, apiRequest]);

  // Sakay All service markers and the transfer point, with positions saved by ngilo-api.
  useEffect(() => {
    let ignore = false;
    const fresh = placesCache && Date.now() - placesCache.at < 60_000 && !refreshKey;
    const request = fresh ? Promise.resolve(placesCache.data) : apiRequest('/places');
    request
      .then((data) => {
        if (ignore) return;
        placesCache = { at: Date.now(), data };
        setPlaces(data.places || []);
        setPlacesError('');
      })
      .catch((error) => {
        if (!ignore) setPlacesError(error.message);
      });
    return () => {
      ignore = true;
    };
  }, [apiRequest, refreshKey]);

  const placeByName = useMemo(() => Object.fromEntries(places.map((p) => [p.name, p])), [places]);

  const routeSegments = useMemo(
    () =>
      segments.map((s, i) => ({
        from: s.from,
        to: s.to,
        seq: s.seq || i + 1,
        serviceName: s.serviceName,
        color: colorHex(s.serviceColor || s.color),
      })),
    [segments],
  );

  const routeKey = JSON.stringify({
    s: routeSegments.map((s) => [s.from, s.to]),
    p: pickupPoint && [Number(pickupPoint.lat).toFixed(5), Number(pickupPoint.lng).toFixed(5)],
    d: destinationPoint && [Number(destinationPoint.lat).toFixed(5), Number(destinationPoint.lng).toFixed(5)],
  });

  const hasGivenRoutes = Boolean(givenRoutes);

  // Road routes for every segment when the page didn't pass them in (debounced).
  useEffect(() => {
    if (hasGivenRoutes || !routeSegments.length) {
      setFetchedRoutes([]);
      setRouteError('');
      return undefined;
    }
    let ignore = false;
    const timer = setTimeout(() => {
      setRouteLoading(true);
      apiRequest('/maps/routes', {
        method: 'POST',
        body: { segments: routeSegments.map(({ from, to }) => ({ from, to })), pickupPoint, destinationPoint },
      })
        .then((data) => {
          if (ignore) return;
          setFetchedRoutes(data.routes || []);
          const failed = (data.routes || []).filter((r) => !r.ok);
          setRouteError(failed.length ? failed.map((r) => `${r.from} → ${r.to}: ${r.error}`).join(' ') : '');
        })
        .catch((error) => {
          if (!ignore) {
            setFetchedRoutes([]);
            setRouteError(error.message);
          }
        })
        .finally(() => {
          if (!ignore) setRouteLoading(false);
        });
    }, 400);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
    // routeKey captures segments and pins
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey, apiRequest, hasGivenRoutes]);

  const routes = givenRoutes || fetchedRoutes;
  const routeLines = useMemo(
    () => routes.map((route) => (route.ok && route.polyline ? decodePolyline(route.polyline) : null)),
    [routes],
  );

  const firstFrom = routeSegments[0]?.from || pickup;
  const lastTo = routeSegments[routeSegments.length - 1]?.to || destination;
  const pickupPos =
    toLatLng(pickupPoint) || toLatLng(routes[0]?.ok && routes[0].origin) || toLatLng(placeByName[firstFrom]?.location);
  const destinationPos =
    toLatLng(destinationPoint) ||
    toLatLng(routes[routes.length - 1]?.ok && routes[routes.length - 1].destination) ||
    toLatLng(placeByName[lastTo]?.location);
  const transfers = routeSegments
    .slice(0, -1)
    .map((s) => ({ name: s.to, position: toLatLng(placeByName[s.to]?.location) }))
    .filter((t) => t.position);

  const live = driverLocation?.location ? driverLocation : selfLocation;
  const livePos = toLatLng(live?.location);
  const currentPos = toLatLng(currentLocation);
  const availablePos = toLatLng(availableDriver?.location); // only set when the driver's phone shared it

  // Fit the view when the trip changes (not on every driver location update).
  const fitPoints = useMemo(() => {
    const list = [...routeLines.filter(Boolean).flat()];
    [pickupPos, destinationPos, ...transfers.map((t) => t.position)].forEach((p) => p && list.push(p));
    if (!list.length && !onMapClick) places.forEach((p) => p.location && list.push(toLatLng(p.location)));
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey, routeLines, places.length]);
  const fitKey = fitPoints.length ? `${routeKey}|${routeLines.length}|${places.length}` : '';

  const draggable = Boolean(onMovePoint);
  const picking = Boolean(onMapClick); // the next tap on the map chooses a spot
  const coverageStyle = (feature) => {
    const color = feature.properties.color;
    return {
      fillColor: color ? colorHex(color) : '#8A8F98',
      fillOpacity: color ? 0.1 : 0.2,
      color: color ? colorHex(color) : '#8A8F98',
      opacity: 0.7,
      weight: 1,
    };
  };

  const recenter = () => {
    if (currentPos && mapRef.current) mapRef.current.setView(currentPos, Math.max(mapRef.current.getZoom(), 16));
  };
  const showServiceArea = () => mapRef.current?.setView(START_CENTER, START_ZOOM);

  const missingPlaces = places.filter((p) => !p.location).map((p) => p.name);
  const totalDistance = routes.reduce((sum, r) => sum + (r.ok ? r.distanceMeters : 0), 0);
  const totalDuration = routes.reduce((sum, r) => sum + (r.ok ? r.durationSeconds : 0), 0);

  return (
    <div className="map-card">
      <div className="map-heading">
        <div>
          <span className="eyebrow">{eyebrow}</span>
          <h3>{title}</h3>
        </div>
        <span className="simulation-badge">
          <i className="bi bi-map" /> OpenStreetMap
        </span>
      </div>

      <div className={`osm-frame ${onMapClick ? 'pickable' : ''}`}>
        <MapContainer
          center={START_CENTER}
          zoom={START_ZOOM}
          minZoom={8}
          className="osm-canvas"
          scrollWheelZoom={Boolean(onMapClick)}
          aria-label={`Map: ${title}`}
        >
          <TileLayer
            url={TILE_URL}
            attribution={ATTRIBUTION}
            maxZoom={19}
            eventHandlers={{ tileerror: () => setTilesFailing(true), tileload: () => setTilesFailing(false) }}
          />
          <ViewController fitPoints={fitPoints} fitKey={fitKey} mapRef={mapRef} />
          {onMapClick && <ClickHandler onClick={onMapClick} />}

          {showCoverage && coverage && (
            <GeoJSON key="coverage" data={coverage} style={coverageStyle} interactive={false} />
          )}

          {places
            .filter((p) => p.location && p.kind !== 'transfer')
            .map((place) => (
              <Marker
                key={place.name}
                position={toLatLng(place.location)}
                icon={serviceIcon(place.color, place.source === 'manual')}
                draggable={editablePlaces}
                zIndexOffset={100}
                eventHandlers={
                  editablePlaces
                    ? { dragend: (e) => onPlaceMoved?.(place.name, e.target.getLatLng()) }
                    : picking
                      ? { click: (e) => onMapClick(e.latlng) } // tapping a service marker picks that spot
                      : undefined
                }
              >
                <Info asTooltip={picking}>
                  <div className="osm-info">
                    <strong>{place.name} Tricycle Service</strong>
                    <small>
                      {place.residential ? 'Residential area' : 'Tricycle service'} · {place.town}
                    </small>
                    <small>
                      {place.source === 'manual'
                        ? 'Service location set by the administrator.'
                        : 'Position of this barangay in OpenStreetMap. Not a terminal or a live driver.'}
                    </small>
                  </div>
                </Info>
              </Marker>
            ))}

          {places
            .filter((p) => p.location && p.kind === 'transfer' && (editablePlaces || !routeSegments.length))
            .map((place) => (
              <Marker
                key={place.name}
                position={toLatLng(place.location)}
                icon={ICONS.transfer}
                draggable={editablePlaces}
                eventHandlers={
                  editablePlaces
                    ? { dragend: (e) => onPlaceMoved?.(place.name, e.target.getLatLng()) }
                    : picking
                      ? { click: (e) => onMapClick(e.latlng) }
                      : undefined
                }
              >
                <Info asTooltip={picking}>
                  <div className="osm-info">
                    <strong>{place.name}</strong>
                    <small>Transfer point between Kalibo and Numancia services.</small>
                    {!place.precise && <small>Approximate: position of the street in OpenStreetMap.</small>}
                  </div>
                </Info>
              </Marker>
            ))}

          {routeLines.map((line, index) => {
            if (!line) return null;
            const segment = routeSegments[index] || {};
            const dimmed = activeSegmentSeq && segment.seq !== activeSegmentSeq;
            return (
              <React.Fragment key={`route-${index}`}>
                <Polyline positions={line} pathOptions={{ color: '#fff', weight: 9, opacity: dimmed ? 0.5 : 0.95 }} interactive={false} />
                <Polyline
                  positions={line}
                  pathOptions={{ color: segment.color || NAVY, weight: 5, opacity: dimmed ? 0.45 : 1 }}
                  interactive={false}
                />
              </React.Fragment>
            );
          })}

          {transfers.map((t) => (
            <Marker
              key={`transfer-${t.name}`}
              position={t.position}
              icon={ICONS.transfer}
              zIndexOffset={400}
              eventHandlers={picking ? { click: (e) => onMapClick(e.latlng) } : undefined}
            >
              <Info asTooltip={picking}>Transfer at {t.name}</Info>
            </Marker>
          ))}

          {[
            ['pickup', pickupPos, `Pickup: ${firstFrom || ''}`],
            ['destination', destinationPos, `Destination: ${lastTo || ''}`],
          ].map(([role, position, label]) =>
            position ? (
              <Marker
                key={role}
                position={position}
                icon={ICONS[role]}
                draggable={draggable}
                zIndexOffset={500}
                title={draggable ? `${label} (drag to move)` : label}
                eventHandlers={draggable ? { dragend: (e) => onMovePoint(role, e.target.getLatLng()) } : undefined}
              >
                <Info asTooltip={picking}>{label}</Info>
              </Marker>
            ) : null,
          )}

          {currentPos && (
            <>
              {currentLocation.accuracy > 0 && currentLocation.accuracy < 1000 && (
                <Circle
                  center={currentPos}
                  radius={currentLocation.accuracy}
                  pathOptions={{ color: '#1A73E8', weight: 1, opacity: 0.4, fillOpacity: 0.12 }}
                  interactive={false}
                />
              )}
              <Marker
                position={currentPos}
                icon={ICONS.current}
                zIndexOffset={600}
                eventHandlers={picking ? { click: (e) => onMapClick(e.latlng) } : undefined}
              >
                <Info asTooltip={picking}>Your current location</Info>
              </Marker>
            </>
          )}

          {livePos && (
            <>
              {live.accuracy > 0 && live.accuracy < 500 && (
                <Circle
                  center={livePos}
                  radius={live.accuracy}
                  pathOptions={{ color: driverLocation?.location ? '#0F7B5F' : '#1A73E8', weight: 1, opacity: 0.4, fillOpacity: 0.12 }}
                  interactive={false}
                />
              )}
              <Marker
                position={livePos}
                icon={driverLocation?.location ? ICONS.driver : ICONS.current}
                zIndexOffset={700}
                title={driverLocation?.location ? "Your driver's current location" : 'Your current location'}
              >
                <Popup>{driverLocation?.location ? "Your driver's current location" : 'Your current location'}</Popup>
              </Marker>
            </>
          )}
          {availablePos && (
            <Marker
              position={availablePos}
              icon={ICONS.driver}
              zIndexOffset={650}
              eventHandlers={picking ? { click: (e) => onMapClick(e.latlng) } : undefined}
            >
              <Info asTooltip={picking}>
                <strong>{availableDriver.name}</strong>
                <br />
                {availableDriver.serviceName} · Online ({availableDriver.status})
                <br />
                <small>Location shared {availableDriver.locationSecondsAgo}s ago</small>
              </Info>
            </Marker>
          )}
        </MapContainer>

        <div className="osm-controls">
          {currentPos && (
            <button type="button" onClick={recenter} title="Go to my location" aria-label="Go to my location">
              <i className="bi bi-crosshair" />
            </button>
          )}
          <button type="button" onClick={showServiceArea} title="Show Kalibo and Numancia" aria-label="Show Kalibo and Numancia">
            <i className="bi bi-arrows-fullscreen" />
          </button>
        </div>
        {routeLoading && (
          <div className="osm-chip">
            <span className="spinner-border spinner-border-sm" /> Finding road route…
          </div>
        )}
      </div>

      {tilesFailing && (
        <p className="osm-warning">
          <i className="bi bi-wifi-off" /> Some map tiles could not load. Check your internet connection.
        </p>
      )}
      {missingPlaces.length > 0 && (
        <p className="osm-warning">
          <i className="bi bi-info-circle" /> Not on the map yet: {missingPlaces.join(', ')}.{' '}
          {editablePlaces
            ? 'OpenStreetMap has no matching place inside the right barangay. Pick it under “Place a marker”, then tap its real position.'
            : 'An administrator can place them.'}
        </p>
      )}
      {placesError && (
        <p className="osm-warning">
          <i className="bi bi-exclamation-triangle" /> {placesError}
        </p>
      )}
      {routeError && (
        <p className="osm-warning">
          <i className="bi bi-exclamation-triangle" /> {routeError}
        </p>
      )}

      {routes.some((r) => r.ok) && (
        <ol className="osm-route-list">
          {routes.map((route, index) => {
            const segment = routeSegments[index] || {};
            return (
              <li
                key={`${route.from}-${route.to}-${index}`}
                className={activeSegmentSeq && segment.seq === activeSegmentSeq ? 'active' : ''}
              >
                <span className="osm-swatch" style={{ background: segment.color }} />
                <span>
                  <strong>
                    Ride {index + 1}
                    {segment.serviceName ? ` · ${segment.serviceName}` : ''}
                  </strong>
                  <small>
                    {route.from} → {route.to}
                  </small>
                </span>
                <span className="osm-route-meta">
                  {route.ok ? `${formatKm(route.distanceMeters)} · ${formatMin(route.durationSeconds)}` : 'No route'}
                </span>
              </li>
            );
          })}
          {routes.length > 1 && (
            <li className="osm-total">
              <span />
              <span>
                <strong>Whole trip</strong>
              </span>
              <span className="osm-route-meta">
                {formatKm(totalDistance)} · {formatMin(totalDuration)}
              </span>
            </li>
          )}
        </ol>
      )}

      <div className="map-legend">
        {currentLocation !== null && (
          <span>
            <i className="legend-dot current" /> Your location
          </span>
        )}
        <span>
          <i className="legend-pin pickup">P</i> Pickup
        </span>
        <span>
          <i className="legend-pin destination">D</i> Destination
        </span>
        <span>
          <i className="legend-pin transfer">T</i> Transfer
        </span>
        <span>
          <i className="legend-dot service" /> Tricycle service
        </span>
        {availablePos && (
          <span>
            <i className="legend-dot driver" /> Available driver
          </span>
        )}
        {(driverLocation || selfLocation) && (
          <span>
            <i className={`legend-dot ${driverLocation ? 'driver' : 'current'}`} />{' '}
            {driverLocation ? 'Driver location' : 'Your location'}
          </span>
        )}
        {showCoverage && (
          <span>
            <i className="legend-dot uncovered" /> Barangay with no service yet
          </span>
        )}
        <small>
          {note ||
            (onMapClick
              ? 'Tap the map to choose your destination. Drag P or D to move them. Shaded areas follow each service’s colour.'
              : 'Route lines and markers use each service’s colour.')}
        </small>
      </div>
    </div>
  );
}

export default MapView;
