const sharp = require('sharp');
const db = require('./databaseServer');



class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function ensure(condition, status, message) {
  if (!condition) throw new HttpError(status, message);
}

function requireRecord(record, label) {
  ensure(record, 404, `${label} not found.`);
  return record;
}

const text = (value, max = 120) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

function requireChoice(value, choices, message) {
  ensure(choices.includes(value), 400, message);
  return value;
}

function readName(value, label, max = 60) {
  const name = text(value, max);
  ensure(name, 400, `Enter the ${label}.`);
  return name;
}

function readAmount(value, label) {
  const amount = Number(value ?? 0);
  ensure(Number.isFinite(amount) && amount >= 0 && amount <= 1000, 400, `${label} must be from 0 to 1000 pesos.`);
  return Math.round(amount * 100) / 100;
}

function readIdList(value, isValid, message) {
  const ids = [...new Set(Array.isArray(value) ? value : [])];
  ensure(ids.every(isValid), 400, message);
  return ids;
}



const TOWNS = ['Kalibo', 'Numancia'];
const TRANSFER_TOWN = 'Kalibo';
const AREA = { south: 11.55, west: 122.2, north: 11.85, east: 122.5 };
let configuration = { services: [], barangays: [], fareRules: [], transferPoint: null };

async function loadConfiguration() {
  const { services, barangays, fareRules, transferPoint } = await db.readConfiguration();
  const barangayList = barangays.map((b) => ({ ...b, coordinates: JSON.parse(b.coordinates), active: Boolean(b.active) }));
  configuration = {
    barangays: barangayList,
    services: services.map((s) => {
      const barangayIds = s.barangayIds ? s.barangayIds.split(',').map(Number) : [];
      const names = barangayIds.map((id) => barangayList.find((b) => b.id === id)?.name).filter(Boolean);
      return { ...s, residential: s.type === 'residential', active: Boolean(s.active), barangayIds, barangays: names };
    }),
    fareRules: fareRules.map((r) => ({ ...r, active: Boolean(r.active) })),
    transferPoint: transferPoint?.name || null,
  };
}

async function saveConfiguration(work) {
  try {
    return await db.transaction(work);
  } finally {
    await loadConfiguration();
  }
}



function insideRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function insideBarangay(lng, lat, barangay) {
  const polygons = barangay.type === 'Polygon' ? [barangay.coordinates] : barangay.coordinates;
  return polygons.some(([outer, ...holes]) => insideRing(lng, lat, outer) && !holes.some((h) => insideRing(lng, lat, h)));
}

const findBarangayById = (id) => configuration.barangays.find((b) => b.id === Number(id));
const findBarangay = (lat, lng) => configuration.barangays.find((b) => b.active && insideBarangay(lng, lat, b));

function validateServiceArea(point) {
  const lat = Number(point?.lat);
  const lng = Number(point?.lng);
  ensure(Number.isFinite(lat) && Number.isFinite(lng), 400, 'Choose a point on the map.');
  const barangay = findBarangay(lat, lng);
  ensure(barangay, 422, 'That spot is outside the Sakay All service area. Choose a place inside Kalibo or Numancia, Aklan.');
  const { name, id, town } = barangay;
  return { lat, lng, barangay: name, barangayId: id, town, label: `${name}, ${town}`, services: servicesFor(barangay) };
}

function coverageGeoJson() {
  const features = configuration.barangays.filter((b) => b.active).map((b) => {
    const services = servicesFor(b).map(findService);
    const properties = { name: b.name, town: b.town, color: services[0]?.color || null, services: services.map((s) => s.name) };
    return { type: 'Feature', geometry: { type: b.type, coordinates: b.coordinates }, properties };
  });
  return { type: 'FeatureCollection', features };
}

function barangayResponse({ coordinates, ...barangay }, withBoundary = false) {
  const serviceIds = configuration.services.filter((s) => s.barangayIds.includes(barangay.id)).map((s) => s.serviceId);
  return { ...barangay, serviceIds, ...(withBoundary ? { coordinates } : {}) };
}

const listBarangays = () => configuration.barangays.map((b) => barangayResponse(b));
const getBarangay = (id) => barangayResponse(requireRecord(findBarangayById(id), 'Barangay'), true);

function readBoundary(value) {
  let geometry = value;
  try {
    if (typeof geometry === 'string') geometry = JSON.parse(geometry);
  } catch {
    throw new HttpError(400, 'The boundary is not valid GeoJSON.');
  }
  if (geometry?.type === 'Feature') geometry = geometry.geometry;
  const inArea = ([lng, lat] = []) => lat >= AREA.south && lat <= AREA.north && lng >= AREA.west && lng <= AREA.east;
  const validRing = (ring) => Array.isArray(ring) && ring.length >= 4 && ring.every((p) => Array.isArray(p) && inArea(p));
  const validPolygon = (polygon) => Array.isArray(polygon) && polygon.length > 0 && polygon.every(validRing);
  const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.coordinates;
  const valid = ['Polygon', 'MultiPolygon'].includes(geometry?.type) && Array.isArray(polygons) && polygons.every(validPolygon);
  ensure(valid, 400, 'The boundary must be a GeoJSON Polygon or MultiPolygon inside Kalibo and Numancia.');
  return { geometry_type: geometry.type, coordinates: JSON.stringify(geometry.coordinates) };
}

