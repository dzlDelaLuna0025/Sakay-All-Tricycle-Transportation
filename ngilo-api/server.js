require('dotenv').config({ quiet: true });
const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');
const cors = require('cors');
const path = require('path');
const { randomUUID, randomBytes } = require('crypto');

const app = express();
const PORT = Number(process.env.PORT) || 3001;
const SESSION_DAYS = 7;

app.use(cors());
app.use(express.json({ limit: '2mb' }));

// =====================================================================
// Database helpers
// =====================================================================

const db = new sqlite3.Database(path.join(__dirname, 'ngilo.db'));

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (error) {
      if (error) reject(error);
      else resolve({ id: this.lastID, changes: this.changes });
    });
  });
}

function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (error, row) => (error ? reject(error) : resolve(row)));
  });
}

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (error, rows) => (error ? reject(error) : resolve(rows)));
  });
}

// sqlite3 uses one connection, so transactions from different requests must wait their turn.
let transactionQueue = Promise.resolve();
function transaction(work) {
  const next = transactionQueue.then(async () => {
    await run('BEGIN IMMEDIATE');
    try {
      const result = await work();
      await run('COMMIT');
      return result;
    } catch (error) {
      await run('ROLLBACK').catch(() => {});
      throw error;
    }
  });
  transactionQueue = next.catch(() => {});
  return next;
}

const placeholders = (list) => list.map(() => '?').join(', ');

// =====================================================================
// Errors and input helpers
// =====================================================================

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const text = (value, max = 120) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

function readAge(value) {
  const age = Number(value);
  if (!Number.isInteger(age) || age < 1 || age > 120) throw new HttpError(400, 'Enter a valid age.');
  return age;
}

function readZipCode(value) {
  const zip = text(value, 10);
  if (zip && !/^\d{4}$/.test(zip)) throw new HttpError(400, 'ZIP code must be 4 digits.');
  return zip;
}

function readPicture(value) {
  if (!/^data:image\/(jpeg|png);base64,/.test(value || ''))
    throw new HttpError(400, 'Add a JPG or PNG profile picture.');
  if (value.length > 1_500_000) throw new HttpError(400, 'Profile picture must be under 1 MB.');
  return value;
}

// School-project rule: any non-empty password works. bcrypt only reads the first 72 characters.
function readNewPassword(password, confirmation) {
  if (typeof password !== 'string' || !password) throw new HttpError(400, 'Enter a password.');
  if (password.length > 72) throw new HttpError(400, 'Password can be at most 72 characters.');
  if (password !== confirmation) throw new HttpError(400, 'Password and Confirm Password must match.');
  return password;
}

// =====================================================================
// Tricycle services, places and fares
// =====================================================================

const FARE_RULES = {
  kaliboLeg: 15, // any ride inside Kalibo, or the Kalibo leg to/from Oyo Torong
  interTownLeg: 20, // Oyo Torong <-> Pob. Numancia side
  residentialLeg: 20, // Pob. Numancia <-> a residential area
  additionalCharges: 0,
};

const SERVICES = [
  { code: 'POB_KLB', name: 'Pob. Kalibo', town: 'Kalibo', color: 'Violet', residential: false },
  { code: 'ANDAGAO', name: 'Andagao', town: 'Kalibo', color: 'Violet', residential: false },
  { code: 'ESTANCIA', name: 'Estancia', town: 'Kalibo', color: 'Green', residential: false },
  { code: 'MABILO', name: 'Mabilo', town: 'Kalibo', color: 'Orange', residential: false },
  { code: 'POOK', name: 'Pook', town: 'Kalibo', color: 'Orange', residential: false },
  { code: 'NEW_BUS', name: 'New Buswang', town: 'Kalibo', color: 'Blue', residential: false },
  { code: 'MOBO', name: 'Mobo', town: 'Kalibo', color: 'Green', residential: false },
  { code: 'TIGAYON', name: 'Tigayon', town: 'Kalibo', color: 'Green', residential: false },
  { code: 'POB_NUM', name: 'Pob. Numancia', town: 'Numancia', color: 'Green', residential: false },
  { code: 'BULCAMP', name: 'Bulcampus', town: 'Numancia', color: 'Green', residential: false },
  { code: 'CALABOG', name: 'Calabog', town: 'Numancia', color: 'Green', residential: false },
  { code: 'BADIO', name: 'Badio, Albasan', town: 'Numancia', color: 'Green', residential: true },
  { code: 'DONGON', name: 'Dongon', town: 'Numancia', color: 'Green', residential: true },
  { code: 'NAVITAS', name: 'Navitas', town: 'Numancia', color: 'Green', residential: true },
];

// Barangays each service may pick up from and drop off in. Names match barangays.json.
// Pob. Numancia may serve every barangay of Numancia.
const SERVICE_AREAS = {
  POB_KLB: ['Poblacion', 'Andagao', 'Estancia', 'New Buswang'],
  ANDAGAO: ['Andagao'],
  ESTANCIA: ['Estancia'],
  MABILO: ['Mabilo'],
  POOK: ['Pook'],
  NEW_BUS: ['New Buswang'],
  MOBO: ['Mobo'],
  TIGAYON: ['Tigayon'],
  POB_NUM: 'all',
  BULCAMP: ['Bulwang', 'Camanci Norte', 'Camanci Sur', 'Pusiw'],
  CALABOG: ['Aliputos', 'Laguinbanwa East', 'Laguinbanwa West', 'Bubog'],
  BADIO: ['Badio', 'Albasan'],
  DONGON: ['Dongon East', 'Dongon West'],
  NAVITAS: ['Navitas'],
};

const TRANSFER_POINT = 'Oyo Torong';

// Service markers on the map (one per service) and the transfer point.
const PLACES = SERVICES.map((s) => ({ name: s.name, serviceCode: s.code }));

const findService = (code) => SERVICES.find((s) => s.code === code);
const isPoblacionService = (code) => code === 'POB_KLB' || code === 'POB_NUM';

// Services allowed in a barangay: its own service first, then the Poblacion service.
function servicesFor(barangay) {
  return SERVICES.filter((s) => {
    const area = SERVICE_AREAS[s.code];
    return s.town === barangay.town && (area === 'all' || area.includes(barangay.name));
  })
    .sort((a, b) => isPoblacionService(a.code) - isPoblacionService(b.code))
    .map((s) => s.code);
}

// The Poblacion service of the same town, if it may also cover all of this service's barangays.
function backupService(code) {
  const service = findService(code);
  const pob = service.town === 'Kalibo' ? 'POB_KLB' : 'POB_NUM';
  if (code === pob) return null;
  const area = SERVICE_AREAS[pob];
  return area === 'all' || SERVICE_AREAS[code].every((name) => area.includes(name)) ? pob : null;
}

// =====================================================================
// Barangay boundaries (official PSA/NAMRIA polygons in barangays.json)
// =====================================================================

const BARANGAYS = require('./barangays.json').barangays;

// Ray casting: is the point inside this ring of [lng, lat] pairs?
function insideRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// A polygon is an outer ring plus optional holes.
const insidePolygon = (lng, lat, [outer, ...holes]) =>
  insideRing(lng, lat, outer) && !holes.some((hole) => insideRing(lng, lat, hole));

function findBarangay(lat, lng) {
  return BARANGAYS.find((b) => {
    const polygons = b.type === 'Polygon' ? [b.coordinates] : b.coordinates;
    return polygons.some((polygon) => insidePolygon(lng, lat, polygon));
  });
}