function readBarangayForm(body, existing = null) {
  const town = requireChoice(body.town, TOWNS, 'Choose Kalibo or Numancia.');
  const psgc = text(body.psgc, 12) || null;
  ensure(!psgc || /^\d{9,10}$/.test(psgc), 400, 'The PSGC code must be 9 or 10 digits.');
  const hasBoundary = body.boundary !== undefined && body.boundary !== '';
  ensure(hasBoundary || existing, 400, 'Add the barangay boundary as GeoJSON from an official source.');
  const serviceIds = readIdList(body.serviceIds, (id) => findService(id)?.town === town, `Choose ${town} services only.`);
  const values = { name: readName(body.name, 'barangay name'), town, psgc, is_active: body.active === false ? 0 : 1 };
  return { values: { ...values, ...(hasBoundary ? readBoundary(body.boundary) : {}) }, serviceIds };
}

async function createBarangay(body) {
  const { values, serviceIds } = readBarangayForm(body);
  await saveConfiguration(async () => {
    const { id } = await db.insertRecord('barangays', { ...values, created_at: db.now(), updated_at: db.now() });
    await db.replaceServiceAreas('barangay_id', id, 'service_id', serviceIds);
  });
}

async function updateBarangay(id, body) {
  const barangay = requireRecord(findBarangayById(id), 'Barangay');
  const { values, serviceIds } = readBarangayForm(body, barangay);
  ensure(values.town === barangay.town || !barangay.psgc, 400, 'An official barangay cannot change municipality.');
  await saveConfiguration(async () => {
    await db.updateRecord('barangays', 'barangay_id', barangay.id, values);
    await db.replaceServiceAreas('barangay_id', barangay.id, 'service_id', serviceIds);
  });
}

async function deleteBarangay(id) {
  const barangay = requireRecord(findBarangayById(id), 'Barangay');
  const used = configuration.fareRules.some((r) => r.destinationBarangayId === barangay.id);
  ensure(!used, 409, `A fare rule uses ${barangay.name}. Change or delete that rule first.`);
  await saveConfiguration(() => db.run('DELETE FROM barangays WHERE barangay_id = ?', [barangay.id]));
}



const listServices = () => configuration.services;
const findService = (serviceId) => configuration.services.find((s) => s.serviceId === serviceId);
const hubService = (town) => configuration.services.find((s) => s.active && s.type === 'poblacion' && s.town === town);
const homeBarangays = (service) => (service.type === 'poblacion' ? ['Poblacion'] : service.barangays);

function servicesFor(barangay) {
  return configuration.services
    .filter((s) => s.active && s.town === barangay.town && s.barangayIds.includes(barangay.id))
    .sort((a, b) => (a.type === 'poblacion') - (b.type === 'poblacion'))
    .map((s) => s.serviceId);
}

function backupService(serviceId) {
  const service = findService(serviceId);
  const hub = service && hubService(service.town);
  if (!hub || hub.serviceId === serviceId) return null;
  return service.barangayIds.every((id) => hub.barangayIds.includes(id)) ? hub.serviceId : null;
}

function servedServices(driverServiceId) {
  const serves = (s) => s.serviceId === driverServiceId || backupService(s.serviceId) === driverServiceId;
  return configuration.services.filter(serves).map((s) => s.serviceId);
}

function readServiceForm(body, serviceId = null) {
  const town = requireChoice(body.town, TOWNS, 'Choose Kalibo or Numancia.');
  const type = requireChoice(body.type, ['poblacion', 'main', 'residential'], 'Choose a service type.');
  const color = text(body.color, 7);
  ensure(/^#[0-9a-fA-F]{6}$/.test(color), 400, 'Choose a display colour.');
  const inTown = (id) => findBarangayById(id)?.town === town;
  const barangayIds = readIdList(body.barangayIds?.map(Number), inTown, `Assigned barangays must be in ${town}.`);
  const otherHub = hubService(town);
  const secondHub = type === 'poblacion' && body.active !== false && otherHub && otherHub.serviceId !== serviceId;
  ensure(!secondHub, 409, `${otherHub?.name} is already the Poblacion service of ${town}.`);
  const values = { name: readName(body.name, 'service name'), town, color: color.toUpperCase(), service_type: type };
  return { values: { ...values, description: text(body.description, 300), is_active: body.active === false ? 0 : 1 }, barangayIds };
}

async function createTricycleService(body) {
  const { values, barangayIds } = readServiceForm(body);
  await saveConfiguration(async () => {
    const serviceId = await db.newServiceId(values.name);
    await db.insertRecord('services', { service_id: serviceId, ...values, created_at: db.now(), updated_at: db.now() });
    await db.insertRecord('places', { name: values.name, service_id: serviceId, kind: 'service' });
    await db.replaceServiceAreas('service_id', serviceId, 'barangay_id', barangayIds);
  });
  refreshPlaceLocations().catch((error) => console.error('OpenStreetMap lookup failed:', error.message));
}

async function updateTricycleService(serviceId, body) {
  const service = requireRecord(findService(serviceId), 'Service');
  const { values, barangayIds } = readServiceForm(body, serviceId);
  await saveConfiguration(async () => {
    const { drivers } = await db.serviceUsage(serviceId);
    const message = `${service.name} has ${drivers} registered driver(s), so its municipality cannot change.`;
    ensure(values.town === service.town || !drivers, 409, message);
    await db.updateRecord('services', 'service_id', serviceId, values);
    await db.run("UPDATE places SET name = ? WHERE service_id = ? AND kind = 'service'", [values.name, serviceId]);
    await db.replaceServiceAreas('service_id', serviceId, 'barangay_id', barangayIds);
  });
}

async function deleteTricycleService(serviceId) {
  const service = requireRecord(findService(serviceId), 'Service');
  await saveConfiguration(async () => {
    const { drivers, rides } = await db.serviceUsage(serviceId);
    ensure(!drivers && !rides, 409, `${service.name} has drivers or ride history, so it cannot be deleted. Disable it instead.`);
    await db.run('DELETE FROM places WHERE service_id = ?', [serviceId]);
    await db.run('DELETE FROM services WHERE service_id = ?', [serviceId]);
  });
}



const listFareRules = () => configuration.fareRules;
const findFareRule = (ruleId) => requireRecord(configuration.fareRules.find((r) => r.ruleId === Number(ruleId)), 'Fare rule');

function fareLeg(legType, serviceId, from, to, destinationId = null) {
  const { name, color } = findService(serviceId);
  const fits = (r) => r.active && r.legType === legType && (!r.serviceId || r.serviceId === serviceId)
    && (!r.destinationBarangayId || r.destinationBarangayId === destinationId);
  const score = (r) => (r.serviceId ? 2 : 0) + (r.destinationBarangayId ? 1 : 0);
  const rule = configuration.fareRules.filter(fits).sort((a, b) => score(b) - score(a))[0];
  ensure(rule, 422, 'This trip has no active fare rule yet. Please ask the administrator.');
  return { serviceCode: serviceId, serviceName: name, color, from, to, farePerHead: rule.baseFare, additionalCharges: rule.additionalCharges };
}

function calculateFare(from, to, passengers = 1) {
  ensure(Number.isInteger(passengers) && passengers >= 1 && passengers <= 6, 400, 'Passengers must be between 1 and 6.');
  const start = findService(from.services[0]);
  const end = findService(to.services[0]);
  ensure(start, 422, `No Sakay All tricycle service picks up in ${from.label} yet.`);
  ensure(end, 422, `No Sakay All tricycle service goes to ${to.label} yet.`);
  const transfer = configuration.transferPoint;
  const otherTown = TOWNS.find((town) => town !== TRANSFER_TOWN);
  const hub = hubService(otherTown);
  const crossesTowns = start.town !== end.town;
  ensure(!crossesTowns || transfer, 422, 'The transfer point between the towns is not set up yet.');
  ensure(hub || (!crossesTowns && start.town !== otherTown), 422, `${otherTown} has no active Poblacion service, so this trip has no route yet.`);
  const legs = [];
  if (!crossesTowns && start.town === TRANSFER_TOWN) {
    legs.push(fareLeg('kalibo', end.serviceId, from.label, to.label, to.barangayId));
  } else if (start.town === TRANSFER_TOWN) {
    legs.push(fareLeg('kalibo', start.serviceId, from.label, transfer));
    if (end.residential) legs.push(fareLeg('inter_town', hub.serviceId, transfer, hub.name), fareLeg('residential', end.serviceId, hub.name, to.label, to.barangayId));
    else legs.push(fareLeg('inter_town', end.serviceId, transfer, to.label, to.barangayId));
  } else if (end.town === TRANSFER_TOWN) {
    if (start.residential) legs.push(fareLeg('residential', start.serviceId, from.label, hub.name), fareLeg('inter_town', hub.serviceId, hub.name, transfer));
    else legs.push(fareLeg('inter_town', start.serviceId, from.label, transfer));
    legs.push(fareLeg('kalibo', end.serviceId, transfer, to.label, to.barangayId));
  } else {
    const toResidential = start.serviceId === hub.serviceId && end.residential;
    const fromResidential = start.residential && end.serviceId === hub.serviceId;
    ensure(toResidential || fromResidential, 422, `This ${otherTown} route has no fare rule yet.`);
    legs.push(fareLeg('residential', toResidential ? end.serviceId : start.serviceId, from.label, to.label, to.barangayId));
  }
  const farePerHead = legs.reduce((sum, s) => sum + s.farePerHead, 0);
  const additionalCharges = legs.reduce((sum, s) => sum + s.additionalCharges, 0);
  const baseFare = farePerHead * passengers;
  const totalFare = baseFare + additionalCharges;
  return { from: from.label, to: to.label, segments: legs, transfers: legs.length - 1, farePerHead, passengers, baseFare, additionalCharges, totalFare };
}

function readFareRuleForm(body) {
  const serviceId = text(body.serviceId, 20) || null;
  const destinationBarangayId = body.destinationBarangayId ? Number(body.destinationBarangayId) : null;
  ensure(!serviceId || findService(serviceId), 400, 'Choose a registered tricycle service.');
  ensure(!destinationBarangayId || findBarangayById(destinationBarangayId), 400, 'Choose a registered barangay.');
  return {
    name: readName(body.name, 'rule name', 80),
    leg_type: requireChoice(body.legType, ['kalibo', 'inter_town', 'residential'], 'Choose which ride the rule is for.'),
    base_fare: readAmount(body.baseFare, 'Base fare'),
    additional_charges: readAmount(body.additionalCharges, 'Additional charges'),
    service_id: serviceId,
    destination_barangay_id: destinationBarangayId,
    is_active: body.active === false ? 0 : 1,
  };
}

function keepGeneralRule(rule) {
  const general = (r) => r.legType === rule.legType && r.ruleId !== rule.ruleId && r.active && !r.serviceId && !r.destinationBarangayId;
  ensure(configuration.fareRules.some(general), 409, 'Each ride type needs one active rule for all services and destinations. Add another one first.');
}

async function createFareRule(body) {
  const values = readFareRuleForm(body);
  await saveConfiguration(() => db.insertRecord('fare_rules', { ...values, created_at: db.now(), updated_at: db.now() }));
}

async function updateFareRule(ruleId, body) {
  const rule = findFareRule(ruleId);
  const values = readFareRuleForm(body);
  if (!values.is_active || values.service_id || values.destination_barangay_id || values.leg_type !== rule.legType) keepGeneralRule(rule);
  await saveConfiguration(() => db.updateRecord('fare_rules', 'rule_id', rule.ruleId, values));
}

async function deleteFareRule(ruleId) {
  const rule = findFareRule(ruleId);
  keepGeneralRule(rule);
  await saveConfiguration(() => db.run('DELETE FROM fare_rules WHERE rule_id = ?', [rule.ruleId]));
}



const ACTIVE_RIDE = ['Pending', 'Accepted', 'Assigned', 'In Progress'];
const MOVING_SEGMENT = ['Accepted', 'Arriving', 'Picked Up', 'In Transit'];
const DRIVER_STEPS = ['Accepted', 'Arriving', 'Picked Up', 'In Transit', 'Completed'];

async function updateRideStatus(rideId) {
  const ride = await db.get('SELECT status FROM rides WHERE ride_id = ?', [rideId]);
  const statuses = (await db.all('SELECT status FROM ride_segments WHERE ride_id = ?', [rideId])).map((s) => s.status);
  if (!ride || ride.status === 'Cancelled' || !statuses.length) return;
  let status = 'Pending';
  if (statuses.every((s) => s === 'Completed')) status = 'Completed';
  else if (statuses.some((s) => ['Completed', 'Arriving', 'Picked Up', 'In Transit'].includes(s))) status = 'In Progress';
  else if (statuses.includes('Accepted')) status = 'Accepted';
  else if (statuses.includes('Assigned')) status = 'Assigned';
  await db.updateRecord('rides', 'ride_id', rideId, { status });
}

function driversForService(serviceId, statuses, excludeIds = []) {
  const services = [serviceId, backupService(serviceId)].filter(Boolean);
  return db.all(
    `SELECT d.user_id, d.status, d.location_lat, d.location_lng, d.location_accuracy,
            strftime('%s', 'now') - strftime('%s', d.location_at) AS location_age,
            u.first_name, u.surname, u.username, s.name AS service_name, s.color AS service_color
     FROM drivers d JOIN users u ON u.user_id = d.user_id JOIN services s ON s.service_id = d.service_id
     WHERE d.service_id IN (${db.placeholders(services)}) AND d.status IN (${db.placeholders(statuses)}) AND u.is_active = 1
       AND d.user_id NOT IN (${db.placeholders(excludeIds)}) ORDER BY d.service_id = ? DESC, RANDOM()`,
    [...services, ...statuses, ...excludeIds, serviceId],
  );
}

function availableDriverResponse(d) {
  const fresh = d.location_lat !== null && d.location_age !== null && d.location_age <= 120;
  const initial = d.surname ? `${d.surname.trim()[0].toUpperCase()}.` : '';
  return {
    driverId: d.user_id, name: `${d.first_name || d.username} ${initial}`.trim(), serviceName: d.service_name,
    serviceColor: d.service_color, status: d.status, location: fresh ? { lat: d.location_lat, lng: d.location_lng } : null,
    accuracy: fresh ? d.location_accuracy : null, locationSecondsAgo: fresh ? d.location_age : null,
  };
}

async function findAvailableDriver(segment, excludeIds = [], preferredId = null) {
  const declined = await db.all('SELECT driver_id FROM segment_declines WHERE segment_id = ?', [segment.segment_id]);
  const drivers = await driversForService(segment.service_id, ['Available'], [...excludeIds, ...declined.map((d) => d.driver_id)]);
  return (drivers.find((d) => d.user_id === preferredId) || drivers[0])?.user_id || null;
}

async function assignDriver(segment, driverId) {
  await db.updateRecord('ride_segments', 'segment_id', segment.segment_id, { driver_id: driverId, status: 'Assigned' });
  await db.run("UPDATE drivers SET status = 'Driving' WHERE user_id = ?", [driverId]);
  await db.notify(driverId, `New ride request: ${segment.from_place} to ${segment.to_place}.`, segment.ride_id);
}

async function assignRandomDriver(segment, excludeIds = [], preferredId = null) {
  const driverId = await findAvailableDriver(segment, excludeIds, preferredId);
  if (driverId) await assignDriver(segment, driverId);
  else await db.updateRecord('ride_segments', 'segment_id', segment.segment_id, { driver_id: null, status: 'Waiting' });
  return driverId;
}

const freeDriver = (driverId) => db.run("UPDATE drivers SET status = 'Available' WHERE user_id = ? AND status = 'Driving'", [driverId]);

function waitingSegmentsFor(driver) {
  const codes = servedServices(driver.service_id);
  return db.all(
    `SELECT g.* FROM ride_segments g JOIN rides r ON r.ride_id = g.ride_id
     WHERE g.status = 'Waiting' AND g.driver_id IS NULL AND r.status <> 'Cancelled' AND g.service_id IN (${db.placeholders(codes)})
       AND g.segment_id NOT IN (SELECT segment_id FROM segment_declines WHERE driver_id = ?)
       AND NOT EXISTS (SELECT 1 FROM ride_segments p WHERE p.ride_id = g.ride_id AND p.seq < g.seq
                       AND p.status NOT IN ('Completed', 'Cancelled'))
     ORDER BY g.service_id = ? DESC, r.created_at`,
    [...codes, driver.user_id, driver.service_id],
  );
}

async function pendingBookingsFor(driver) {
  if (!['Online', 'Available'].includes(driver.status)) return [];
  const ids = (await waitingSegmentsFor(driver)).map((g) => g.segment_id);
  const segments = await db.listDriverSegments(`WHERE g.segment_id IN (${db.placeholders(ids)})`, ids);
  return ids.map((id) => segments.find((s) => s.segmentId === id));
}

async function offerWaitingSegment(driverId) {
  const driver = await db.get("SELECT user_id, service_id FROM drivers WHERE user_id = ? AND status = 'Available'", [driverId]);
  const [segment] = driver ? await waitingSegmentsFor(driver) : [];
  if (!segment) return;
  await assignDriver(segment, driverId);
  await updateRideStatus(segment.ride_id);
  await db.notifyPassenger(segment.ride_id, `A driver was assigned for ${segment.from_place} to ${segment.to_place}.`);
}

async function cancelRide(ride, message) {
  const open = await db.all("SELECT * FROM ride_segments WHERE ride_id = ? AND status NOT IN ('Completed', 'Cancelled')", [ride.ride_id]);
  for (const segment of open) {
    await db.updateRecord('ride_segments', 'segment_id', segment.segment_id, { status: 'Cancelled' });
    if (!segment.driver_id) continue;
    await freeDriver(segment.driver_id);
    await db.notify(segment.driver_id, `A ride (${segment.from_place} to ${segment.to_place}) was cancelled.`, ride.ride_id);
    await offerWaitingSegment(segment.driver_id);
  }
  if (ride.tricycle_id) await db.run("UPDATE tricycles SET status = 'Available' WHERE tricycle_id = ?", [ride.tricycle_id]);
  await db.updateRecord('rides', 'ride_id', ride.ride_id, { status: 'Cancelled' });
  await db.notify(ride.passenger_id, message, ride.ride_id);
}



const NOMINATIM_URL = (process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org').replace(/\/$/, '');
const OSRM_URL = (process.env.OSRM_URL || 'https://router.project-osrm.org').replace(/\/$/, '');
const CONTACT = (process.env.MAP_CONTACT_EMAIL || '').trim();
const USER_AGENT = `SakayAll/1.0 (tricycle booking school project${CONTACT ? `; ${CONTACT}` : ''})`;
const mapQueue = { last: Promise.resolve(), time: 0 };
const recentRouteCalls = new Map();

function fetchMapService(url, serviceName) {
  const next = mapQueue.last.then(async () => {
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, mapQueue.time + 1100 - Date.now())));
    let response;
    try {
      const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json', 'Accept-Language': 'en' };
      response = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new HttpError(502, `${serviceName} is not responding. Check your internet connection and try again.`);
    } finally {
      mapQueue.time = Date.now();
    }
    ensure(response.status !== 429, 503, `${serviceName} is busy. Please try again in a minute.`);
    ensure(response.status !== 403, 503, `${serviceName} refused the request. Check that MAP_CONTACT_EMAIL is a real address.`);
    ensure(response.ok || response.status === 400, 502, `${serviceName} error (${response.status}).`);
    return response.json();
  });
  mapQueue.last = next.catch(() => {});
  return next;
}