// Checks a map point and returns its barangay and the services allowed there.
function describePoint(point) {
  const lat = Number(point?.lat);
  const lng = Number(point?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new HttpError(400, 'Choose a point on the map.');
  const barangay = findBarangay(lat, lng);
  if (!barangay) {
    throw new HttpError(
      422,
      'That spot is outside the Sakay All service area. Choose a place inside Kalibo or Numancia, Aklan.',
    );
  }
  return {
    lat,
    lng,
    barangay: barangay.name,
    town: barangay.town,
    label: `${barangay.name}, ${barangay.town}`,
    services: servicesFor(barangay),
  };
}

// The boundaries as GeoJSON for the map, with each barangay's main service colour.
const coverageGeoJson = {
  type: 'FeatureCollection',
  features: BARANGAYS.map((b) => {
    const services = servicesFor(b).map(findService);
    return {
      type: 'Feature',
      geometry: { type: b.type, coordinates: b.coordinates },
      properties: {
        name: b.name,
        town: b.town,
        color: services[0]?.color || null,
        services: services.map((s) => s.name),
      },
    };
  }),
};

function leg(serviceCode, from, to, farePerHead, label) {
  const service = findService(serviceCode);
  return { serviceCode, serviceName: label || service.name, color: service.color, from, to, farePerHead };
}

// Splits a trip into tricycle rides (segments) and adds up the fare per passenger.
// `from` and `to` come from describePoint().
function computeFare(from, to, passengers = 1) {
  if (!Number.isInteger(passengers) || passengers < 1 || passengers > 6) {
    throw new HttpError(400, 'Passengers must be between 1 and 6.');
  }
  const start = findService(from.services[0]);
  const end = findService(to.services[0]);
  if (!start) throw new HttpError(422, `No Sakay All tricycle service picks up in ${from.label} yet.`);
  if (!end) throw new HttpError(422, `No Sakay All tricycle service goes to ${to.label} yet.`);

  const segments = [];

  if (start.town === 'Kalibo' && end.town === 'Kalibo') {
    segments.push(leg(end.code, from.label, to.label, FARE_RULES.kaliboLeg));
  } else if (start.town === 'Kalibo') {
    segments.push(leg(start.code, from.label, TRANSFER_POINT, FARE_RULES.kaliboLeg));
    if (end.residential) {
      segments.push(leg('POB_NUM', TRANSFER_POINT, 'Pob. Numancia', FARE_RULES.interTownLeg));
      segments.push(leg(end.code, 'Pob. Numancia', to.label, FARE_RULES.residentialLeg));
    } else {
      segments.push(leg(end.code, TRANSFER_POINT, to.label, FARE_RULES.interTownLeg));
    }
  } else if (end.town === 'Kalibo') {
    if (start.residential) {
      segments.push(leg(start.code, from.label, 'Pob. Numancia', FARE_RULES.residentialLeg));
      segments.push(leg('POB_NUM', 'Pob. Numancia', TRANSFER_POINT, FARE_RULES.interTownLeg));
    } else {
      segments.push(leg(start.code, from.label, TRANSFER_POINT, FARE_RULES.interTownLeg));
    }
    segments.push(leg(end.code, TRANSFER_POINT, to.label, FARE_RULES.kaliboLeg));
  } else {
    // Inside Numancia only Pob. Numancia <-> a residential area has a fare rule.
    const residential = start.code === 'POB_NUM' && end.residential ? end : start;
    const valid = (start.code === 'POB_NUM' && end.residential) || (start.residential && end.code === 'POB_NUM');
    if (!valid) throw new HttpError(422, 'This Numancia route has no fare rule yet.');
    segments.push(leg(residential.code, from.label, to.label, FARE_RULES.residentialLeg));
  }

  const farePerHead = segments.reduce((sum, s) => sum + s.farePerHead, 0);
  const baseFare = farePerHead * passengers;
  const additionalCharges = FARE_RULES.additionalCharges;
  return {
    from: from.label,
    to: to.label,
    segments,
    transfers: segments.length - 1,
    farePerHead,
    passengers,
    baseFare,
    additionalCharges,
    totalFare: baseFare + additionalCharges,
  };
}

function readPassengers(value) {
  return value === undefined || value === '' ? 1 : Number(value);
}

// =====================================================================
// Database structure
// =====================================================================

async function columnNames(table) {
  return (await all(`PRAGMA table_info(${table})`)).map((column) => column.name);
}

async function addMissingColumns(table, columns) {
  const existing = await columnNames(table);
  for (const [name, definition] of columns) {
    if (!existing.includes(name)) await run(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
}

async function createTables() {
  await run('PRAGMA foreign_keys = ON');

  await run(`CREATE TABLE IF NOT EXISTS users (
    user_id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'passenger' CHECK (role IN ('passenger', 'driver', 'admin')),
    surname TEXT NOT NULL DEFAULT '',
    first_name TEXT NOT NULL DEFAULT '',
    middle_name TEXT NOT NULL DEFAULT '',
    street TEXT NOT NULL DEFAULT '',
    barangay TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    province TEXT NOT NULL DEFAULT '',
    zip_code TEXT NOT NULL DEFAULT '',
    age INTEGER,
    sex TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  await run(`CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    expires_at DATETIME NOT NULL
  )`);

  await run(`CREATE TABLE IF NOT EXISTS services (
    service_id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    town TEXT NOT NULL CHECK (town IN ('Kalibo', 'Numancia')),
    color TEXT NOT NULL,
    is_residential INTEGER NOT NULL DEFAULT 0
  )`);

  // Every place on the map, with the coordinates found in OpenStreetMap (or set by the admin).
  await run(`CREATE TABLE IF NOT EXISTS places (
    name TEXT PRIMARY KEY,
    service_id TEXT REFERENCES services(service_id),
    kind TEXT NOT NULL DEFAULT 'service' CHECK (kind IN ('service', 'transfer')),
    lat REAL,
    lng REAL,
    address TEXT,
    osm_ref TEXT,
    precise INTEGER NOT NULL DEFAULT 0,
    source TEXT CHECK (source IN ('geocoded', 'manual')),
    located_at DATETIME
  )`);

  await run(`CREATE TABLE IF NOT EXISTS drivers (
    user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    plate_number TEXT UNIQUE NOT NULL,
    service_id TEXT NOT NULL REFERENCES services(service_id),
    profile_picture TEXT,
    status TEXT NOT NULL DEFAULT 'Offline' CHECK (status IN ('Offline', 'Online', 'Available', 'Driving')),
    location_lat REAL,
    location_lng REAL,
    location_accuracy REAL,
    location_heading REAL,
    location_at DATETIME
  )`);

  // Demo tricycles from the first version. Only read for rides booked before driver accounts existed.
  await run(`CREATE TABLE IF NOT EXISTS tricycles (
    tricycle_id TEXT PRIMARY KEY,
    driver_name TEXT NOT NULL,
    plate_number TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL DEFAULT 'Available'
  )`);

  await run(`CREATE TABLE IF NOT EXISTS rides (
    ride_id TEXT PRIMARY KEY,
    passenger_id TEXT NOT NULL REFERENCES users(user_id),
    pickup TEXT NOT NULL,
    destination TEXT NOT NULL,
    distance_km REAL NOT NULL DEFAULT 0,
    passengers INTEGER NOT NULL DEFAULT 1,
    fare_per_head REAL NOT NULL DEFAULT 0,
    fare REAL NOT NULL,
    additional_charges REAL NOT NULL DEFAULT 0,
    payment_status TEXT NOT NULL DEFAULT 'Unpaid',
    status TEXT NOT NULL DEFAULT 'Pending',
    tricycle_id TEXT REFERENCES tricycles(tricycle_id),
    pickup_lat REAL,
    pickup_lng REAL,
    destination_lat REAL,
    destination_lng REAL,
    pickup_address TEXT,
    destination_address TEXT,
    duration_min REAL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // One row per tricycle ride of a trip. A trip with transfers has several segments.
  await run(`CREATE TABLE IF NOT EXISTS ride_segments (
    segment_id TEXT PRIMARY KEY,
    ride_id TEXT NOT NULL REFERENCES rides(ride_id),
    seq INTEGER NOT NULL,
    service_id TEXT NOT NULL REFERENCES services(service_id),
    service_label TEXT NOT NULL,
    from_place TEXT NOT NULL,
    to_place TEXT NOT NULL,
    fare_per_head REAL NOT NULL,
    driver_id TEXT REFERENCES drivers(user_id),
    status TEXT NOT NULL DEFAULT 'Waiting',
    completed_at DATETIME,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (ride_id, seq)
  )`);

  await run(`CREATE TABLE IF NOT EXISTS segment_declines (
    segment_id TEXT NOT NULL REFERENCES ride_segments(segment_id),
    driver_id TEXT NOT NULL REFERENCES drivers(user_id),
    PRIMARY KEY (segment_id, driver_id)
  )`);

  await run(`CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(user_id),
    ride_id TEXT REFERENCES rides(ride_id),
    message TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  const oldMessageColumns = await columnNames('messages');
  const oldInbox = oldMessageColumns.length > 0 && !oldMessageColumns.includes('receiver_id');
  if (oldInbox) await run('ALTER TABLE messages RENAME TO messages_old');

  await run(`CREATE TABLE IF NOT EXISTS messages (
    message_id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id TEXT NOT NULL REFERENCES users(user_id),
    receiver_id TEXT NOT NULL REFERENCES users(user_id),
    ride_id TEXT REFERENCES rides(ride_id),
    body TEXT NOT NULL DEFAULT '',
    image TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Addresses of map points from Nominatim (display only).
  await run(`CREATE TABLE IF NOT EXISTS address_cache (
    cache_key TEXT PRIMARY KEY,
    address TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  await run(`CREATE TABLE IF NOT EXISTS route_cache (
    cache_key TEXT PRIMARY KEY,
    polyline TEXT NOT NULL,
    distance_m INTEGER NOT NULL,
    duration_s REAL NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  await run('CREATE INDEX IF NOT EXISTS idx_rides_passenger ON rides (passenger_id)');
  await run('CREATE INDEX IF NOT EXISTS idx_segments_ride ON ride_segments (ride_id)');
  await run('CREATE INDEX IF NOT EXISTS idx_segments_driver ON ride_segments (driver_id, status)');
  await run('CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id)');
  await run('CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages (sender_id, receiver_id)');
  await run('CREATE INDEX IF NOT EXISTS idx_messages_receiver ON messages (receiver_id, is_read)');

  if (oldInbox) {
    await run(
      `INSERT INTO messages (sender_id, receiver_id, body, is_read, created_at)
       SELECT m.sender_id, m.user_id, m.message, m.is_read, m.timestamp FROM messages_old m
       WHERE m.sender_id IN (SELECT user_id FROM users) AND m.user_id IN (SELECT user_id FROM users)
       ORDER BY m.id`,
    );
    await run(
      `INSERT INTO notifications (user_id, message, is_read, created_at)
       SELECT m.user_id, m.message, m.is_read, m.timestamp FROM messages_old m
       WHERE m.sender_id IS NULL AND m.user_id IN (SELECT user_id FROM users)
       ORDER BY m.id`,
    );
    await run('DROP TABLE messages_old');
    console.log('Moved the old inbox messages into the new messages table.');
  }
}

// Brings databases from older versions up to date without deleting accounts or rides.
async function upgradeOldDatabase() {
  await addMissingColumns('users', [
    ['surname', "TEXT NOT NULL DEFAULT ''"],
    ['first_name', "TEXT NOT NULL DEFAULT ''"],
    ['middle_name', "TEXT NOT NULL DEFAULT ''"],
    ['street', "TEXT NOT NULL DEFAULT ''"],
    ['barangay', "TEXT NOT NULL DEFAULT ''"],
    ['city', "TEXT NOT NULL DEFAULT ''"],
    ['province', "TEXT NOT NULL DEFAULT ''"],
    ['zip_code', "TEXT NOT NULL DEFAULT ''"],
    ['age', 'INTEGER'],
    ['sex', "TEXT NOT NULL DEFAULT ''"],
    ['is_active', 'INTEGER NOT NULL DEFAULT 1'],
    ['created_at', 'DATETIME'],
  ]);
  await addMissingColumns('rides', [
    ['passengers', 'INTEGER NOT NULL DEFAULT 1'],
    ['fare_per_head', 'REAL NOT NULL DEFAULT 0'],
    ['pickup_lat', 'REAL'],
    ['pickup_lng', 'REAL'],
    ['destination_lat', 'REAL'],
    ['destination_lng', 'REAL'],
    ['pickup_address', 'TEXT'],
    ['destination_address', 'TEXT'],
    ['duration_min', 'REAL'],
    ['additional_charges', 'REAL NOT NULL DEFAULT 0'],
  ]);
  await addMissingColumns('drivers', [
    ['location_lat', 'REAL'],
    ['location_lng', 'REAL'],
    ['location_accuracy', 'REAL'],
    ['location_heading', 'REAL'],
    ['location_at', 'DATETIME'],
  ]);
  await run('UPDATE rides SET fare_per_head = fare / passengers WHERE fare_per_head = 0');

  // The old full_name column repeated first/middle/surname. Keep the name, then drop the column.
  if ((await columnNames('users')).includes('full_name')) {
    await run("UPDATE users SET first_name = full_name WHERE first_name = '' AND surname = '' AND full_name <> ''");
    await run('ALTER TABLE users DROP COLUMN full_name');
  }

  // Coordinates used to live in place_locations; they now sit in the places table.
  const oldTable = await get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'place_locations'");
  if (oldTable) {
    await run(`UPDATE places SET (lat, lng, address, precise, source, located_at) =
      (SELECT lat, lng, formatted_address, precise, source, updated_at
       FROM place_locations WHERE place_locations.name = places.name)
      WHERE name IN (SELECT name FROM place_locations)`);
    await run('DROP TABLE place_locations');
  }

  // Moving from Google Maps to OpenStreetMap: Google's geocoded positions and cached routes may not be
  // kept or shown on another map, so they are cleared and looked up again in OpenStreetMap.
  // Positions the admin set by hand are kept.
  if ((await columnNames('places')).includes('google_place_id')) {
    await run(
      "UPDATE places SET lat = NULL, lng = NULL, address = NULL, precise = 0, source = NULL WHERE source IS NOT 'manual'",
    );
    await run('ALTER TABLE places DROP COLUMN google_place_id');
    await run('DELETE FROM route_cache');
  }
  await addMissingColumns('places', [['osm_ref', 'TEXT']]);
}

async function saveServicesAndPlaces() {
  for (const s of SERVICES) {
    await run(
      `INSERT INTO services (service_id, name, town, color, is_residential) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (service_id) DO UPDATE SET name = excluded.name, town = excluded.town,
         color = excluded.color, is_residential = excluded.is_residential`,
      [s.code, s.name, s.town, s.color, s.residential ? 1 : 0],
    );
  }
  const rows = [...PLACES.map((p) => [p.name, p.serviceCode, 'service']), [TRANSFER_POINT, null, 'transfer']];
  for (const [name, serviceId, kind] of rows) {
    await run(
      `INSERT INTO places (name, service_id, kind) VALUES (?, ?, ?)
       ON CONFLICT (name) DO UPDATE SET service_id = excluded.service_id, kind = excluded.kind`,
      [name, serviceId, kind],
    );
  }
  // 'Andagao, Kalibo' was a place of Pob. Kalibo before Andagao had its own service.
  const names = rows.map(([name]) => name);
  await run(`DELETE FROM places WHERE name NOT IN (${placeholders(names)})`, names);
}

// Creates the admin account, or replaces the old admin/admin password.
async function setUpAdmin() {
  const admin = await get("SELECT user_id, password FROM users WHERE role = 'admin' LIMIT 1");
  const usesOldPassword = admin && (await bcrypt.compare('admin', admin.password));
  if (admin && !usesOldPassword) return;

  const password = process.env.ADMIN_PASSWORD || randomBytes(9).toString('base64url');
  const hashed = await bcrypt.hash(password, 10);
  if (admin) {
    await run('UPDATE users SET password = ? WHERE user_id = ?', [hashed, admin.user_id]);
    await run('DELETE FROM sessions WHERE user_id = ?', [admin.user_id]);
  } else {
    await run(
      "INSERT INTO users (user_id, username, password, role, first_name) VALUES (?, 'admin', ?, 'admin', 'Administrator')",
      [randomUUID(), hashed],
    );
  }
  if (!process.env.ADMIN_PASSWORD) {
    console.log(`\nAdmin account: username "admin", password "${password}". Write it down,`);
    console.log('or set ADMIN_PASSWORD in ngilo-api/.env before starting the server.\n');
  }
}

// Driver usernames are made from the registered name: first given name + surname, lowercase, letters and
// digits only. "Juan" + "Dela Cruz" -> juandelacruz, "Mark Anthony" + "Reyes" -> markreyes.
// A taken name gets the next free number: juandelacruz, juandelacruz2, juandelacruz3 ...
function usernameBase(firstName, surname) {
  const clean = (value) =>
    String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '') // Ñ -> N, é -> e
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  const firstGivenName = String(firstName || '').trim().split(/\s+/)[0];
  return (clean(firstGivenName) + clean(surname)).slice(0, 36) || 'driver';
}

// True when the username is the base itself or the base with a number of 2 or more.
function isNameUsername(username, base) {
  const name = String(username).toLowerCase();
  if (name === base) return true;
  const suffix = name.startsWith(base) ? name.slice(base.length) : '';
  return /^[1-9]\d*$/.test(suffix) && Number(suffix) >= 2;
}

// First free username for this base, checked against every account in the database (passengers and the
// admin included). Call it inside transaction() so two sign-ups can't pick the same name at once.
async function uniqueUsername(base, exceptUserId = '') {
  const rows = await all(
    'SELECT LOWER(username) AS name FROM users WHERE (LOWER(username) = ? OR LOWER(username) GLOB ?) AND user_id <> ?',
    [base, `${base}[0-9]*`, exceptUserId],
  );
  const taken = new Set(rows.map((row) => row.name));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}${n}`)) n += 1;
  return `${base}${n}`;
}

// Drivers registered before usernames were generated (and the old sample accounts like estancia1) get
// their name-based username once. Drivers who already have one keep it, so it never changes on restart.
async function giveDriversNameUsernames() {
  const drivers = await all(
    "SELECT user_id, username, first_name, surname FROM users WHERE role = 'driver' ORDER BY created_at, user_id",
  );
  for (const driver of drivers) {
    const base = usernameBase(driver.first_name, driver.surname);
    if (isNameUsername(driver.username, base)) continue;
    await transaction(async () => {
      const username = await uniqueUsername(base, driver.user_id);
      await run('UPDATE users SET username = ? WHERE user_id = ?', [username, driver.user_id]);
      await notify(driver.user_id, `Your Sakay All username is now "${username}". Use it the next time you sign in.`);
      console.log(`Driver username changed: ${driver.username} -> ${username}`);
    });
  }
}

// Sample driver accounts for testing: five per tricycle service (70 in total), all with the password 1234.
// They start Offline; sign in as one and choose Available to make them bookable.
// Accounts that already exist (same driver ID or plate) are skipped, so restarting never creates duplicates.
// Their usernames are made from their names like any driver's, e.g. juandelacruz.
// For local development only: set SAMPLE_DRIVERS=false in ngilo-api/.env to stop creating them.
const SAMPLE_PASSWORD = '1234';
const SAMPLE_FIRST_NAMES = [
  ['Juan', 'Male'], ['Maria', 'Female'], ['Jose', 'Male'], ['Ana', 'Female'], ['Pedro', 'Male'],
  ['Rosa', 'Female'], ['Ramon', 'Male'], ['Liza', 'Female'], ['Carlo', 'Male'], ['Grace', 'Female'],
  ['Mark', 'Male'], ['Joy', 'Female'], ['Rey', 'Male'], ['Nina', 'Female'], ['Allan', 'Male'],
  ['Cora', 'Female'], ['Dennis', 'Male'], ['Elsa', 'Female'], ['Fernando', 'Male'], ['Gina', 'Female'],
  ['Henry', 'Male'], ['Irene', 'Female'], ['Jerome', 'Male'], ['Karen', 'Female'], ['Leo', 'Male'],
  ['Mila', 'Female'], ['Noel', 'Male'], ['Olive', 'Female'], ['Paolo', 'Male'], ['Rina', 'Female'],
  ['Samuel', 'Male'], ['Tess', 'Female'], ['Victor', 'Male'], ['Wena', 'Female'], ['Arnel', 'Male'],
];
const SAMPLE_SURNAMES = [
  'Dela Cruz', 'Reyes', 'Santos', 'Garcia', 'Mendoza', 'Villanueva', 'Ramos', 'Castillo', 'Bautista',
  'Tolentino', 'Navarro', 'Ilustre', 'Regalado', 'Sucgang', 'Martelino', 'Legaspi', 'Tumbokon', 'Inocencio',
  'Quimpo', 'Rebaldo', 'Masigon', 'Fernandez', 'Aguirre',
];
const ZIP_CODES = { Kalibo: '5600', Numancia: '5604' };

async function addSampleDrivers() {
  if (String(process.env.SAMPLE_DRIVERS).toLowerCase() === 'false') return;
  let hashed = null;
  let added = 0;
  for (const [serviceIndex, service] of SERVICES.entries()) {
    const area = SERVICE_AREAS[service.code];
    const barangay = area === 'all' ? 'Poblacion' : area[0];
    const townIndex = SERVICES.filter((x) => x.town === service.town).indexOf(service);
    for (let n = 1; n <= 5; n += 1) {
      const userId = `DRV-${service.code}-${n}`;
      if (await get('SELECT 1 FROM users WHERE user_id = ?', [userId])) continue;
      const plate = `${service.town[0]}-9${townIndex}${n}`; // K-901 to K-975, N-901 to N-955
      if (await get('SELECT 1 FROM drivers WHERE plate_number = ?', [plate])) continue;

      const i = serviceIndex * 5 + n - 1;
      const [firstName, sex] = SAMPLE_FIRST_NAMES[i % SAMPLE_FIRST_NAMES.length];
      const surname = SAMPLE_SURNAMES[i % SAMPLE_SURNAMES.length];
      hashed = hashed || (await bcrypt.hash(SAMPLE_PASSWORD, 10));
      await transaction(async () => {
        const username = await uniqueUsername(usernameBase(firstName, surname));
        await run(
          `INSERT INTO users (user_id, username, password, role, surname, first_name, street, barangay, city,
             province, zip_code, age, sex)
           VALUES (?, ?, ?, 'driver', ?, ?, 'Sample address', ?, ?, 'Aklan', ?, ?, ?)`,
          [userId, username, hashed, surname, firstName, barangay,
            service.town, ZIP_CODES[service.town], 22 + (i % 30), sex],
        );
        await run('INSERT INTO drivers (user_id, plate_number, service_id) VALUES (?, ?, ?)', [
          userId,
          plate,
          service.code,
        ]);
      });
      added += 1;
    }
  }
  if (added) {
    console.log(`Added ${added} sample driver accounts (username = first name + surname, e.g. "juandelacruz"; password "${SAMPLE_PASSWORD}").`);
    console.log('They are for local testing only. Set SAMPLE_DRIVERS=false in ngilo-api/.env to turn them off.');
  }
}

async function setUpDatabase() {
  await createTables();
  await saveServicesAndPlaces();
  await upgradeOldDatabase();
  await setUpAdmin();
  await giveDriversNameUsernames();
  // Usernames are unique whatever their capitals (Juan and juan are the same account name).
  await run('CREATE UNIQUE INDEX IF NOT EXISTS users_username_nocase ON users (username COLLATE NOCASE)').catch(() =>
    console.warn('Two accounts have usernames that differ only in capitals; rename one to enforce unique usernames.'),
  );
  await addSampleDrivers();
  const openRides = await all("SELECT ride_id FROM rides WHERE status IN ('Pending', 'Accepted', 'Assigned', 'In Progress')");
  for (const ride of openRides) await updateRideStatus(ride.ride_id);
  await run("DELETE FROM sessions WHERE expires_at <= datetime('now')");
  await run(`DELETE FROM route_cache WHERE created_at < datetime('now', '-30 days')`);
}

// =====================================================================
// Users and privacy
// =====================================================================

const initial = (word) => (word ? `${word.trim()[0].toUpperCase()}.` : '');
const fullName = (user) => [user.first_name, user.surname].filter(Boolean).join(' ') || user.username;

// 'Juan Dela Cruz' -> 'J*** D*** C***'. The same number of stars hides the name's length.
function maskName(name) {
  return String(name || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `${word[0].toUpperCase()}***`)
    .join(' ');
}

// Fields that are safe to send back after login. Never the password, address, age or sex.
function publicUser(user, driver = null) {
  const result = {
    userId: user.user_id,
    username: user.username,
    fullName: [user.first_name, initial(user.middle_name), user.surname].filter(Boolean).join(' ') || user.username,
    firstName: user.first_name || user.username,
    surname: user.surname,
    middleInitial: initial(user.middle_name),
    role: user.role,
  };
  if (driver) {
    Object.assign(result, {
      plateNumber: driver.plate_number,
      serviceId: driver.service_id,
      serviceName: driver.service_name,
      serviceColor: driver.service_color,
      driverStatus: driver.status,
      profilePicture: driver.profile_picture || null,
    });
  }
  return result;
}

// The full record, only for the account owner.
function privateProfile(user, driver = null) {
  return {
    ...publicUser(user, driver),
    middleName: user.middle_name,
    street: user.street,
    barangay: user.barangay,
    city: user.city,
    province: user.province,
    zipCode: user.zip_code,
    age: user.age,
    sex: user.sex,
  };
}

async function findDriver(userId) {
  return get(
    `SELECT d.*, s.name AS service_name, s.color AS service_color, s.town AS service_town
     FROM drivers d JOIN services s ON s.service_id = d.service_id
     WHERE d.user_id = ?`,
    [userId],
  );
}

async function userResponse(user, shape = publicUser) {
  const driver = user.role === 'driver' ? await findDriver(user.user_id) : null;
  return shape(user, driver);
}

async function notify(userId, message, rideId = null) {
  await run('INSERT INTO notifications (user_id, message, ride_id) VALUES (?, ?, ?)', [userId, message, rideId]);
}

// =====================================================================
// Authentication
// =====================================================================

async function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw new HttpError(401, 'Please sign in to continue.');

  const session = await get("SELECT user_id FROM sessions WHERE token = ? AND expires_at > datetime('now')", [token]);
  if (!session) throw new HttpError(401, 'Your session has ended. Please sign in again.');

  const user = await get('SELECT * FROM users WHERE user_id = ?', [session.user_id]);
  if (!user || !user.is_active) {
    await run('DELETE FROM sessions WHERE token = ?', [token]);
    throw new HttpError(401, 'Your account is no longer available. Please contact the administrator.');
  }
  req.token = token;
  req.user = user;
  next();
}

function requireRole(role, label) {
  return (req, res, next) => {
    if (req.user.role !== role) throw new HttpError(403, `${label} access is required.`);
    next();
  };
}

const requireAdmin = requireRole('admin', 'Administrator');
const requirePassenger = requireRole('passenger', 'Passenger');
const requireDriver = requireRole('driver', 'Driver');

// =====================================================================
// Rides, segments and driver assignment
// =====================================================================

const ACTIVE_RIDE = ['Pending', 'Accepted', 'Assigned', 'In Progress'];
const RIDE_STATUSES = [...ACTIVE_RIDE, 'Completed', 'Cancelled'];
const DRIVER_STEPS = ['Accepted', 'Arriving', 'Picked Up', 'In Transit', 'Completed'];
const MOVING_SEGMENT = ['Accepted', 'Arriving', 'Picked Up', 'In Transit'];
const ON_THE_WAY = ['Arriving', 'Picked Up', 'In Transit'];
const OPEN_SEGMENT = ['Waiting', 'Assigned', ...MOVING_SEGMENT];

const rideQuery = `
  SELECT r.*, u.first_name AS passenger_first_name, u.surname AS passenger_surname,
         u.username AS passenger_username, t.driver_name AS legacy_driver_name, t.plate_number AS legacy_plate_number
  FROM rides r
  JOIN users u ON u.user_id = r.passenger_id
  LEFT JOIN tricycles t ON t.tricycle_id = r.tricycle_id`;

const segmentQuery = `
  SELECT g.*, s.color AS service_color, d.plate_number, d.profile_picture AS driver_picture,
         du.first_name AS driver_first_name, du.surname AS driver_surname, du.username AS driver_username
  FROM ride_segments g
  JOIN services s ON s.service_id = g.service_id
  LEFT JOIN drivers d ON d.user_id = g.driver_id
  LEFT JOIN users du ON du.user_id = g.driver_id`;

function segmentResponse(g) {
  return {
    segmentId: g.segment_id,
    seq: g.seq,
    serviceId: g.service_id,
    serviceName: g.service_label,
    serviceColor: g.service_color,
    from: g.from_place,
    to: g.to_place,
    farePerHead: g.fare_per_head,
    status: g.status,
    driverId: g.driver_id,
    driverName: g.driver_id
      ? fullName({ first_name: g.driver_first_name, surname: g.driver_surname, username: g.driver_username })
      : null,
    driverPicture: g.driver_picture || null,
    plateNumber: g.plate_number || null,
    completedAt: g.completed_at,
  };
}

// Adds each ride's segments, and the current segment's driver and plate for the ride cards.
async function addSegments(rides) {
  if (!rides.length) return rides;
  const ids = rides.map((r) => r.ride_id);
  const rows = await all(`${segmentQuery} WHERE g.ride_id IN (${placeholders(ids)}) ORDER BY g.seq`, ids);

  return rides.map((ride) => {
    const segments = rows.filter((g) => g.ride_id === ride.ride_id).map(segmentResponse);
    const current = segments.find((s) => OPEN_SEGMENT.includes(s.status)) || segments[segments.length - 1];
    const {
      passenger_first_name,
      passenger_surname,
      passenger_username,
      legacy_driver_name,
      legacy_plate_number,
      ...rest
    } = ride;
    return {
      ...rest,
      passenger_name: fullName({
        first_name: passenger_first_name,
        surname: passenger_surname,
        username: passenger_username,
      }),
      passenger_username,
      segments,
      transfers: Math.max(segments.length - 1, 0),
      fare_per_head: ride.fare_per_head || ride.fare,
      driver_name: current ? current.driverName : legacy_driver_name || null,
      plate_number: current ? current.plateNumber : legacy_plate_number || null,
    };
  });
}

async function findRide(rideId) {
  const ride = await get(`${rideQuery} WHERE r.ride_id = ?`, [rideId]);
  return ride ? (await addSegments([ride]))[0] : null;
}

// The ride's status follows its segments, so the passenger sees one status for the whole trip.
async function updateRideStatus(rideId) {
  const ride = await get('SELECT status FROM rides WHERE ride_id = ?', [rideId]);
  if (!ride || ride.status === 'Cancelled') return;
  const statuses = (await all('SELECT status FROM ride_segments WHERE ride_id = ?', [rideId])).map((s) => s.status);
  if (!statuses.length) return;

  let status = 'Pending';
  if (statuses.every((s) => s === 'Completed')) status = 'Completed';
  else if (statuses.some((s) => s === 'Completed' || ON_THE_WAY.includes(s))) status = 'In Progress';
  else if (statuses.includes('Accepted')) status = 'Accepted';
  else if (statuses.includes('Assigned')) status = 'Assigned';
  await run('UPDATE rides SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE ride_id = ?', [status, rideId]);
}

// The segment that should move next: the first one that is not finished.
async function currentSegment(rideId) {
  return get(
    "SELECT * FROM ride_segments WHERE ride_id = ? AND status NOT IN ('Completed', 'Cancelled') ORDER BY seq LIMIT 1",
    [rideId],
  );
}

async function passengerOf(rideId) {
  return (await get('SELECT passenger_id FROM rides WHERE ride_id = ?', [rideId])).passenger_id;
}

// Drivers who may take a ride of this service right now, in dispatch order: Available drivers of the
// service itself first (in random order), then the authorized Poblacion backup service.
// Offline, Online (not taking rides) and Driving drivers are never included.
async function eligibleDrivers(serviceCode, excludeIds = []) {
  const services = [serviceCode, backupService(serviceCode)].filter(Boolean);
  return all(
    `SELECT d.user_id, d.status, d.location_lat, d.location_lng, d.location_accuracy,
            strftime('%s', 'now') - strftime('%s', d.location_at) AS location_age,
            u.first_name, u.surname, u.username, s.name AS service_name, s.color AS service_color
     FROM drivers d JOIN users u ON u.user_id = d.user_id JOIN services s ON s.service_id = d.service_id
     WHERE d.service_id IN (${placeholders(services)}) AND d.status = 'Available' AND u.is_active = 1
       AND d.user_id NOT IN (${placeholders(excludeIds)})
     ORDER BY d.service_id = ? DESC, RANDOM()`,
    [...services, ...excludeIds, serviceCode],
  );
}

// How many drivers of this service (or its authorized Poblacion backup) are signed in right now:
// Online, Available or Driving. Only used to tell the passenger; it never decides whether they may book.
async function onlineDriverCount(serviceCode) {
  const services = [serviceCode, backupService(serviceCode)].filter(Boolean);
  const row = await get(
    `SELECT COUNT(*) AS count FROM drivers d JOIN users u ON u.user_id = d.user_id
     WHERE d.service_id IN (${placeholders(services)}) AND d.status IN ('Online', 'Available', 'Driving')
       AND u.is_active = 1`,
    services,
  );
  return row.count;
}

// What a passenger may see about an available driver: first name and surname initial, service, status,
// and the position their phone shared in the last 2 minutes (never a made-up one).
function availableDriverResponse(d) {
  const fresh = d.location_lat !== null && d.location_age !== null && d.location_age <= 120;
  return {
    driverId: d.user_id,
    name: `${d.first_name || d.username} ${initial(d.surname)}`.trim(),
    serviceName: d.service_name,
    serviceColor: d.service_color,
    status: d.status,
    location: fresh ? { lat: d.location_lat, lng: d.location_lng } : null,
    accuracy: fresh ? d.location_accuracy : null,
    locationSecondsAgo: fresh ? d.location_age : null,
  };
}

// A random eligible driver who has not declined this segment. `preferredId` is the driver the passenger
// was shown on the booking screen; they get the ride if they are still eligible.
async function findAvailableDriver(segment, excludeIds = [], preferredId = null) {
  const declined = await all('SELECT driver_id FROM segment_declines WHERE segment_id = ?', [segment.segment_id]);
  const drivers = await eligibleDrivers(segment.service_id, [...excludeIds, ...declined.map((d) => d.driver_id)]);
  const driver = drivers.find((d) => d.user_id === preferredId) || drivers[0];
  return driver ? driver.user_id : null;
}

async function assignDriver(segment, driverId) {
  await run(
    "UPDATE ride_segments SET driver_id = ?, status = 'Assigned', updated_at = CURRENT_TIMESTAMP WHERE segment_id = ?",
    [driverId, segment.segment_id],
  );
  await run("UPDATE drivers SET status = 'Driving' WHERE user_id = ?", [driverId]);
  await notify(driverId, `New ride request: ${segment.from_place} to ${segment.to_place}.`, segment.ride_id);
}

// Assigns a random driver, or leaves the segment Waiting until one becomes Available.
async function assignRandomDriver(segment, excludeIds = [], preferredId = null) {
  const driverId = await findAvailableDriver(segment, excludeIds, preferredId);
  if (driverId) {
    await assignDriver(segment, driverId);
  } else {
    await run(
      "UPDATE ride_segments SET driver_id = NULL, status = 'Waiting', updated_at = CURRENT_TIMESTAMP WHERE segment_id = ?",
      [segment.segment_id],
    );
  }
  return driverId;
}

async function freeDriver(driverId) {
  await run("UPDATE drivers SET status = 'Available' WHERE user_id = ? AND status = 'Driving'", [driverId]);
}

// When a driver becomes Available, give them the oldest waiting segment they may serve.
async function offerWaitingSegment(driverId) {
  const driver = await get("SELECT service_id FROM drivers WHERE user_id = ? AND status = 'Available'", [driverId]);
  if (!driver) return;
  const services = SERVICES.filter((s) => s.code === driver.service_id || backupService(s.code) === driver.service_id);
  const codes = services.map((s) => s.code);
  const waiting = await all(
    `SELECT g.* FROM ride_segments g JOIN rides r ON r.ride_id = g.ride_id
     WHERE g.service_id IN (${placeholders(codes)}) AND g.status = 'Waiting' AND r.status <> 'Cancelled'
       AND g.segment_id NOT IN (SELECT segment_id FROM segment_declines WHERE driver_id = ?)
     ORDER BY g.service_id = ? DESC, r.created_at`,
    [...codes, driverId, driver.service_id],
  );
  for (const segment of waiting) {
    const current = await currentSegment(segment.ride_id);
    if (current.segment_id !== segment.segment_id) continue;
    await assignDriver(segment, driverId);
    await updateRideStatus(segment.ride_id);
    await notify(
      await passengerOf(segment.ride_id),
      `A driver was assigned for ${segment.from_place} to ${segment.to_place}.`,
      segment.ride_id,
    );
    return;
  }
}

async function cancelRide(ride, message) {
  const open = await all("SELECT * FROM ride_segments WHERE ride_id = ? AND status NOT IN ('Completed', 'Cancelled')", [
    ride.ride_id,
  ]);
  for (const segment of open) {
    await run("UPDATE ride_segments SET status = 'Cancelled', updated_at = CURRENT_TIMESTAMP WHERE segment_id = ?", [
      segment.segment_id,
    ]);
    if (segment.driver_id) {
      await freeDriver(segment.driver_id);
      await notify(
        segment.driver_id,
        `A ride (${segment.from_place} to ${segment.to_place}) was cancelled.`,
        ride.ride_id,
      );
      await offerWaitingSegment(segment.driver_id);
    }
  }
  if (ride.tricycle_id)
    await run("UPDATE tricycles SET status = 'Available' WHERE tricycle_id = ?", [ride.tricycle_id]);
  await run("UPDATE rides SET status = 'Cancelled', updated_at = CURRENT_TIMESTAMP WHERE ride_id = ?", [ride.ride_id]);
  await notify(ride.passenger_id, message, ride.ride_id);
}

async function findOwnRide(rideId, passengerId) {
  const ride = await get('SELECT * FROM rides WHERE ride_id = ? AND passenger_id = ?', [rideId, passengerId]);
  if (!ride) throw new HttpError(404, 'Ride not found.');
  return ride;
}

async function findOwnSegment(segmentId, driverId) {
  const segment = await get('SELECT * FROM ride_segments WHERE segment_id = ? AND driver_id = ?', [
    segmentId,
    driverId,
  ]);
  if (!segment) throw new HttpError(404, 'Ride request not found.');
  return segment;
}

async function clearDriverLocation(driverId) {
  await run(
    `UPDATE drivers SET location_lat = NULL, location_lng = NULL, location_accuracy = NULL,
       location_heading = NULL, location_at = NULL WHERE user_id = ?`,
    [driverId],
  );
}

// =====================================================================
// OpenStreetMap services (Nominatim for addresses, OSRM for road routes)
// =====================================================================
// Both are free public services with usage policies:
//  - Nominatim: at most 1 request per second, an identifying User-Agent, and results may be cached.
//    https://operations.osmfoundation.org/policies/nominatim/
//  - The OSRM demo server: light use only, no heavy or commercial traffic.
//    https://github.com/Project-OSRM/osrm-backend/wiki/Demo-server
// Change NOMINATIM_URL or OSRM_URL in ngilo-api/.env to use your own server.

const NOMINATIM_URL = (process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org').replace(/\/$/, '');
const OSRM_URL = (process.env.OSRM_URL || 'https://router.project-osrm.org').replace(/\/$/, '');
const CONTACT = (process.env.MAP_CONTACT_EMAIL || '').trim();
const USER_AGENT = `SakayAll/1.0 (tricycle booking school project${CONTACT ? `; ${CONTACT}` : ''})`;

// A box around Kalibo and Numancia, used to keep geocoding results local.
const AREA = { south: 11.55, west: 122.2, north: 11.85, east: 122.5 };

// Runs requests to one service one at a time, at least `gapMs` apart.
function requestQueue(gapMs) {
  let last = Promise.resolve();
  let lastTime = 0;
  return (work) => {
    const next = last.then(async () => {
      const wait = lastTime + gapMs - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      try {
        return await work();
      } finally {
        lastTime = Date.now();
      }
    });
    last = next.catch(() => {});
    return next;
  };
}
const nominatimQueue = requestQueue(1100);
const osrmQueue = requestQueue(1000);

async function fetchJson(url, serviceName) {
  let response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', 'Accept-Language': 'en' },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new HttpError(502, `${serviceName} is not responding. Check your internet connection and try again.`);
  }
  if (response.status === 429) throw new HttpError(503, `${serviceName} is busy. Please try again in a minute.`);
  if (response.status === 403) {
    throw new HttpError(503, `${serviceName} refused the request. Check that MAP_CONTACT_EMAIL in ngilo-api/.env is a real address.`);
  }
  if (!response.ok && response.status !== 400) throw new HttpError(502, `${serviceName} error (${response.status}).`);
  return response.json();
}

function nominatim(endpoint, params) {
  const query = new URLSearchParams({ format: 'jsonv2', 'accept-language': 'en', ...params });
  if (CONTACT) query.set('email', CONTACT);
  return nominatimQueue(() => fetchJson(`${NOMINATIM_URL}/${endpoint}?${query}`, 'The address service (Nominatim)'));
}

// The barangays a service is based in. Its marker must fall inside one of them.
function homeBarangays(service) {
  return isPoblacionService(service.code) ? ['Poblacion'] : SERVICE_AREAS[service.code];
}

// What to search for in OpenStreetMap for each service marker and the transfer point.
const PLACE_SEARCH = {
  'Pob. Kalibo': 'Poblacion, Kalibo, Aklan',
  'Pob. Numancia': 'Poblacion, Numancia, Aklan',
  'Badio, Albasan': 'Badio, Numancia, Aklan',
  Dongon: 'Dongon East, Numancia, Aklan',
  [TRANSFER_POINT]: `${TRANSFER_POINT}, Kalibo, Aklan`,
};

// Finds a place in OpenStreetMap and keeps the result only if the official barangay boundaries agree.
// A service marker must be an OSM place (village, quarter...) inside the barangay the service is based in.
// Nothing is guessed: if no result passes, the place stays off the map until the admin places it.
async function geocodePlace(place) {
  const service = SERVICES.find((s) => s.name === place.name);
  const search = PLACE_SEARCH[place.name] || `${place.name}, ${service?.town || 'Kalibo'}, Aklan`;
  const results = await nominatim('search', {
    q: search,
    countrycodes: 'ph',
    viewbox: `${AREA.west},${AREA.north},${AREA.east},${AREA.south}`,
    bounded: '1',
    limit: '5',
  });
  for (const result of Array.isArray(results) ? results : []) {
    const lat = Number(result.lat);
    const lng = Number(result.lon);
    const barangay = findBarangay(lat, lng);
    if (!barangay) continue;
    if (service) {
      const fits =
        result.category === 'place' &&
        barangay.town === service.town &&
        homeBarangays(service).includes(barangay.name);
      if (fits) return { lat, lng, address: shortAddress(result), osmRef: `${result.osm_type}/${result.osm_id}`, precise: true };
    } else if (['place', 'highway'].includes(result.category)) {
      // The transfer point is a street, so its marker is the street's OSM position (marked approximate).
      return { lat, lng, address: shortAddress(result), osmRef: `${result.osm_type}/${result.osm_id}`, precise: false };
    }
  }
  return null;
}

// Looks up places that have no position yet (or all non-manual ones when `everything` is set).
// Positions set by the admin are never replaced.
async function refreshPlaceLocations(everything = false) {
  const places = await all(
    everything
      ? "SELECT name FROM places WHERE source IS NULL OR source = 'geocoded'"
      : 'SELECT name FROM places WHERE source IS NULL',
  );
  let refreshed = 0;
  const notFound = [];
  for (const place of places) {
    const found = await geocodePlace(place);
    if (!found) {
      notFound.push(place.name);
      continue;
    }
    await run(
      `UPDATE places SET lat = ?, lng = ?, address = ?, osm_ref = ?, precise = ?, source = 'geocoded',
         located_at = CURRENT_TIMESTAMP WHERE name = ?`,
      [found.lat, found.lng, found.address, found.osmRef, found.precise ? 1 : 0, place.name],
    );
    refreshed += 1;
  }
  return { refreshed, notFound };
}

async function placeList() {
  const rows = await all(
    `SELECT p.*, s.name AS service_name, s.town, s.color, s.is_residential
     FROM places p LEFT JOIN services s ON s.service_id = p.service_id
     ORDER BY p.kind, s.town, p.name`,
  );
  return rows.map((p) => ({
    name: p.name,
    kind: p.kind,
    serviceId: p.service_id,
    serviceName: p.service_name,
    town: p.town || 'Kalibo',
    color: p.color,
    residential: Boolean(p.is_residential),
    location: p.lat === null ? null : { lat: p.lat, lng: p.lng },
    address: p.address,
    precise: Boolean(p.precise) || p.source === 'manual',
    source: p.source,
  }));
}

async function pointFor(placeName, pin) {
  if (pin) {
    const lat = Number(pin.lat);
    const lng = Number(pin.lng);
    if (!findBarangay(lat, lng)) throw new HttpError(400, 'Pins must be inside Kalibo or Numancia.');
    return { lat, lng };
  }
  const place = await get('SELECT lat, lng FROM places WHERE name = ? AND lat IS NOT NULL', [placeName]);
  if (!place) throw new HttpError(409, `${placeName} has no map location yet. An administrator needs to place it.`);
  return place;
}

// Real road route between two points from OSRM. Results are cached for 30 days.
async function roadRoute(origin, destination) {
  const cacheKey = [origin.lat, origin.lng, destination.lat, destination.lng].map((n) => n.toFixed(5)).join(',');
  const cached = await get(
    "SELECT * FROM route_cache WHERE cache_key = ? AND created_at >= datetime('now', '-30 days')",
    [cacheKey],
  );
  if (cached)
    return { polyline: cached.polyline, distanceMeters: cached.distance_m, durationSeconds: cached.duration_s };

  const coords = `${origin.lng},${origin.lat};${destination.lng},${destination.lat}`;
  const data = await osrmQueue(() =>
    fetchJson(
      `${OSRM_URL}/route/v1/driving/${coords}?overview=full&geometries=polyline&alternatives=false&steps=false`,
      'The routing service (OSRM)',
    ),
  );
  const route = data.routes?.[0];
  if (data.code !== 'Ok' || !route?.geometry) throw new HttpError(422, 'No road route was found between these points.');

  // OSRM moves each point to the nearest road. If that road is far away, the route would not be real.
  const farFromRoad = (data.waypoints || []).some((w) => w.distance > 300);
  if (farFromRoad) throw new HttpError(422, 'One of the points is more than 300 m from a road. Choose a spot on or near a road.');

  const result = { polyline: route.geometry, distanceMeters: Math.round(route.distance), durationSeconds: route.duration };
  await run(`INSERT OR REPLACE INTO route_cache (cache_key, polyline, distance_m, duration_s) VALUES (?, ?, ?, ?)`, [
    cacheKey,
    result.polyline,
    result.distanceMeters,
    result.durationSeconds,
  ]);
  return result;
}

// One route per segment. The exact pins only replace the first pickup and the last destination.
async function routesForSegments(segments, pickupPin, destinationPin) {
  const routes = [];
  for (const [index, segment] of segments.entries()) {
    try {
      const origin = await pointFor(segment.from, index === 0 ? pickupPin : null);
      const destination = await pointFor(segment.to, index === segments.length - 1 ? destinationPin : null);
      routes.push({ ok: true, ...segment, origin, destination, ...(await roadRoute(origin, destination)) });
    } catch (error) {
      if (error.status >= 500) throw error; // the service is down: report it once, not per segment
      routes.push({ ok: false, ...segment, error: error.message });
    }
  }
  return routes;
}

// Small per-user limits so a stuck screen can't flood the free map services or the database.
const recentRouteCalls = new Map();
function allowRouteCall(userId) {
  const now = Date.now();
  const calls = (recentRouteCalls.get(userId) || []).filter((time) => now - time < 60_000);
  calls.push(now);
  recentRouteCalls.set(userId, calls);
  return calls.length <= 60;
}

// "Street, neighbourhood, Kalibo, Aklan" without the region, ZIP code and country.
function shortAddress(result) {
  return String(result.display_name || '')
    .split(', ')
    .filter((part) => !['Western Visayas', 'Philippines'].includes(part) && !/^\d{4}$/.test(part))
    .join(', ');
}

// Readable address of a map point, for display only. The barangay always comes from the official
// boundaries, because OpenStreetMap's own barangay tags in this area are incomplete.
// Cached in SQLite (rounded to about 10 m), so the same spot is never looked up twice.
async function addressAt(point) {
  const key = `${point.lat.toFixed(4)},${point.lng.toFixed(4)}`;
  const cached = await get('SELECT address FROM address_cache WHERE cache_key = ?', [key]);
  if (cached) return cached.address;
  try {
    const result = await nominatim('reverse', { lat: String(point.lat), lon: String(point.lng), zoom: '18' });
    const address = result?.display_name ? shortAddress(result) : null;
    if (address) await run('INSERT OR REPLACE INTO address_cache (cache_key, address) VALUES (?, ?)', [key, address]);
    return address;
  } catch {
    return null; // the address is only a label; the booking still works without it
  }
}

// Everything the booking screen shows: barangays, services, the fare and the road routes.
// The fare comes only from the barangays and the Sakay All fare rules, so it is always shown when the trip
// has a fare rule. The road route is extra information: if OSRM or a transfer point's location is
// unavailable, the fare still appears and the route is reported as unavailable (never guessed).
async function planTrip(body) {
  const from = describePoint(body.pickup);
  const to = describePoint(body.destination);
  if (Math.abs(from.lat - to.lat) < 0.0002 && Math.abs(from.lng - to.lng) < 0.0002) {
    throw new HttpError(400, 'Pickup and destination are the same spot.');
  }
  const quote = computeFare(from, to, readPassengers(body.passengers));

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

  // Online drivers for each ride. The first ride's driver is picked at random now, with the same rules used
  // when the ride is requested; later rides get their driver when the passenger reaches them.
  for (const [index, segment] of quote.segments.entries()) {
    const drivers = await eligibleDrivers(segment.serviceCode);
    segment.availableDrivers = drivers.length;
    segment.onlineDrivers = await onlineDriverCount(segment.serviceCode);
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

const lastLocationSave = new Map();

// =====================================================================
// API: services, places and fares
// =====================================================================

app.get('/api/services', async (req, res) => {
  const services = await all('SELECT * FROM services ORDER BY town, name');
  res.json(
    services.map((s) => ({
      serviceId: s.service_id,
      name: s.name,
      town: s.town,
      color: s.color,
      residential: Boolean(s.is_residential),
    })),
  );
});

app.get('/api/places', requireAuth, async (req, res) => {
  res.json({ places: await placeList() });
});

// Barangay boundaries and which service covers each one.
app.get('/api/coverage', (req, res) => {
  res.json(coverageGeoJson);
});

// The barangay and address of one map point (current location or a tapped destination).
// The barangay and address of one map point (a tapped pickup/destination, or the passenger's GPS position).
// A tapped point outside Kalibo and Numancia is refused. The GPS position (`current: true`) may be anywhere:
// it is then described but marked as outside the service area, so it can't become a pickup.
app.post('/api/locate', requireAuth, async (req, res) => {
  if (!allowRouteCall(req.user.user_id)) throw new HttpError(429, 'Too many map requests. Try again in a minute.');
  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
    throw new HttpError(400, 'Choose a point on the map.');
  if (req.body.current && !findBarangay(lat, lng)) {
    return res.json({ lat, lng, inServiceArea: false, address: await addressAt({ lat, lng }) });
  }
  const point = describePoint({ lat, lng });
  res.json({ ...point, inServiceArea: true, address: await addressAt(point) });
});

app.post('/api/fare', requireAuth, async (req, res) => {
  if (!allowRouteCall(req.user.user_id)) throw new HttpError(429, 'Too many route requests. Try again in a minute.');
  res.json(await planTrip(req.body));
});

app.get('/api/tricycles/availability', requireAuth, async (req, res) => {
  const result = await get(
    "SELECT COUNT(*) AS available FROM drivers d JOIN users u ON u.user_id = d.user_id WHERE d.status = 'Available' AND u.is_active = 1",
  );
  res.json(result);
});

// =====================================================================
// API: accounts
// =====================================================================

app.post('/api/signup', async (req, res) => {
  const body = req.body || {};
  const role = body.role === 'driver' ? 'driver' : 'passenger';
  const user = {
    surname: text(body.surname, 60),
    first_name: text(body.firstName, 60),
    middle_name: text(body.middleName, 60),
    street: text(body.street),
    barangay: text(body.barangay, 80),
    city: text(body.city, 80),
    province: text(body.province, 80),
    zip_code: readZipCode(body.zipCode),
    age: readAge(body.age),
    sex: text(body.sex, 10),
    // Drivers don't choose a username: it is made from their name when the account is saved.
    username: role === 'driver' ? '' : text(body.username, 40),
  };

  if (!user.surname || !user.first_name) throw new HttpError(400, 'Surname and first name are required.');
  if (!user.street || !user.barangay || !user.city || !user.province) {
    throw new HttpError(400, 'Street, barangay, city/municipality and province are required.');
  }
  if (!['Male', 'Female'].includes(user.sex)) throw new HttpError(400, 'Select your sex.');
  if (role === 'passenger' && !user.username) throw new HttpError(400, 'Enter a username.');
  const password = readNewPassword(body.password, body.confirmPassword);
  if (user.username && (await get('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE', [user.username]))) {
    throw new HttpError(409, 'That username is already registered.');
  }

  let driver = null;
  if (role === 'driver') {
    if (user.age < 18) throw new HttpError(400, 'Drivers must be at least 18 years old.');
    const plate = text(body.plateNumber, 5).toUpperCase();
    if (!/^[A-Z]-\d{3}$/.test(plate)) throw new HttpError(400, 'Plate number must look like N-123.');
    const service = await get('SELECT * FROM services WHERE service_id = ?', [text(body.serviceId, 20)]);
    if (!service) throw new HttpError(400, 'Choose a registered tricycle service.');
    if (plate[0] !== service.town[0])
      throw new HttpError(400, `Plates for ${service.town} services start with "${service.town[0]}-".`);
    if (await get('SELECT 1 FROM drivers WHERE plate_number = ?', [plate]))
      throw new HttpError(409, 'That plate number is already registered.');
    driver = { plate, service, picture: readPicture(body.profilePicture) };
  }

  const userId = randomUUID();
  const hashed = await bcrypt.hash(password, 10);
  await transaction(async () => {
    if (driver) user.username = await uniqueUsername(usernameBase(user.first_name, user.surname));
    await run(
      `INSERT INTO users (user_id, username, password, role, surname, first_name, middle_name, street, barangay,
         city, province, zip_code, age, sex)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        user.username,
        hashed,
        role,
        user.surname,
        user.first_name,
        user.middle_name,
        user.street,
        user.barangay,
        user.city,
        user.province,
        user.zip_code,
        user.age,
        user.sex,
      ],
    );
    if (driver) {
      await run('INSERT INTO drivers (user_id, plate_number, service_id, profile_picture) VALUES (?, ?, ?, ?)', [
        userId,
        driver.plate,
        driver.service.service_id,
        driver.picture,
      ]);
      await notify(
        userId,
        `Welcome to Sakay All! Your driver account for ${driver.service.name} (${driver.plate}) is ready. ` +
          `Sign in with the username "${user.username}".`,
      );
    } else {
      await notify(userId, 'Welcome to Sakay All! Your passenger account is ready.');
    }
  });
  res.status(201).json({ userId, username: user.username, role });
});

app.post('/api/login', async (req, res) => {
  const username = text(req.body.username, 40);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!username || !password) throw new HttpError(400, 'Username and password are required.');

  const user = await get('SELECT * FROM users WHERE username = ? COLLATE NOCASE', [username]);
  if (!user || !(await bcrypt.compare(password, user.password)))
    throw new HttpError(401, 'Invalid username or password.');
  if (!user.is_active) throw new HttpError(403, 'This account has been deactivated. Please contact the administrator.');

  const token = randomBytes(32).toString('hex');
  await run(
    `INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`,
    [token, user.user_id],
  );
  res.json({ token, ...(await userResponse(user)) });
});

app.post('/api/logout', requireAuth, async (req, res) => {
  await run('DELETE FROM sessions WHERE token = ?', [req.token]);
  if (req.user.role === 'driver') {
    await run("UPDATE drivers SET status = 'Offline' WHERE user_id = ? AND status IN ('Online', 'Available')", [
      req.user.user_id,
    ]);
    await clearDriverLocation(req.user.user_id);
  }
  res.json({ success: true });
});

app.get('/api/profile', requireAuth, async (req, res) => {
  res.json(await userResponse(req.user, privateProfile));
});

app.put('/api/profile', requireAuth, async (req, res) => {
  const body = req.body || {};
  const me = req.user;
  // A driver's username comes from their name and can't be edited; passengers may change theirs.
  const username = me.role === 'driver' ? me.username : text(body.username, 40);
  if (!username) throw new HttpError(400, 'Enter a username.');
  if (await get('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE AND user_id <> ?', [username, me.user_id])) {
    throw new HttpError(409, 'That username is already registered.');
  }
  const age = body.age === undefined || body.age === '' ? me.age : readAge(body.age);
  const zipCode = body.zipCode === undefined ? me.zip_code : readZipCode(body.zipCode);

  await run(
    'UPDATE users SET username = ?, street = ?, barangay = ?, city = ?, province = ?, zip_code = ?, age = ? WHERE user_id = ?',
    [
      username,
      text(body.street) || me.street,
      text(body.barangay, 80) || me.barangay,
      text(body.city, 80) || me.city,
      text(body.province, 80) || me.province,
      zipCode,
      age,
      me.user_id,
    ],
  );

  if (me.role === 'driver' && body.profilePicture) {
    await run('UPDATE drivers SET profile_picture = ? WHERE user_id = ?', [
      readPicture(body.profilePicture),
      me.user_id,
    ]);
  }

  if (body.newPassword) {
    if (!(await bcrypt.compare(String(body.currentPassword || ''), me.password))) {
      throw new HttpError(400, 'Your current password is incorrect.');
    }
    const password = readNewPassword(body.newPassword, body.confirmPassword);
    await run('UPDATE users SET password = ? WHERE user_id = ?', [await bcrypt.hash(password, 10), me.user_id]);
    await run('DELETE FROM sessions WHERE user_id = ? AND token <> ?', [me.user_id, req.token]);
  }

  const updated = await get('SELECT * FROM users WHERE user_id = ?', [me.user_id]);
  res.json(await userResponse(updated, privateProfile));
});