function nominatim(endpoint, params) {
  const query = new URLSearchParams({ format: 'jsonv2', 'accept-language': 'en', ...params, ...(CONTACT && { email: CONTACT }) });
  return fetchMapService(`${NOMINATIM_URL}/${endpoint}?${query}`, 'The address service (Nominatim)');
}

function allowRouteCall(userId) {
  const calls = (recentRouteCalls.get(userId) || []).filter((time) => Date.now() - time < 60_000);
  recentRouteCalls.set(userId, [...calls, Date.now()]);
  ensure(calls.length < 60, 429, 'Too many map requests. Try again in a minute.');
}

function shortAddress(result) {
  const parts = String(result.display_name || '').split(', ');
  return parts.filter((part) => !['Western Visayas', 'Philippines'].includes(part) && !/^\d{4}$/.test(part)).join(', ');
}

async function geocodePlace(place) {
  const service = findService(place.service_id);
  const q = place.search_text || `${place.name}, ${service?.town || 'Kalibo'}, Aklan`;
  const viewbox = `${AREA.west},${AREA.north},${AREA.east},${AREA.south}`;
  const results = await nominatim('search', { q, countrycodes: 'ph', viewbox, bounded: '1', limit: '5' });
  for (const result of Array.isArray(results) ? results : []) {
    const lat = Number(result.lat);
    const lng = Number(result.lon);
    const barangay = findBarangay(lat, lng);
    const fitsService = service && result.category === 'place' && barangay?.town === service.town
      && homeBarangays(service).includes(barangay.name);
    const fitsTransfer = !service && ['place', 'highway'].includes(result.category);
    if (barangay && (fitsService || fitsTransfer)) {
      return { lat, lng, address: shortAddress(result), osmRef: `${result.osm_type}/${result.osm_id}`, precise: service ? 1 : 0 };
    }
  }
  return null;
}

async function refreshPlaceLocations(everything = false) {
  const filter = everything ? "source IS NULL OR source = 'geocoded'" : 'source IS NULL';
  const places = await db.all(`SELECT name, service_id, search_text FROM places WHERE ${filter}`);
  const notFound = [];
  for (const place of places) {
    const found = await geocodePlace(place);
    if (!found) notFound.push(place.name);
    else await db.savePlaceLocation(place.name, found);
  }
  return { refreshed: places.length - notFound.length, notFound };
}

async function pointFor(placeName, pin) {
  if (pin) {
    const point = { lat: Number(pin.lat), lng: Number(pin.lng) };
    ensure(findBarangay(point.lat, point.lng), 400, 'Pins must be inside Kalibo or Numancia.');
    return point;
  }
  const place = await db.get('SELECT lat, lng FROM places WHERE name = ? AND lat IS NOT NULL', [placeName]);
  ensure(place, 409, `${placeName} has no map location yet. An administrator needs to place it.`);
  return place;
}

async function roadRoute(origin, destination) {
  const cacheKey = [origin.lat, origin.lng, destination.lat, destination.lng].map((n) => n.toFixed(5)).join(',');
  const cached = await db.get("SELECT * FROM route_cache WHERE cache_key = ? AND created_at >= datetime('now', '-30 days')", [cacheKey]);
  if (cached) return { polyline: cached.polyline, distanceMeters: cached.distance_m, durationSeconds: cached.duration_s };
  const coords = `${origin.lng},${origin.lat};${destination.lng},${destination.lat}`;
  const url = `${OSRM_URL}/route/v1/driving/${coords}?overview=full&geometries=polyline&alternatives=false&steps=false`;
  const data = await fetchMapService(url, 'The routing service (OSRM)');
  const route = data.routes?.[0];
  ensure(data.code === 'Ok' && route?.geometry, 422, 'No road route was found between these points.');
  const nearRoad = (data.waypoints || []).every((w) => w.distance <= 300);
  ensure(nearRoad, 422, 'One of the points is more than 300 m from a road. Choose a spot on or near a road.');
  const result = { polyline: route.geometry, distanceMeters: Math.round(route.distance), durationSeconds: route.duration };
  await db.run('INSERT OR REPLACE INTO route_cache (cache_key, polyline, distance_m, duration_s) VALUES (?, ?, ?, ?)',
    [cacheKey, result.polyline, result.distanceMeters, result.durationSeconds]);
  return result;
}