// =====================================================================
// API: passenger rides
// =====================================================================

app.post('/api/rides', requireAuth, requirePassenger, async (req, res) => {
  const trip = await planTrip(req.body);
  const quotedTotal = Number(req.body.quotedTotal);
  if (req.body.quotedTotal !== undefined && quotedTotal !== trip.totalFare)
    throw new HttpError(409, 'The fare changed. Review the new fare before booking.');
  const rideId = randomUUID();

  await transaction(async () => {
    const active = await get(
      `SELECT 1 FROM rides WHERE passenger_id = ? AND status IN (${placeholders(ACTIVE_RIDE)})`,
      [req.user.user_id, ...ACTIVE_RIDE],
    );
    if (active) throw new HttpError(409, 'Finish or cancel your current ride before booking another.');

    await run(
      `INSERT INTO rides (ride_id, passenger_id, pickup, destination, distance_km, duration_min, fare, fare_per_head,
         additional_charges, passengers, pickup_lat, pickup_lng, destination_lat, destination_lng, pickup_address,
         destination_address)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        rideId,
        req.user.user_id,
        trip.from,
        trip.to,
        trip.distanceMeters == null ? 0 : Math.round(trip.distanceMeters / 100) / 10, // 0 = road route unavailable
        trip.durationSeconds == null ? null : Math.round(trip.durationSeconds / 60),
        trip.totalFare,
        trip.farePerHead,
        trip.additionalCharges,
        trip.passengers,
        trip.pickup.lat,
        trip.pickup.lng,
        trip.destination.lat,
        trip.destination.lng,
        trip.pickup.address,
        trip.destination.address,
      ],
    );
    for (const [index, s] of trip.segments.entries()) {
      await run(
        `INSERT INTO ride_segments (segment_id, ride_id, seq, service_id, service_label, from_place, to_place, fare_per_head)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [randomUUID(), rideId, index + 1, s.serviceCode, s.serviceName, s.from, s.to, s.farePerHead],
      );
    }

    const first = await currentSegment(rideId);
    const driverId = await assignRandomDriver(first, [], text(req.body.driverId, 60) || null);
    await updateRideStatus(rideId);
    await notify(
      req.user.user_id,
      driverId
        ? `Ride requested. A ${first.service_label} driver was assigned for your first ride.`
        : `Booking saved: Pending Driver Assignment. It stays pending until a ${first.service_label} driver accepts it.`,
      rideId,
    );
  });
  res.status(201).json(await findRide(rideId));
});

app.get('/api/rides/mine', requireAuth, requirePassenger, async (req, res) => {
  const rides = await all(`${rideQuery} WHERE r.passenger_id = ? ORDER BY r.created_at DESC`, [req.user.user_id]);
  res.json(await addSegments(rides));
});

app.patch('/api/rides/:rideId/cancel', requireAuth, requirePassenger, async (req, res) => {
  await transaction(async () => {
    const ride = await findOwnRide(req.params.rideId, req.user.user_id);
    if (!ACTIVE_RIDE.includes(ride.status))
      throw new HttpError(409, `A ${ride.status.toLowerCase()} ride cannot be cancelled.`);
    const onBoard = await get(
      "SELECT 1 FROM ride_segments WHERE ride_id = ? AND status IN ('Picked Up', 'In Transit')",
      [ride.ride_id],
    );
    if (onBoard) throw new HttpError(409, 'You are already on board. Ask your driver to finish this ride.');
    await cancelRide(ride, 'Your ride was cancelled.');
  });
  res.json(await findRide(req.params.rideId));
});

// The passenger can ask for another driver before the assigned one accepts. The fare stays the same.
app.patch('/api/rides/:rideId/change-driver', requireAuth, requirePassenger, async (req, res) => {
  await transaction(async () => {
    const ride = await findOwnRide(req.params.rideId, req.user.user_id);
    const segment = await currentSegment(ride.ride_id);
    if (!segment || segment.status !== 'Assigned')
      throw new HttpError(409, 'You can only change a driver who has not accepted yet.');

    const newDriver = await findAvailableDriver(segment, [segment.driver_id]);
    if (!newDriver) throw new HttpError(409, `No other ${segment.service_label} driver is available right now.`);
    await freeDriver(segment.driver_id);
    await notify(segment.driver_id, 'The passenger chose a different driver for a ride request.', ride.ride_id);
    await assignDriver(segment, newDriver);
    await notify(ride.passenger_id, 'A different driver was assigned. Your fare did not change.', ride.ride_id);
  });
  res.json(await findRide(req.params.rideId));
});