async function routesForSegments(segments, pickupPin, destinationPin) {
  const routes = [];
  for (const [index, segment] of segments.entries()) {
    try {
      const origin = await pointFor(segment.from, index === 0 ? pickupPin : null);
      const destination = await pointFor(segment.to, index === segments.length - 1 ? destinationPin : null);
      routes.push({ ok: true, ...segment, origin, destination, ...(await roadRoute(origin, destination)) });
    } catch (error) {
      if (error.status >= 500) throw error;
      routes.push({ ok: false, ...segment, error: error.message });
    }
  }
  return routes;
}

async function addressAt(point) {
  const key = `${point.lat.toFixed(4)},${point.lng.toFixed(4)}`;
  const cached = await db.get('SELECT address FROM address_cache WHERE cache_key = ?', [key]);
  if (cached) return cached.address;
  try {
    const result = await nominatim('reverse', { lat: String(point.lat), lon: String(point.lng), zoom: '18' });
    const address = result?.display_name ? shortAddress(result) : null;
    if (address) await db.run('INSERT OR REPLACE INTO address_cache (cache_key, address) VALUES (?, ?)', [key, address]);
    return address;
  } catch {
    return null;
  }
}

async function planTrip(body) {
  const from = validateServiceArea(body.pickup);
  const to = validateServiceArea(body.destination);
  const sameSpot = Math.abs(from.lat - to.lat) < 0.0002 && Math.abs(from.lng - to.lng) < 0.0002;
  ensure(!sameSpot, 400, 'Pickup and destination are the same spot.');
  const quote = calculateFare(from, to, body.passengers === undefined || body.passengers === '' ? 1 : Number(body.passengers));
  let routes = [];
  let routeError = null;
  try {
    routes = await routesForSegments(quote.segments, from, to);
    const failed = routes.find((r) => !r.ok);
    if (failed) routeError = `No road route for ${failed.from} → ${failed.to}: ${failed.error}`;
  } catch (error) {
    routeError = error.message;
  }
  const routed = !routeError && routes.length === quote.segments.length;
  for (const [index, segment] of quote.segments.entries()) {
    const drivers = await driversForService(segment.serviceCode, ['Available']);
    segment.availableDrivers = drivers.length;
    segment.onlineDrivers = (await driversForService(segment.serviceCode, ['Online', 'Available', 'Driving'])).length;
    segment.driver = index === 0 && drivers.length ? availableDriverResponse(drivers[0]) : null;
  }
  return {
    ...quote,
    pickup: { ...from, address: await addressAt(from) },
    destination: { ...to, address: await addressAt(to) },
    routes: routes.filter((r) => r.ok),
    routeError,
    distanceMeters: routed ? routes.reduce((sum, r) => sum + r.distanceMeters, 0) : null,
    durationSeconds: routed ? routes.reduce((sum, r) => sum + r.durationSeconds, 0) : null,
  };
}