app.patch('/api/rides/:rideId/pay', requireAuth, requirePassenger, async (req, res) => {
  const ride = await findOwnRide(req.params.rideId, req.user.user_id);
  if (ride.status === 'Cancelled') throw new HttpError(409, 'A cancelled ride cannot be paid.');
  if (ride.payment_status !== 'Paid (Simulated)') {
    await run(
      "UPDATE rides SET payment_status = 'Paid (Simulated)', updated_at = CURRENT_TIMESTAMP WHERE ride_id = ?",
      [ride.ride_id],
    );
    await notify(ride.passenger_id, `Simulated payment recorded for your ${ride.destination} ride.`, ride.ride_id);
  }
  res.json(await findRide(ride.ride_id));
});

// The assigned driver's live location, only while that driver is on this ride.
app.get('/api/rides/:rideId/driver-location', requireAuth, requirePassenger, async (req, res) => {
  const ride = await findOwnRide(req.params.rideId, req.user.user_id);
  if (!ACTIVE_RIDE.includes(ride.status))
    return res.json({ sharing: false, reason: `This ride is ${ride.status.toLowerCase()}.` });

  const segment = await get(
    `SELECT g.seq, g.status, d.location_lat, d.location_lng, d.location_accuracy, d.location_heading,
            strftime('%s', 'now') - strftime('%s', d.location_at) AS age_s
     FROM ride_segments g JOIN drivers d ON d.user_id = g.driver_id
     WHERE g.ride_id = ? AND g.status IN (${placeholders(MOVING_SEGMENT)})
     ORDER BY g.seq LIMIT 1`,
    [ride.ride_id, ...MOVING_SEGMENT],
  );
  if (!segment) return res.json({ sharing: false, reason: 'Your driver will appear here after accepting the ride.' });
  if (segment.location_lat === null || segment.age_s === null || segment.age_s > 120) {
    return res.json({
      sharing: false,
      segmentSeq: segment.seq,
      reason: "Waiting for your driver's phone to share its location.",
    });
  }
  res.json({
    sharing: true,
    segmentSeq: segment.seq,
    segmentStatus: segment.status,
    location: { lat: segment.location_lat, lng: segment.location_lng },
    accuracy: segment.location_accuracy,
    heading: segment.location_heading,
    updatedSecondsAgo: segment.age_s,
  });
});

// =====================================================================
// API: drivers
// =====================================================================

const driverSegmentQuery = `
  SELECT g.*, s.color AS service_color, r.passengers, r.passenger_id, r.created_at AS ride_created_at,
         r.pickup AS ride_pickup, r.destination AS ride_destination,
         r.pickup_lat, r.pickup_lng, r.destination_lat, r.destination_lng,
         (SELECT MAX(x.seq) FROM ride_segments x WHERE x.ride_id = g.ride_id) AS segment_count,
         u.first_name AS passenger_first_name, u.surname AS passenger_surname
  FROM ride_segments g
  JOIN rides r ON r.ride_id = g.ride_id
  JOIN users u ON u.user_id = r.passenger_id
  JOIN services s ON s.service_id = g.service_id`;

// Drivers only ever see a masked passenger name.
function driverSegmentResponse(g) {
  const isFirst = g.seq === 1 && g.pickup_lat !== null;
  const isLast = g.seq === g.segment_count && g.destination_lat !== null;
  return {
    segmentId: g.segment_id,
    rideId: g.ride_id,
    seq: g.seq,
    serviceName: g.service_label,
    serviceColor: g.service_color,
    passengerId: g.passenger_id,
    passengerName: maskName(`${g.passenger_first_name} ${g.passenger_surname}`),
    from: g.from_place,
    to: g.to_place,
    tripPickup: g.ride_pickup,
    finalDestination: g.ride_destination,
    pickupPoint: isFirst ? { lat: g.pickup_lat, lng: g.pickup_lng } : null,
    destinationPoint: isLast ? { lat: g.destination_lat, lng: g.destination_lng } : null,
    segmentCount: g.segment_count,
    farePerHead: g.fare_per_head,
    passengers: g.passengers,
    totalFare: g.fare_per_head * g.passengers,
    status: g.status,
    requestedAt: g.ride_created_at,
    updatedAt: g.updated_at,
    completedAt: g.completed_at,
  };
}

// Total earned from completed segments since a date ('start of month', etc.), or all time with no date.
async function earnings(driverId, ...since) {
  const dateFilter = since.length
    ? `AND date(g.completed_at, 'localtime') >= date('now', 'localtime', ${placeholders(since)})`
    : '';
  return get(
    `SELECT COALESCE(SUM(g.fare_per_head * r.passengers), 0) AS total, COUNT(*) AS rides
     FROM ride_segments g JOIN rides r ON r.ride_id = g.ride_id
     WHERE g.driver_id = ? AND g.status = 'Completed' ${dateFilter}`,
    [driverId, ...since],
  );
}

// Services whose waiting rides this driver may take: their own, plus any service they are the authorized backup for.
function servedServices(driverServiceId) {
  return SERVICES.filter((s) => s.code === driverServiceId || backupService(s.code) === driverServiceId).map(
    (s) => s.code,
  );
}

// Bookings with no driver yet (status Waiting) that this driver may accept: the passenger's current ride of
// the trip, in a service the driver serves, not declined by this driver, oldest first.
async function pendingBookingsFor(driver) {
  if (!['Online', 'Available'].includes(driver.status)) return [];
  const codes = servedServices(driver.service_id);
  return all(
    `${driverSegmentQuery}
     WHERE g.status = 'Waiting' AND g.driver_id IS NULL AND r.status <> 'Cancelled'
       AND g.service_id IN (${placeholders(codes)})
       AND g.segment_id NOT IN (SELECT segment_id FROM segment_declines WHERE driver_id = ?)
       AND NOT EXISTS (SELECT 1 FROM ride_segments p WHERE p.ride_id = g.ride_id AND p.seq < g.seq
                       AND p.status NOT IN ('Completed', 'Cancelled'))
     ORDER BY g.service_id = ? DESC, r.created_at`,
    [...codes, driver.user_id, driver.service_id],
  );
}

app.get('/api/driver/overview', requireAuth, requireDriver, async (req, res) => {
  const id = req.user.user_id;
  const driver = await findDriver(id);
  const pending = await pendingBookingsFor({ ...driver, user_id: id });
  const requests = await all(
    `${driverSegmentQuery} WHERE g.driver_id = ? AND g.status = 'Assigned' ORDER BY g.updated_at`,
    [id],
  );
  const current = await get(
    `${driverSegmentQuery} WHERE g.driver_id = ? AND g.status IN (${placeholders(MOVING_SEGMENT)})`,
    [id, ...MOVING_SEGMENT],
  );
  const today = await earnings(id, '+0 days');
  const week = await earnings(id, '-6 days', 'weekday 0'); // since the most recent Sunday
  const month = await earnings(id, 'start of month');
  const allTime = await earnings(id);
  const cancelledToday = await get(
    `SELECT COUNT(*) AS count FROM ride_segments
     WHERE driver_id = ? AND status = 'Cancelled' AND date(updated_at, 'localtime') = date('now', 'localtime')`,
    [id],
  );

  res.json({
    profile: publicUser(req.user, driver),
    status: driver.status,
    requests: requests.map(driverSegmentResponse),
    pendingBookings: pending.map(driverSegmentResponse),
    current: current ? driverSegmentResponse(current) : null,
    summary: {
      completedToday: today.rides,
      pendingRequests: requests.length + pending.length,
      earningsToday: today.total,
      cancelledToday: cancelledToday.count,
    },
    earnings: {
      daily: today.total,
      weekly: week.total,
      monthly: month.total,
      completedRides: allTime.rides,
      allTime: allTime.total,
    },
  });
});

app.patch('/api/driver/status', requireAuth, requireDriver, async (req, res) => {
  const status = req.body.status;
  if (!['Offline', 'Online', 'Available'].includes(status))
    throw new HttpError(400, 'Choose Offline, Online or Available.');
  await transaction(async () => {
    const driver = await findDriver(req.user.user_id);
    if (driver.status === 'Driving') throw new HttpError(409, 'Finish or decline your current ride first.');
    await run('UPDATE drivers SET status = ? WHERE user_id = ?', [status, req.user.user_id]);
    if (status === 'Offline') await clearDriverLocation(req.user.user_id);
    if (status === 'Available') await offerWaitingSegment(req.user.user_id);
  });
  res.json({ status: (await findDriver(req.user.user_id)).status });
});

app.post('/api/driver/segments/:id/accept', requireAuth, requireDriver, async (req, res) => {
  await transaction(async () => {
    const segment = await findOwnSegment(req.params.id, req.user.user_id);
    if (segment.status !== 'Assigned') throw new HttpError(409, 'This request is no longer waiting for you.');
    const accepted = await run(
      `UPDATE ride_segments SET status = 'Accepted', updated_at = CURRENT_TIMESTAMP
       WHERE segment_id = ? AND driver_id = ? AND status = 'Assigned'`,
      [segment.segment_id, req.user.user_id],
    );
    if (accepted.changes !== 1) throw new HttpError(409, 'This request is no longer waiting for you.');
    await updateRideStatus(segment.ride_id);
    await notify(
      await passengerOf(segment.ride_id),
      `Your driver accepted the ride from ${segment.from_place}.`,
      segment.ride_id,
    );
  });
  res.json({ success: true });
});

// A driver who is Online or Available accepts a booking that is still waiting for a driver.
// The update only succeeds while the booking has no driver, so two drivers can never both get it.
app.post('/api/driver/segments/:id/claim', requireAuth, requireDriver, async (req, res) => {
  await transaction(async () => {
    const driver = await findDriver(req.user.user_id);
    if (driver.status === 'Driving') throw new HttpError(409, 'Finish your current ride before accepting another.');
    if (!['Online', 'Available'].includes(driver.status))
      throw new HttpError(409, 'Go Online or Available before accepting bookings.');

    const segment = await get('SELECT * FROM ride_segments WHERE segment_id = ?', [req.params.id]);
    if (!segment) throw new HttpError(404, 'Booking not found.');
    if (!servedServices(driver.service_id).includes(segment.service_id))
      throw new HttpError(403, 'This booking is for another tricycle service.');
    const ride = await get('SELECT status FROM rides WHERE ride_id = ?', [segment.ride_id]);
    if (!ride || ride.status === 'Cancelled') throw new HttpError(409, 'This booking was cancelled.');
    const current = await currentSegment(segment.ride_id);
    if (!current || current.segment_id !== segment.segment_id)
      throw new HttpError(409, 'This booking is not ready for a driver yet.');

    const claimed = await run(
      `UPDATE ride_segments SET driver_id = ?, status = 'Accepted', updated_at = CURRENT_TIMESTAMP
       WHERE segment_id = ? AND status = 'Waiting' AND driver_id IS NULL`,
      [req.user.user_id, segment.segment_id],
    );
    if (claimed.changes !== 1) throw new HttpError(409, 'Another driver already took this booking.');
    await run("UPDATE drivers SET status = 'Driving' WHERE user_id = ?", [req.user.user_id]);
    await updateRideStatus(segment.ride_id);
    await notify(
      await passengerOf(segment.ride_id),
      `A ${segment.service_label} driver accepted your booking from ${segment.from_place}.`,
      segment.ride_id,
    );
  });
  res.json({ success: true });
});

app.post('/api/driver/segments/:id/decline', requireAuth, requireDriver, async (req, res) => {
  let message = 'Request rejected.';
  await transaction(async () => {
    const segment = await get('SELECT * FROM ride_segments WHERE segment_id = ?', [req.params.id]);
    if (!segment) throw new HttpError(404, 'Ride request not found.');
    const passengerId = await passengerOf(segment.ride_id);

    if (segment.driver_id === req.user.user_id && segment.status === 'Assigned') {
      await run('INSERT OR IGNORE INTO segment_declines (segment_id, driver_id) VALUES (?, ?)', [
        segment.segment_id,
        req.user.user_id,
      ]);
      await freeDriver(req.user.user_id);
      const nextDriver = await assignRandomDriver(segment, [req.user.user_id]);
      await updateRideStatus(segment.ride_id);
      await notify(
        passengerId,
        nextDriver
          ? 'Your driver was unavailable, so another driver was assigned.'
          : `Your driver could not take the ride. Your booking is pending until another ${segment.service_label} driver accepts it.`,
        segment.ride_id,
      );
      await offerWaitingSegment(req.user.user_id);
      message = nextDriver ? 'Request rejected. It was passed to another driver.' : 'Request rejected. It is pending again for other drivers.';
      return;
    }

    if (segment.status === 'Waiting' && !segment.driver_id) {
      const driver = await findDriver(req.user.user_id);
      if (!servedServices(driver.service_id).includes(segment.service_id))
        throw new HttpError(403, 'This booking is for another tricycle service.');
      const added = await run('INSERT OR IGNORE INTO segment_declines (segment_id, driver_id) VALUES (?, ?)', [
        segment.segment_id,
        req.user.user_id,
      ]);
      if (added.changes) {
        await notify(
          passengerId,
          `A ${segment.service_label} driver passed on your booking. It stays pending for other drivers.`,
          segment.ride_id,
        );
      }
      message = 'Booking rejected. You will not see it again; other drivers still can.';
      return;
    }

    if (segment.driver_id && segment.driver_id !== req.user.user_id)
      throw new HttpError(403, 'This request belongs to another driver.');
    throw new HttpError(409, 'Only new requests can be rejected.');
  });
  res.json({ success: true, message });
});

const STEP_MESSAGES = {
  Arriving: () => 'Your driver is on the way to pick you up.',
  'Picked Up': () => 'You have been picked up. Enjoy your ride!',
  'In Transit': (segment) => `On the way to ${segment.to_place}.`,
  Completed: (segment) => `You arrived at ${segment.to_place}.`,
};

app.patch('/api/driver/segments/:id/status', requireAuth, requireDriver, async (req, res) => {
  const next = req.body.status;
  await transaction(async () => {
    const segment = await findOwnSegment(req.params.id, req.user.user_id);
    const step = DRIVER_STEPS.indexOf(segment.status);
    if (step < 0 || DRIVER_STEPS[step + 1] !== next)
      throw new HttpError(409, `This ride can't move from ${segment.status} to ${next}.`);

    await run(
      `UPDATE ride_segments SET status = ?, updated_at = CURRENT_TIMESTAMP,
         completed_at = CASE WHEN ? = 'Completed' THEN CURRENT_TIMESTAMP ELSE completed_at END
       WHERE segment_id = ?`,
      [next, next, segment.segment_id],
    );
    const passengerId = await passengerOf(segment.ride_id);
    await notify(passengerId, STEP_MESSAGES[next](segment), segment.ride_id);

    if (next === 'Completed') {
      await freeDriver(req.user.user_id);
      const following = await currentSegment(segment.ride_id);
      if (following) {
        const assigned = await assignRandomDriver(following);
        await notify(
          passengerId,
          assigned
            ? `Transfer: your ${following.service_label} driver for ${following.from_place} to ${following.to_place} is assigned.`
            : `Transfer: waiting for an available ${following.service_label} driver.`,
          segment.ride_id,
        );
      }
      await offerWaitingSegment(req.user.user_id);
    }
    await updateRideStatus(segment.ride_id);
  });
  res.json({ success: true });
});

app.get('/api/driver/history', requireAuth, requireDriver, async (req, res) => {
  const rows = await all(
    `${driverSegmentQuery} WHERE g.driver_id = ? AND g.status IN ('Completed', 'Cancelled') ORDER BY g.updated_at DESC`,
    [req.user.user_id],
  );
  res.json(rows.map(driverSegmentResponse));
});

// The driver's real browser location, saved while Online, Available or Driving.
app.put('/api/driver/location', requireAuth, requireDriver, async (req, res) => {
  const lat = Number(req.body.lat);
  const lng = Number(req.body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new HttpError(400, 'Send a valid latitude and longitude.');
  }
  const driver = await findDriver(req.user.user_id);
  if (driver.status === 'Offline') throw new HttpError(409, 'Go Online before sharing your location.');

  const now = Date.now();
  if (now - (lastLocationSave.get(req.user.user_id) || 0) < 4000) return res.json({ success: true });
  lastLocationSave.set(req.user.user_id, now);

  const optional = (value) =>
    value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value);
  await run(
    `UPDATE drivers SET location_lat = ?, location_lng = ?, location_accuracy = ?, location_heading = ?,
       location_at = CURRENT_TIMESTAMP WHERE user_id = ?`,
    [lat, lng, optional(req.body.accuracy), optional(req.body.heading), req.user.user_id],
  );
  res.json({ success: true });
});

// =====================================================================
// API: messages
// =====================================================================