const STATUS_LABELS = { Pending: 'Pending Driver Assignment', Waiting: 'Waiting for Available Driver', Assigned: 'Driver Assigned' };
const HISTORY_STATUSES = ['Pending', 'Assigned', 'Accepted', 'In Progress', 'Completed', 'Cancelled'];
const ROLE_HOMES = { admin: '/admin', driver: '/driver', passenger: '/home' };
const MONEY_FIELDS = ['fare', 'fare_per_head', 'farePerHead', 'totalFare', 'additionalCharges', 'additional_charges',
  'daily', 'weekly', 'monthly', 'earningsToday'];
const DATE_FIELDS = ['created_at', 'createdAt', 'requestedAt', 'completedAt', 'updatedAt', 'last_ride'];
const ID_FIELDS = ['id', 'ride_id', 'rideId'];
const dateFormat = new Intl.DateTimeFormat('en-PH', {
  timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
});

function formatRideDate(value) {
  if (!value) return 'Not available';
  const normalized = String(value).includes('T') ? String(value) : `${String(value).replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? String(value) : dateFormat.format(date);
}

const pesos = (value) => `₱${Number(value || 0).toFixed(2)}`;
const statusClass = (status = '') => `status-${status.toLowerCase().replace(/\s+/g, '-')}`;
const statusLabel = (status = '') => STATUS_LABELS[status] || status;
const shortId = (id = '') => id.slice(0, 8).toUpperCase();
const roleHome = (role) => ROLE_HOMES[role] || '/home';
const historyStatuses = () => HISTORY_STATUSES.map((status) => ({ status }));

function addDisplayText(value) {
  if (Array.isArray(value)) return typeof value[0] === 'number' ? value : value.map(addDisplayText);
  if (!value || typeof value !== 'object') return value;
  const result = {};
  for (const [key, item] of Object.entries(value)) result[key] = addDisplayText(item);
  for (const key of MONEY_FIELDS) if (key in value) result[`${key}Text`] = pesos(value[key]);
  for (const key of DATE_FIELDS) if (key in value) result[`${key}Text`] = formatRideDate(value[key]);
  for (const key of ID_FIELDS) if (typeof value[key] === 'string') result[`${key}Text`] = shortId(value[key]);
  if (typeof value.status === 'string') {
    result.statusLabel = statusLabel(value.status);
    result.statusClass = statusClass(value.status);
  }
  if ('passengers' in value && ('farePerHead' in value || 'fare_per_head' in value)) {
    const farePerHead = value.farePerHead ?? (value.fare_per_head || value.fare);
    result.baseFareText = pesos(farePerHead * (value.passengers || 1));
  }
  return result;
}



const PICTURE_RULES = {
  profile: {
    types: ['image/jpeg', 'image/png'], maxBytes: 1024 * 1024,
    typeError: 'Profile picture must be a JPG or PNG image.', sizeError: 'Profile picture must be under 1 MB.',
  },
  message: {
    types: ['image/jpeg', 'image/png', 'image/webp'], maxBytes: 10 * 1024 * 1024,
    typeError: 'Choose a JPG, PNG or WEBP picture.', sizeError: 'Pictures must be under 10 MB.',
  },
};
const MESSAGE_MAX_SIDE = 1280;
const MAX_PICTURE_LENGTH = 1_500_000;
const IMAGE_SIGNATURES = {
  'image/jpeg': (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  'image/png': (bytes) => bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
  'image/webp': (bytes) => bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
};
const toDataUrl = (type, bytes) => `data:${type};base64,${bytes.toString('base64')}`;

function readProfilePicture(value) {
  ensure(/^data:image\/(jpeg|png);base64,/.test(value || ''), 400, 'Add a JPG or PNG profile picture.');
  ensure(value.length <= MAX_PICTURE_LENGTH, 400, 'Profile picture must be under 1 MB.');
  return value;
}

function readMessageImage(value) {
  if (value === undefined || value === null || value === '') return null;
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(String(value));
  ensure(match, 400, 'Pictures must be JPG, PNG or WEBP images.');
  ensure(value.length <= MAX_PICTURE_LENGTH, 413, 'The picture is too large. Send one under 1 MB.');
  ensure(IMAGE_SIGNATURES[match[1]](Buffer.from(match[2].slice(0, 24), 'base64')), 400, 'That file is not a valid picture.');
  return value;
}

async function preparePicture(kind, type, bytes) {
  const rule = requireRecord(PICTURE_RULES[kind], 'Picture type');
  ensure(rule.types.includes(type), 400, rule.typeError);
  ensure(Buffer.isBuffer(bytes) && bytes.length <= rule.maxBytes, 400, rule.sizeError);
  const { width, height } = await sharp(bytes).metadata().catch(() => ({}));
  ensure(width && height, 400, 'That file is not a valid picture.');
  const original = toDataUrl(type, bytes);
  if (kind === 'profile') return readProfilePicture(original);
  if (Math.max(width, height) <= MESSAGE_MAX_SIDE && original.length <= MAX_PICTURE_LENGTH) return original;
  const resized = sharp(bytes).rotate()
    .resize({ width: MESSAGE_MAX_SIDE, height: MESSAGE_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' });
  for (const quality of [85, 70, 55, 40]) {
    const picture = toDataUrl('image/jpeg', await resized.clone().jpeg({ quality }).toBuffer());
    if (picture.length <= MAX_PICTURE_LENGTH) return picture;
  }
  throw new HttpError(413, 'This picture is too large to send. Try a smaller one.');
}

const LOCATION_SEND_MS = 10000;
const lastLocationSave = new Map();
const optionalNumber = (value) => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value));

async function saveDriverLocation(userId, { lat, lng }, body) {
  const waitMs = LOCATION_SEND_MS - (Date.now() - (lastLocationSave.get(userId) || 0));
  if (waitMs > 0) return { success: true, saved: false, nextUpdateMs: waitMs };
  lastLocationSave.set(userId, Date.now());
  await db.run(
    `UPDATE drivers SET location_lat = ?, location_lng = ?, location_accuracy = ?, location_heading = ?, location_at = CURRENT_TIMESTAMP
     WHERE user_id = ?`,
    [lat, lng, optionalNumber(body.accuracy), optionalNumber(body.heading), userId],
  );
  return { success: true, saved: true, nextUpdateMs: LOCATION_SEND_MS };
}

module.exports = {
  ACTIVE_RIDE, DRIVER_STEPS, HttpError, MOVING_SEGMENT, addressAt, allowRouteCall, assignDriver, assignRandomDriver, cancelRide,
  coverageGeoJson, createBarangay, createFareRule, createTricycleService, deleteBarangay, deleteFareRule, deleteTricycleService,
  ensure, findAvailableDriver, findBarangay, freeDriver, getBarangay, listBarangays, listFareRules, listServices,
  loadConfiguration, offerWaitingSegment, pendingBookingsFor, planTrip, refreshPlaceLocations, requireRecord,
  routesForSegments, servedServices, text, updateBarangay, updateFareRule, updateRideStatus, updateTricycleService,
  validateServiceArea, addDisplayText, historyStatuses, preparePicture, readMessageImage, readProfilePicture, roleHome,
  saveDriverLocation,
};