const MESSAGE_MAX_LENGTH = 1000;
const MESSAGE_IMAGE_MAX_LENGTH = 1_500_000;
const IMAGE_SIGNATURES = {
  'image/jpeg': (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  'image/png': (bytes) => bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
  'image/webp': (bytes) => bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
};

function readMessageImage(value) {
  if (value === undefined || value === null || value === '') return null;
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(String(value));
  if (!match) throw new HttpError(400, 'Pictures must be JPG, PNG or WEBP images.');
  if (value.length > MESSAGE_IMAGE_MAX_LENGTH) throw new HttpError(413, 'The picture is too large. Send one under 1 MB.');
  if (!IMAGE_SIGNATURES[match[1]](Buffer.from(match[2].slice(0, 24), 'base64')))
    throw new HttpError(400, 'That file is not a valid picture.');
  return value;
}

function requireRider(req, res, next) {
  if (!['passenger', 'driver'].includes(req.user.role))
    throw new HttpError(403, 'Messages are for passengers and drivers.');
  next();
}

async function latestSharedRide(userId, otherId) {
  return get(
    `SELECT r.ride_id, r.pickup, r.destination, r.status, r.created_at
     FROM ride_segments g JOIN rides r ON r.ride_id = g.ride_id
     WHERE (r.passenger_id = ? AND g.driver_id = ?) OR (r.passenger_id = ? AND g.driver_id = ?)
     ORDER BY r.created_at DESC LIMIT 1`,
    [userId, otherId, otherId, userId],
  );
}

async function contactInfo(me, otherId) {
  const other = await get('SELECT * FROM users WHERE user_id = ?', [otherId]);
  if (!other || other.role === me.role || !['passenger', 'driver'].includes(other.role)) return null;
  const ride = await latestSharedRide(me.user_id, otherId);
  const hasMessages = await get(
    'SELECT 1 FROM messages WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?) LIMIT 1',
    [me.user_id, otherId, otherId, me.user_id],
  );
  if (!ride && !hasMessages) return null;

  const contact = {
    userId: other.user_id,
    role: other.role,
    canSend: Boolean(ride) && Boolean(other.is_active),
    ride: ride ? { rideId: ride.ride_id, pickup: ride.pickup, destination: ride.destination, status: ride.status } : null,
  };
  if (other.role === 'driver') {
    const driver = await findDriver(other.user_id);
    Object.assign(contact, {
      name: fullName(other),
      plateNumber: driver?.plate_number || null,
      serviceName: driver?.service_name || null,
      serviceColor: driver?.service_color || null,
      driverStatus: driver?.status || 'Offline',
      picture: driver?.profile_picture || null,
    });
  } else {
    contact.name = maskName(fullName(other));
  }
  return contact;
}

async function findContact(me, otherId) {
  const contact = await contactInfo(me, text(otherId, 60));
  if (!contact) throw new HttpError(404, 'Conversation not found.');
  return contact;
}

function messageResponse(m, myId) {
  return {
    messageId: m.message_id,
    senderId: m.sender_id,
    receiverId: m.receiver_id,
    mine: m.sender_id === myId,
    rideId: m.ride_id,
    body: m.body,
    image: m.image || null,
    isRead: Boolean(m.is_read),
    createdAt: m.created_at,
  };
}

app.get('/api/messages/unread', requireAuth, requireRider, async (req, res) => {
  res.json(await get('SELECT COUNT(*) AS count FROM messages WHERE receiver_id = ? AND is_read = 0', [req.user.user_id]));
});

app.get('/api/conversations', requireAuth, requireRider, async (req, res) => {
  const me = req.user.user_id;
  const ids = await all(
    `SELECT g.driver_id AS id FROM ride_segments g JOIN rides r ON r.ride_id = g.ride_id
       WHERE r.passenger_id = ? AND g.driver_id IS NOT NULL
     UNION SELECT r.passenger_id FROM ride_segments g JOIN rides r ON r.ride_id = g.ride_id WHERE g.driver_id = ?
     UNION SELECT receiver_id FROM messages WHERE sender_id = ?
     UNION SELECT sender_id FROM messages WHERE receiver_id = ?`,
    [me, me, me, me],
  );
  const conversations = [];
  for (const { id } of ids) {
    const contact = await contactInfo(req.user, id);
    if (!contact) continue;
    const last = await get(
      `SELECT * FROM messages WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
       ORDER BY message_id DESC LIMIT 1`,
      [me, id, id, me],
    );
    const unread = await get('SELECT COUNT(*) AS count FROM messages WHERE sender_id = ? AND receiver_id = ? AND is_read = 0', [
      id,
      me,
    ]);
    conversations.push({
      ...contact,
      unread: unread.count,
      lastMessage: last
        ? { body: last.body, hasImage: Boolean(last.image), mine: last.sender_id === me, createdAt: last.created_at }
        : null,
    });
  }
  conversations.sort((a, b) =>
    String(b.lastMessage?.createdAt || '').localeCompare(String(a.lastMessage?.createdAt || '')),
  );
  res.json(conversations);
});

app.get('/api/conversations/:userId/messages', requireAuth, requireRider, async (req, res) => {
  const me = req.user.user_id;
  const contact = await findContact(req.user, req.params.userId);
  const after = Number(req.query.after) || 0;
  const rows = await all(
    `SELECT * FROM (
       SELECT * FROM messages
       WHERE ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)) AND message_id > ?
       ORDER BY message_id DESC LIMIT 200
     ) ORDER BY message_id`,
    [me, contact.userId, contact.userId, me, after],
  );
  await run('UPDATE messages SET is_read = 1 WHERE sender_id = ? AND receiver_id = ? AND is_read = 0', [
    contact.userId,
    me,
  ]);
  res.json({ contact, messages: rows.map((m) => messageResponse(m, me)) });
});

app.post('/api/conversations/:userId/messages', requireAuth, requireRider, async (req, res) => {
  const me = req.user.user_id;
  const contact = await findContact(req.user, req.params.userId);
  if (!contact.canSend) throw new HttpError(403, 'You can only message people you share a ride with.');
  const body = text(req.body?.body, MESSAGE_MAX_LENGTH + 1);
  if (body.length > MESSAGE_MAX_LENGTH) throw new HttpError(400, `Messages can be at most ${MESSAGE_MAX_LENGTH} characters.`);
  const image = readMessageImage(req.body?.image);
  if (!body && !image) throw new HttpError(400, 'Write a message or attach a picture.');

  const saved = await run('INSERT INTO messages (sender_id, receiver_id, ride_id, body, image) VALUES (?, ?, ?, ?, ?)', [
    me,
    contact.userId,
    contact.ride.rideId,
    body,
    image,
  ]);
  const message = await get('SELECT * FROM messages WHERE message_id = ?', [saved.id]);
  res.status(201).json(messageResponse(message, me));
});

// =====================================================================
// API: notifications
// =====================================================================

app.get('/api/notifications', requireAuth, async (req, res) => {
  res.json(
    await all('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC', [req.user.user_id]),
  );
});

app.patch('/api/notifications/read-all', requireAuth, async (req, res) => {
  await run('UPDATE notifications SET is_read = 1 WHERE user_id = ?', [req.user.user_id]);
  res.json({ success: true });
});

app.patch('/api/notifications/:id/read', requireAuth, async (req, res) => {
  const result = await run('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [
    req.params.id,
    req.user.user_id,
  ]);
  if (!result.changes) throw new HttpError(404, 'Notification not found.');
  res.json({ success: true });
});

// =====================================================================
// API: maps
// =====================================================================

app.post('/api/maps/routes', requireAuth, async (req, res) => {
  const segments = (Array.isArray(req.body.segments) ? req.body.segments.slice(0, 4) : [])
    .map((s) => ({ from: text(s?.from, 60), to: text(s?.to, 60) }))
    .filter((s) => s.from && s.to && s.from !== s.to);
  if (!segments.length) throw new HttpError(400, 'Send at least one ride segment.');
  if (!allowRouteCall(req.user.user_id)) throw new HttpError(429, 'Too many route requests. Try again in a minute.');
  res.json({ routes: await routesForSegments(segments, req.body.pickupPoint, req.body.destinationPoint) });
});

// =====================================================================
// API: admin
// =====================================================================

app.get('/api/admin/stats', requireAuth, requireAdmin, async (req, res) => {
  res.json(
    await get(`SELECT
      (SELECT COUNT(*) FROM users WHERE role = 'passenger') AS passengers,
      (SELECT COUNT(*) FROM users WHERE role = 'driver') AS drivers,
      (SELECT COUNT(*) FROM drivers WHERE status IN ('Available', 'Driving')) AS driversOnDuty,
      (SELECT COUNT(*) FROM services) AS services,
      (SELECT COUNT(*) FROM rides) AS totalRides,
      (SELECT COUNT(*) FROM rides WHERE status = 'Pending') AS pendingRides,
      (SELECT COUNT(*) FROM rides WHERE status IN ('Accepted', 'Assigned', 'In Progress')) AS activeRides,
      (SELECT COUNT(*) FROM rides WHERE status = 'Completed') AS completedRides,
      (SELECT COUNT(*) FROM rides WHERE status = 'Cancelled') AS cancelledRides,
      (SELECT COUNT(*) FROM drivers WHERE status = 'Available') AS availableTricycles`),
  );
});

const nameColumn = "TRIM(u.first_name || ' ' || u.surname) AS full_name";

app.get('/api/admin/passengers', requireAuth, requireAdmin, async (req, res) => {
  res.json(
    await all(`
      SELECT u.user_id, ${nameColumn}, u.username, u.is_active, u.city,
             COUNT(r.ride_id) AS ride_count, MAX(r.created_at) AS last_ride
      FROM users u LEFT JOIN rides r ON r.passenger_id = u.user_id
      WHERE u.role = 'passenger'
      GROUP BY u.user_id ORDER BY full_name COLLATE NOCASE`),
  );
});

app.get('/api/admin/drivers', requireAuth, requireAdmin, async (req, res) => {
  res.json(
    await all(`
      SELECT u.user_id, ${nameColumn}, u.username, u.is_active, d.plate_number, d.status, d.service_id,
             s.name AS service_name, s.color AS service_color,
             (SELECT COUNT(*) FROM ride_segments g WHERE g.driver_id = u.user_id AND g.status = 'Completed') AS completed_rides
      FROM users u JOIN drivers d ON d.user_id = u.user_id JOIN services s ON s.service_id = d.service_id
      ORDER BY s.name, full_name COLLATE NOCASE`),
  );
});

app.patch('/api/admin/users/:userId/active', requireAuth, requireAdmin, async (req, res) => {
  const active = req.body.active ? 1 : 0;
  await transaction(async () => {
    const user = await get('SELECT * FROM users WHERE user_id = ?', [req.params.userId]);
    if (!user) throw new HttpError(404, 'User not found.');
    if (user.role === 'admin') throw new HttpError(400, 'The administrator account cannot be deactivated.');
    if (!active && user.role === 'driver') {
      const busy = await get(
        `SELECT 1 FROM ride_segments WHERE driver_id = ? AND status IN ('Assigned', ${placeholders(MOVING_SEGMENT)})`,
        [user.user_id, ...MOVING_SEGMENT],
      );
      if (busy) throw new HttpError(409, 'This driver has a ride in progress. Try again after it ends.');
      await run("UPDATE drivers SET status = 'Offline' WHERE user_id = ?", [user.user_id]);
      await clearDriverLocation(user.user_id);
    }
    await run('UPDATE users SET is_active = ? WHERE user_id = ?', [active, user.user_id]);
    if (!active) await run('DELETE FROM sessions WHERE user_id = ?', [user.user_id]);
  });
  res.json({ success: true });
});

app.get('/api/admin/rides', requireAuth, requireAdmin, async (req, res) => {
  const { status } = req.query;
  if (status && !RIDE_STATUSES.includes(status)) throw new HttpError(400, 'Invalid ride status.');
  const rides = await all(
    `${rideQuery} ${status ? 'WHERE r.status = ?' : ''} ORDER BY r.created_at DESC`,
    status ? [status] : [],
  );
  res.json(await addSegments(rides));
});

// The admin can cancel a ride, or give its current segment to a chosen available driver.
app.patch('/api/admin/rides/:rideId', requireAuth, requireAdmin, async (req, res) => {
  const { action, driverId } = req.body;
  await transaction(async () => {
    const ride = await get('SELECT * FROM rides WHERE ride_id = ?', [req.params.rideId]);
    if (!ride) throw new HttpError(404, 'Ride not found.');
    if (!ACTIVE_RIDE.includes(ride.status))
      throw new HttpError(409, `This ride is already ${ride.status.toLowerCase()}.`);

    if (action === 'cancel') {
      await cancelRide(ride, 'Your ride was cancelled by the administrator.');
    } else if (action === 'reassign') {
      const segment = await currentSegment(ride.ride_id);
      if (!segment || !['Waiting', 'Assigned'].includes(segment.status)) {
        throw new HttpError(409, 'Only a ride that has not been accepted yet can be reassigned.');
      }
      const driver = await get(
        `SELECT d.user_id FROM drivers d JOIN users u ON u.user_id = d.user_id
         WHERE d.user_id = ? AND d.service_id = ? AND d.status = 'Available' AND u.is_active = 1`,
        [driverId, segment.service_id],
      );
      if (!driver) throw new HttpError(409, `Choose an available ${segment.service_label} driver.`);
      if (segment.driver_id) await freeDriver(segment.driver_id);
      await assignDriver(segment, driver.user_id);
      await notify(ride.passenger_id, 'The administrator assigned a driver to your ride.', ride.ride_id);
      await updateRideStatus(ride.ride_id);
    } else {
      throw new HttpError(400, 'Unknown action.');
    }
  });
  res.json(await findRide(req.params.rideId));
});

// The admin drags a place marker to its real position, or resets it to the OpenStreetMap result.
app.put('/api/admin/places/location', requireAuth, requireAdmin, async (req, res) => {
  const name = text(req.body.name, 60);
  if (!(await get('SELECT 1 FROM places WHERE name = ?', [name]))) throw new HttpError(404, 'Unknown place.');

  if (req.body.reset) {
    await run('UPDATE places SET lat = NULL, lng = NULL, address = NULL, precise = 0, source = NULL WHERE name = ?', [
      name,
    ]);
    await refreshPlaceLocations();
  } else {
    const lat = Number(req.body.lat);
    const lng = Number(req.body.lng);
    if (!findBarangay(lat, lng)) throw new HttpError(400, 'That point is outside Kalibo and Numancia.');
    await run(
      "UPDATE places SET lat = ?, lng = ?, precise = 1, source = 'manual', located_at = CURRENT_TIMESTAMP WHERE name = ?",
      [lat, lng, name],
    );
  }
  res.json({ places: await placeList() });
});

app.post('/api/admin/places/refresh', requireAuth, requireAdmin, async (req, res) => {
  const result = await refreshPlaceLocations(true);
  res.json({ ...result, places: await placeList() });
});

// =====================================================================
// Error handling and start-up
// =====================================================================

// Express 5 sends errors from async route handlers here.
app.use((error, req, res, next) => {
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
  if (error.type === 'entity.parse.failed')
    return res.status(400).json({ error: 'The request body is not valid JSON.' });
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large.' });
  if (String(error.message).includes('UNIQUE')) return res.status(409).json({ error: 'That record already exists.' });
  console.error(error);
  res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
});

setUpDatabase()
  .then(() => {
    app.listen(PORT, () => console.log(`Sakay All API running on http://localhost:${PORT}`));
    // Look up service markers that have no position yet (in the background, 1 request per second).
    refreshPlaceLocations()
      .then(({ refreshed, notFound }) => {
        if (refreshed) console.log(`OpenStreetMap: found ${refreshed} place(s).`);
        if (notFound.length) console.log(`OpenStreetMap: not found, place them on the admin map: ${notFound.join(', ')}.`);
      })
      .catch((error) => console.error('OpenStreetMap lookup failed:', error.message));
  })
  .catch((error) => {
    console.error('Database setup failed:', error);
    process.exitCode = 1;
  });
