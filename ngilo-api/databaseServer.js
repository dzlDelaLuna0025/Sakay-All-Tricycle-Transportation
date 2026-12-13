const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const bcrypt = require('bcrypt');
const { randomBytes, randomUUID } = require('crypto');


const db = new sqlite3.Database(path.join(__dirname, 'ngilo.db'));

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (error) {
      if (error) reject(error);
      else resolve({ id: this.lastID, changes: this.changes });
    });
  });
}

const get = (sql, params = []) => new Promise((resolve, reject) => db.get(sql, params, (e, row) => (e ? reject(e) : resolve(row))));
const all = (sql, params = []) => new Promise((resolve, reject) => db.all(sql, params, (e, rows) => (e ? reject(e) : resolve(rows))));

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
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

function insertRecord(table, values) {
  const columns = Object.keys(values);
  return run(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders(columns)})`, Object.values(values));
}

function updateRecord(table, keyColumn, key, values) {
  const assignments = Object.keys(values).map((column) => `${column} = ?`).join(', ');
  return run(`UPDATE ${table} SET ${assignments}, updated_at = CURRENT_TIMESTAMP WHERE ${keyColumn} = ?`, [...Object.values(values), key]);
}



const TEXT = "TEXT NOT NULL DEFAULT ''";
const TABLES = {
  users: `user_id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'passenger' CHECK (role IN ('passenger', 'driver', 'admin')),
    surname ${TEXT}, first_name ${TEXT}, middle_name ${TEXT}, street ${TEXT}, barangay ${TEXT}, city ${TEXT},
    province ${TEXT}, zip_code ${TEXT}, age INTEGER, sex ${TEXT}, is_active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP`,
  sessions: 'token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, expires_at DATETIME NOT NULL',
  services: `service_id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, town TEXT NOT NULL CHECK (town IN ('Kalibo', 'Numancia')),
    color TEXT NOT NULL, service_type TEXT NOT NULL DEFAULT 'main' CHECK (service_type IN ('poblacion', 'main', 'residential')),
    description ${TEXT}, is_active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP`,
  barangays: `barangay_id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, town TEXT NOT NULL, psgc TEXT UNIQUE,
    geometry_type TEXT NOT NULL CHECK (geometry_type IN ('Polygon', 'MultiPolygon')), coordinates TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, UNIQUE (name, town)`,
  service_areas: `service_id TEXT NOT NULL REFERENCES services(service_id) ON DELETE CASCADE,
    barangay_id INTEGER NOT NULL REFERENCES barangays(barangay_id) ON DELETE CASCADE, PRIMARY KEY (service_id, barangay_id)`,
  fare_rules: `rule_id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
    leg_type TEXT NOT NULL CHECK (leg_type IN ('kalibo', 'inter_town', 'residential')),
    base_fare REAL NOT NULL CHECK (base_fare >= 0), additional_charges REAL NOT NULL DEFAULT 0 CHECK (additional_charges >= 0),
    service_id TEXT REFERENCES services(service_id) ON DELETE CASCADE,
    destination_barangay_id INTEGER REFERENCES barangays(barangay_id) ON DELETE CASCADE, is_active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP`,
  app_settings: 'setting_key TEXT PRIMARY KEY, setting_value TEXT NOT NULL',
  places: `name TEXT PRIMARY KEY, service_id TEXT REFERENCES services(service_id),
    kind TEXT NOT NULL DEFAULT 'service' CHECK (kind IN ('service', 'transfer')), lat REAL, lng REAL, address TEXT,
    osm_ref TEXT, search_text TEXT, precise INTEGER NOT NULL DEFAULT 0,
    source TEXT CHECK (source IN ('geocoded', 'manual')), located_at DATETIME`,
  drivers: `user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE, plate_number TEXT UNIQUE NOT NULL,
    service_id TEXT NOT NULL REFERENCES services(service_id), profile_picture TEXT,
    status TEXT NOT NULL DEFAULT 'Offline' CHECK (status IN ('Offline', 'Online', 'Available', 'Driving')),
    location_lat REAL, location_lng REAL, location_accuracy REAL, location_heading REAL, location_at DATETIME`,
  tricycles: "tricycle_id TEXT PRIMARY KEY, driver_name TEXT NOT NULL, plate_number TEXT UNIQUE NOT NULL, status TEXT NOT NULL DEFAULT 'Available'",
  rides: `ride_id TEXT PRIMARY KEY, passenger_id TEXT NOT NULL REFERENCES users(user_id), pickup TEXT NOT NULL,
    destination TEXT NOT NULL, distance_km REAL NOT NULL DEFAULT 0, passengers INTEGER NOT NULL DEFAULT 1,
    fare_per_head REAL NOT NULL DEFAULT 0, fare REAL NOT NULL, additional_charges REAL NOT NULL DEFAULT 0,
    payment_status TEXT NOT NULL DEFAULT 'Unpaid', status TEXT NOT NULL DEFAULT 'Pending',
    tricycle_id TEXT REFERENCES tricycles(tricycle_id), pickup_lat REAL, pickup_lng REAL, destination_lat REAL,
    destination_lng REAL, pickup_address TEXT, destination_address TEXT, duration_min REAL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP`,
  ride_segments: `segment_id TEXT PRIMARY KEY, ride_id TEXT NOT NULL REFERENCES rides(ride_id), seq INTEGER NOT NULL,
    service_id TEXT NOT NULL REFERENCES services(service_id), service_label TEXT NOT NULL, from_place TEXT NOT NULL,
    to_place TEXT NOT NULL, fare_per_head REAL NOT NULL, driver_id TEXT REFERENCES drivers(user_id),
    status TEXT NOT NULL DEFAULT 'Waiting', completed_at DATETIME, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (ride_id, seq)`,
  segment_declines: `segment_id TEXT NOT NULL REFERENCES ride_segments(segment_id),
    driver_id TEXT NOT NULL REFERENCES drivers(user_id), PRIMARY KEY (segment_id, driver_id)`,
  notifications: `id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(user_id),
    ride_id TEXT REFERENCES rides(ride_id), message TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP`,
  messages: `message_id INTEGER PRIMARY KEY AUTOINCREMENT, sender_id TEXT NOT NULL REFERENCES users(user_id),
    receiver_id TEXT NOT NULL REFERENCES users(user_id), ride_id TEXT REFERENCES rides(ride_id), body ${TEXT},
    image TEXT, is_read INTEGER NOT NULL DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP`,
  address_cache: 'cache_key TEXT PRIMARY KEY, address TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP',
  route_cache: `cache_key TEXT PRIMARY KEY, polyline TEXT NOT NULL, distance_m INTEGER NOT NULL, duration_s REAL NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP`,
};

const INDEXES = [
  'idx_rides_passenger ON rides (passenger_id)', 'idx_segments_ride ON ride_segments (ride_id)',
  'idx_segments_driver ON ride_segments (driver_id, status)', 'idx_notifications_user ON notifications (user_id)',
  'idx_messages_pair ON messages (sender_id, receiver_id)', 'idx_messages_receiver ON messages (receiver_id, is_read)',
  'idx_service_areas_barangay ON service_areas (barangay_id)',
];

const columnNames = async (table) => (await all(`PRAGMA table_info(${table})`)).map((column) => column.name);

async function createTables() {
  await run('PRAGMA foreign_keys = ON');
  const messageColumns = await columnNames('messages');
  const oldInbox = messageColumns.length > 0 && !messageColumns.includes('receiver_id');
  if (oldInbox) await run('ALTER TABLE messages RENAME TO messages_old');
  for (const [table, columns] of Object.entries(TABLES)) await run(`CREATE TABLE IF NOT EXISTS ${table} (${columns})`);
  for (const index of INDEXES) await run(`CREATE INDEX IF NOT EXISTS ${index}`);
  if (!oldInbox) return;
  const known = 'm.user_id IN (SELECT user_id FROM users)';
  await run(`INSERT INTO messages (sender_id, receiver_id, body, is_read, created_at)
    SELECT m.sender_id, m.user_id, m.message, m.is_read, m.timestamp FROM messages_old m
    WHERE m.sender_id IN (SELECT user_id FROM users) AND ${known} ORDER BY m.id`);
  await run(`INSERT INTO notifications (user_id, message, is_read, created_at)
    SELECT m.user_id, m.message, m.is_read, m.timestamp FROM messages_old m WHERE m.sender_id IS NULL AND ${known} ORDER BY m.id`);
  await run('DROP TABLE messages_old');
  console.log('Moved the old inbox messages into the new messages table.');
}



async function addMissingColumns(table, columns) {
  const existing = await columnNames(table);
  for (const [name, definition] of columns) {
    if (!existing.includes(name)) await run(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
}

const OLD_COLOR_NAMES = { Violet: '#7B4FA0', Green: '#2E8B57', Orange: '#E07B24', Blue: '#2F6DB5' };

async function upgradeOldDatabase() {
  const userText = ['surname', 'first_name', 'middle_name', 'street', 'barangay', 'city', 'province', 'zip_code', 'sex'];
  await addMissingColumns('users', [...userText.map((c) => [c, TEXT]), ['age', 'INTEGER'],
    ['is_active', 'INTEGER NOT NULL DEFAULT 1'], ['created_at', 'DATETIME']]);
  await addMissingColumns('rides', [['passengers', 'INTEGER NOT NULL DEFAULT 1'], ['fare_per_head', 'REAL NOT NULL DEFAULT 0'],
    ...['pickup_lat', 'pickup_lng', 'destination_lat', 'destination_lng', 'duration_min'].map((c) => [c, 'REAL']),
    ['pickup_address', 'TEXT'], ['destination_address', 'TEXT'], ['additional_charges', 'REAL NOT NULL DEFAULT 0']]);
  await addMissingColumns('drivers', [...['location_lat', 'location_lng', 'location_accuracy', 'location_heading']
    .map((c) => [c, 'REAL']), ['location_at', 'DATETIME']]);
  await run('UPDATE rides SET fare_per_head = fare / passengers WHERE fare_per_head = 0');
  if ((await columnNames('users')).includes('full_name')) {
    await run("UPDATE users SET first_name = full_name WHERE first_name = '' AND surname = '' AND full_name <> ''");
    await run('ALTER TABLE users DROP COLUMN full_name');
  }
  if (await get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'place_locations'")) {
    await run(`UPDATE places SET (lat, lng, address, precise, source, located_at) = (SELECT lat, lng, formatted_address,
      precise, source, updated_at FROM place_locations WHERE place_locations.name = places.name)
      WHERE name IN (SELECT name FROM place_locations)`);
    await run('DROP TABLE place_locations');
  }
  if ((await columnNames('places')).includes('google_place_id')) {
    await run("UPDATE places SET lat = NULL, lng = NULL, address = NULL, precise = 0, source = NULL WHERE source IS NOT 'manual'");
    await run('ALTER TABLE places DROP COLUMN google_place_id');
    await run('DELETE FROM route_cache');
  }
  await addMissingColumns('places', [['osm_ref', 'TEXT'], ['search_text', 'TEXT']]);
  await addMissingColumns('services', [
    ['service_type', "TEXT NOT NULL DEFAULT 'main' CHECK (service_type IN ('poblacion', 'main', 'residential'))"],
    ['description', TEXT], ['is_active', 'INTEGER NOT NULL DEFAULT 1'], ['created_at', 'DATETIME'], ['updated_at', 'DATETIME'],
  ]);
  if ((await columnNames('services')).includes('is_residential')) {
    await run("UPDATE services SET service_type = 'residential' WHERE is_residential = 1");
    await run("UPDATE services SET service_type = 'poblacion' WHERE service_id IN ('POB_KLB', 'POB_NUM')");
    await run('UPDATE services SET created_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP');
    await run('ALTER TABLE services DROP COLUMN is_residential');
  }
  for (const [name, hex] of Object.entries(OLD_COLOR_NAMES)) await run('UPDATE services SET color = ? WHERE color = ?', [hex, name]);
}



const DEFAULT_SERVICES = [
  ['POB_KLB', 'Pob. Kalibo', 'Kalibo', '#7B4FA0', 'poblacion', ['Poblacion', 'Andagao', 'Estancia', 'New Buswang'], 'Poblacion, Kalibo, Aklan'],
  ['ANDAGAO', 'Andagao', 'Kalibo', '#7B4FA0', 'main', ['Andagao']],
  ['ESTANCIA', 'Estancia', 'Kalibo', '#2E8B57', 'main', ['Estancia']],
  ['MABILO', 'Mabilo', 'Kalibo', '#E07B24', 'main', ['Mabilo']],
  ['POOK', 'Pook', 'Kalibo', '#E07B24', 'main', ['Pook']],
  ['NEW_BUS', 'New Buswang', 'Kalibo', '#2F6DB5', 'main', ['New Buswang']],
  ['MOBO', 'Mobo', 'Kalibo', '#2E8B57', 'main', ['Mobo']],
  ['TIGAYON', 'Tigayon', 'Kalibo', '#2E8B57', 'main', ['Tigayon']],
  ['POB_NUM', 'Pob. Numancia', 'Numancia', '#2E8B57', 'poblacion', null, 'Poblacion, Numancia, Aklan'],
  ['BULCAMP', 'Bulcampus', 'Numancia', '#2E8B57', 'main', ['Bulwang', 'Camanci Norte', 'Camanci Sur', 'Pusiw']],
  ['CALABOG', 'Calabog', 'Numancia', '#2E8B57', 'main', ['Aliputos', 'Laguinbanwa East', 'Laguinbanwa West', 'Bubog']],
  ['BADIO', 'Badio, Albasan', 'Numancia', '#2E8B57', 'residential', ['Badio', 'Albasan'], 'Badio, Numancia, Aklan'],
  ['DONGON', 'Dongon', 'Numancia', '#2E8B57', 'residential', ['Dongon East', 'Dongon West'], 'Dongon East, Numancia, Aklan'],
  ['NAVITAS', 'Navitas', 'Numancia', '#2E8B57', 'residential', ['Navitas']],
].map(([code, name, town, color, type, area, search]) => ({ code, name, town, color, type, area, search }));

const DEFAULT_FARE_RULES = [['kalibo', 'Kalibo ride', 15], ['inter_town', 'Oyo Torong to Numancia ride', 20],
  ['residential', 'Pob. Numancia to residential area ride', 20]];
const TRANSFER_POINT = { name: 'Oyo Torong', search: 'Oyo Torong, Kalibo, Aklan' };

const readSetting = async (key) => (await get('SELECT setting_value FROM app_settings WHERE setting_key = ?', [key]))?.setting_value;

async function seedConfiguration(boundaryFile) {
  if (await readSetting('configuration_seeded')) return;
  await transaction(async () => {
    for (const s of DEFAULT_SERVICES) {
      await run(`INSERT INTO services (service_id, name, town, color, service_type) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (service_id) DO NOTHING`, [s.code, s.name, s.town, s.color, s.type]);
      await run(`INSERT INTO places (name, service_id, kind, search_text) VALUES (?, ?, 'service', ?) ON CONFLICT (name)
        DO UPDATE SET service_id = excluded.service_id, search_text = excluded.search_text`, [s.name, s.code, s.search || null]);
    }
    await run(`INSERT INTO places (name, kind, search_text) VALUES (?, 'transfer', ?)
      ON CONFLICT (name) DO UPDATE SET kind = 'transfer', search_text = excluded.search_text`, [TRANSFER_POINT.name, TRANSFER_POINT.search]);
    const placeNames = [...DEFAULT_SERVICES.map((s) => s.name), TRANSFER_POINT.name];
    await run(`DELETE FROM places WHERE name NOT IN (${placeholders(placeNames)})`, placeNames);
    for (const b of boundaryFile.barangays) {
      await run('INSERT INTO barangays (name, town, psgc, geometry_type, coordinates) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
        [b.name, b.town, b.psgc, b.type, JSON.stringify(b.coordinates)]);
    }
    for (const { code, town, area } of DEFAULT_SERVICES) {
      await run(`INSERT OR IGNORE INTO service_areas (service_id, barangay_id) SELECT ?, barangay_id FROM barangays
        WHERE town = ? ${area ? `AND name IN (${placeholders(area)})` : ''}`, [code, town, ...(area || [])]);
    }
    if (!(await get('SELECT 1 FROM fare_rules LIMIT 1'))) {
      for (const [legType, name, baseFare] of DEFAULT_FARE_RULES) {
        await run('INSERT INTO fare_rules (name, leg_type, base_fare) VALUES (?, ?, ?)', [name, legType, baseFare]);
      }
    }
    await run("INSERT OR REPLACE INTO app_settings (setting_key, setting_value) VALUES ('configuration_seeded', ?)", [new Date().toISOString()]);
  });
  console.log('Saved the tricycle services, fare rules and barangay boundaries in the database.');
}

async function setUpAdmin() {
  const admin = await get("SELECT user_id, password FROM users WHERE role = 'admin' LIMIT 1");
  if (admin && !(await bcrypt.compare('admin', admin.password))) return;
  const password = process.env.ADMIN_PASSWORD || randomBytes(9).toString('base64url');
  const hashed = await bcrypt.hash(password, 10);
  if (admin) {
    await run('UPDATE users SET password = ? WHERE user_id = ?', [hashed, admin.user_id]);
    await run('DELETE FROM sessions WHERE user_id = ?', [admin.user_id]);
  } else {
    await run("INSERT INTO users (user_id, username, password, role, first_name) VALUES (?, 'admin', ?, 'admin', 'Administrator')", [randomUUID(), hashed]);
  }
  if (!process.env.ADMIN_PASSWORD) {
    console.log(`\nAdmin account: username "admin", password "${password}". Write it down,`);
    console.log('or set ADMIN_PASSWORD in ngilo-api/.env before starting the server.\n');
  }
}

const SAMPLE_FIRST_NAMES = ['Juan', 'Maria', 'Jose', 'Ana', 'Pedro', 'Rosa', 'Ramon', 'Liza', 'Carlo', 'Grace', 'Mark', 'Joy',
  'Rey', 'Nina', 'Allan', 'Cora', 'Dennis', 'Elsa', 'Fernando', 'Gina', 'Henry', 'Irene', 'Jerome', 'Karen', 'Leo', 'Mila',
  'Noel', 'Olive', 'Paolo', 'Rina', 'Samuel', 'Tess', 'Victor', 'Wena', 'Arnel'];
const SAMPLE_SURNAMES = ['Dela Cruz', 'Reyes', 'Santos', 'Garcia', 'Mendoza', 'Villanueva', 'Ramos', 'Castillo', 'Bautista',
  'Tolentino', 'Navarro', 'Ilustre', 'Regalado', 'Sucgang', 'Martelino', 'Legaspi', 'Tumbokon', 'Inocencio', 'Quimpo',
  'Rebaldo', 'Masigon', 'Fernandez', 'Aguirre'];

async function addSampleDrivers() {
  if (String(process.env.SAMPLE_DRIVERS).toLowerCase() === 'false') return;
  const hashed = await bcrypt.hash('1234', 10);
  let added = 0;
  for (const [serviceIndex, s] of DEFAULT_SERVICES.entries()) {
    if (!(await get('SELECT 1 FROM services WHERE service_id = ?', [s.code]))) continue;
    const townIndex = DEFAULT_SERVICES.filter((x) => x.town === s.town).indexOf(s);
    for (let n = 1; n <= 5; n += 1) {
      const userId = `DRV-${s.code}-${n}`;
      const plate = `${s.town[0]}-9${townIndex}${n}`;
      const taken = 'SELECT (SELECT 1 FROM users WHERE user_id = ?) OR (SELECT 1 FROM drivers WHERE plate_number = ?) AS used';
      if ((await get(taken, [userId, plate])).used) continue;
      const i = serviceIndex * 5 + n - 1;
      const firstName = SAMPLE_FIRST_NAMES[i % SAMPLE_FIRST_NAMES.length];
      const user = {
        user_id: userId, password: hashed, role: 'driver', surname: SAMPLE_SURNAMES[i % SAMPLE_SURNAMES.length], first_name: firstName,
        street: 'Sample address', barangay: s.area ? s.area[0] : 'Poblacion', city: s.town, province: 'Aklan',
        zip_code: s.town === 'Kalibo' ? '5600' : '5604', age: 22 + (i % 30), sex: (i % SAMPLE_FIRST_NAMES.length) % 2 ? 'Female' : 'Male',
      };
      await createAccount(user, { plate_number: plate, service_id: s.code }, null);
      added += 1;
    }
  }
  if (added) {
    console.log(`Added ${added} sample driver accounts (username = first name + surname, e.g. "juandelacruz"; password "1234").`);
    console.log('They are for local testing only. Set SAMPLE_DRIVERS=false in ngilo-api/.env to turn them off.');
  }
}

async function setUpDatabase() {
  await createTables();
  await upgradeOldDatabase();
  await seedConfiguration(require('./barangays.json'));
  await setUpAdmin();
  await giveDriversNameUsernames();
  await addSampleDrivers();
  await run("DELETE FROM sessions WHERE expires_at <= datetime('now')");
  await run("DELETE FROM route_cache WHERE created_at < datetime('now', '-30 days')");
}


const notify = (userId, message, rideId = null) =>
  run('INSERT INTO notifications (user_id, message, ride_id) VALUES (?, ?, ?)', [userId, message, rideId]);
const notifyPassenger = async (rideId, message) =>
  notify((await get('SELECT passenger_id FROM rides WHERE ride_id = ?', [rideId])).passenger_id, message, rideId);
const findUser = (userId) => get('SELECT * FROM users WHERE user_id = ?', [userId]);
const findUserByName = (username, exceptUserId = '') =>
  get('SELECT * FROM users WHERE username = ? COLLATE NOCASE AND user_id <> ?', [username, exceptUserId]);
const findDriver = (userId) => get(`SELECT d.*, s.name AS service_name, s.color AS service_color, s.town AS service_town
  FROM drivers d JOIN services s ON s.service_id = d.service_id WHERE d.user_id = ?`, [userId]);
const fullName = (user) => [user.first_name, user.surname].filter(Boolean).join(' ') || user.username;
const maskName = (name) => String(name || '').split(/\s+/).filter(Boolean).map((word) => `${word[0].toUpperCase()}***`).join(' ');
const clearDriverLocation = (driverId) => run(`UPDATE drivers SET location_lat = NULL, location_lng = NULL,
  location_accuracy = NULL, location_heading = NULL, location_at = NULL WHERE user_id = ?`, [driverId]);

function usernameBase(firstName, surname) {
  const clean = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return (clean(String(firstName || '').trim().split(/\s+/)[0]) + clean(surname)).slice(0, 36) || 'driver';
}

async function uniqueUsername(base, exceptUserId = '') {
  const rows = await all('SELECT LOWER(username) AS name FROM users WHERE (LOWER(username) = ? OR LOWER(username) GLOB ?) AND user_id <> ?',
    [base, `${base}[0-9]*`, exceptUserId]);
  const taken = new Set(rows.map((row) => row.name));
  let n = 2;
  if (!taken.has(base)) return base;
  while (taken.has(`${base}${n}`)) n += 1;
  return `${base}${n}`;
}

async function giveDriversNameUsernames() {
  const drivers = await all("SELECT user_id, username, first_name, surname FROM users WHERE role = 'driver' ORDER BY created_at, user_id");
  for (const driver of drivers) {
    const base = usernameBase(driver.first_name, driver.surname);
    const suffix = driver.username.toLowerCase().startsWith(base) ? driver.username.slice(base.length) : null;
    if (suffix === '' || (/^[1-9]\d*$/.test(suffix || '') && Number(suffix) >= 2)) continue;
    await transaction(async () => {
      const username = await uniqueUsername(base, driver.user_id);
      await run('UPDATE users SET username = ? WHERE user_id = ?', [username, driver.user_id]);
      await notify(driver.user_id, `Your Sakay All username is now "${username}". Use it the next time you sign in.`);
      console.log(`Driver username changed: ${driver.username} -> ${username}`);
    });
  }
  await run('CREATE UNIQUE INDEX IF NOT EXISTS users_username_nocase ON users (username COLLATE NOCASE)')
    .catch(() => console.warn('Two accounts have usernames that differ only in capitals; rename one to enforce unique usernames.'));
}

function createAccount(user, driver, welcomeMessage) {
  return transaction(async () => {
    if (driver) user.username = await uniqueUsername(usernameBase(user.first_name, user.surname));
    await insertRecord('users', user);
    if (driver) await insertRecord('drivers', { user_id: user.user_id, ...driver });
    if (welcomeMessage) await notify(user.user_id, welcomeMessage(user.username));
    return user.username;
  });
}



async function readConfiguration() {
  return {
    services: await all(`SELECT s.service_id AS serviceId, s.name, s.town, s.color, s.service_type AS type, s.description,
      s.is_active AS active, GROUP_CONCAT(a.barangay_id) AS barangayIds, s.created_at AS createdAt, s.updated_at AS updatedAt
      FROM services s LEFT JOIN service_areas a ON a.service_id = s.service_id GROUP BY s.service_id ORDER BY s.town, s.name`),
    barangays: await all(`SELECT barangay_id AS id, name, town, psgc, geometry_type AS type, coordinates, is_active AS active,
      updated_at AS updatedAt FROM barangays ORDER BY town, name`),
    fareRules: await all(`SELECT rule_id AS ruleId, name, leg_type AS legType, base_fare AS baseFare,
      additional_charges AS additionalCharges, service_id AS serviceId, destination_barangay_id AS destinationBarangayId,
      is_active AS active, created_at AS createdAt, updated_at AS updatedAt
      FROM fare_rules ORDER BY leg_type, service_id IS NOT NULL, rule_id`),
    transferPoint: await get("SELECT name FROM places WHERE kind = 'transfer' LIMIT 1"),
  };
}

async function replaceServiceAreas(column, id, otherColumn, otherIds) {
  await run(`DELETE FROM service_areas WHERE ${column} = ?`, [id]);
  for (const otherId of otherIds) await run(`INSERT INTO service_areas (${column}, ${otherColumn}) VALUES (?, ?)`, [id, otherId]);
}

async function newServiceId(name) {
  const base = name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 16) || 'SERVICE';
  let serviceId = base;
  for (let n = 2; await get('SELECT 1 FROM services WHERE service_id = ?', [serviceId]); n += 1) serviceId = `${base}_${n}`;
  return serviceId;
}

const serviceUsage = (serviceId) => get(`SELECT (SELECT COUNT(*) FROM drivers WHERE service_id = ?) AS drivers,
  (SELECT COUNT(*) FROM ride_segments WHERE service_id = ?) AS rides`, [serviceId, serviceId]);



const OPEN_SEGMENT = ['Waiting', 'Assigned', 'Accepted', 'Arriving', 'Picked Up', 'In Transit'];
const RIDE_QUERY = `SELECT r.*, u.first_name AS passenger_first_name, u.surname AS passenger_surname,
  u.username AS passenger_username, t.driver_name AS legacy_driver_name, t.plate_number AS legacy_plate_number
  FROM rides r JOIN users u ON u.user_id = r.passenger_id LEFT JOIN tricycles t ON t.tricycle_id = r.tricycle_id`;

function segmentResponse(g) {
  const driverName = g.driver_id ? fullName({ first_name: g.driver_first_name, surname: g.driver_surname, username: g.driver_username }) : null;
  return {
    segmentId: g.segment_id, seq: g.seq, serviceId: g.service_id, serviceName: g.service_label, serviceColor: g.service_color,
    from: g.from_place, to: g.to_place, farePerHead: g.fare_per_head, status: g.status, driverId: g.driver_id, driverName,
    driverPicture: g.driver_picture || null, plateNumber: g.plate_number || null, completedAt: g.completed_at,
  };
}

async function listRides(where, params = []) {
  const rides = await all(`${RIDE_QUERY} ${where}`, params);
  const ids = rides.map((r) => r.ride_id);
  const rows = await all(`SELECT g.*, s.color AS service_color, d.plate_number, d.profile_picture AS driver_picture,
      du.first_name AS driver_first_name, du.surname AS driver_surname, du.username AS driver_username
    FROM ride_segments g JOIN services s ON s.service_id = g.service_id LEFT JOIN drivers d ON d.user_id = g.driver_id
    LEFT JOIN users du ON du.user_id = g.driver_id WHERE g.ride_id IN (${placeholders(ids)}) ORDER BY g.seq`, ids);
  return rides.map((ride) => {
    const { passenger_first_name: first, passenger_surname: surname, passenger_username: username, ...rest } = ride;
    const { legacy_driver_name: legacyDriver, legacy_plate_number: legacyPlate, ...record } = rest;
    const segments = rows.filter((g) => g.ride_id === ride.ride_id).map(segmentResponse);
    const current = segments.find((s) => OPEN_SEGMENT.includes(s.status)) || segments[segments.length - 1];
    return {
      ...record, passenger_name: fullName({ first_name: first, surname, username }), passenger_username: username, segments,
      transfers: Math.max(segments.length - 1, 0), fare_per_head: ride.fare_per_head || ride.fare,
      driver_name: current ? current.driverName : legacyDriver || null, plate_number: current ? current.plateNumber : legacyPlate || null,
    };
  });
}

const findRide = async (rideId) => (await listRides('WHERE r.ride_id = ?', [rideId]))[0] || null;
const currentSegment = (rideId) => get(`SELECT * FROM ride_segments WHERE ride_id = ? AND status NOT IN ('Completed', 'Cancelled')
  ORDER BY seq LIMIT 1`, [rideId]);

async function saveRide(rideId, passengerId, trip) {
  const { pickup, destination } = trip;
  await insertRecord('rides', {
    ride_id: rideId, passenger_id: passengerId, pickup: trip.from, destination: trip.to,
    distance_km: trip.distanceMeters == null ? 0 : Math.round(trip.distanceMeters / 100) / 10,
    duration_min: trip.durationSeconds == null ? null : Math.round(trip.durationSeconds / 60), fare: trip.totalFare,
    fare_per_head: trip.farePerHead, additional_charges: trip.additionalCharges, passengers: trip.passengers,
    pickup_lat: pickup.lat, pickup_lng: pickup.lng, destination_lat: destination.lat, destination_lng: destination.lng,
    pickup_address: pickup.address, destination_address: destination.address,
  });
  for (const [index, s] of trip.segments.entries()) {
    await insertRecord('ride_segments', { segment_id: randomUUID(), ride_id: rideId, seq: index + 1, service_id: s.serviceCode,
      service_label: s.serviceName, from_place: s.from, to_place: s.to, fare_per_head: s.farePerHead });
  }
}

async function listDriverSegments(where, params = []) {
  const rows = await all(`SELECT g.*, s.color AS service_color, r.passengers, r.passenger_id, r.created_at AS ride_created_at,
      r.pickup AS ride_pickup, r.destination AS ride_destination, r.pickup_lat, r.pickup_lng, r.destination_lat, r.destination_lng,
      (SELECT MAX(x.seq) FROM ride_segments x WHERE x.ride_id = g.ride_id) AS segment_count,
      u.first_name AS passenger_first_name, u.surname AS passenger_surname
    FROM ride_segments g JOIN rides r ON r.ride_id = g.ride_id JOIN users u ON u.user_id = r.passenger_id
    JOIN services s ON s.service_id = g.service_id ${where}`, params);
  return rows.map((g) => ({
    segmentId: g.segment_id, rideId: g.ride_id, seq: g.seq, serviceName: g.service_label, serviceColor: g.service_color,
    passengerId: g.passenger_id, passengerName: maskName(`${g.passenger_first_name} ${g.passenger_surname}`),
    from: g.from_place, to: g.to_place, tripPickup: g.ride_pickup, finalDestination: g.ride_destination,
    pickupPoint: g.seq === 1 && g.pickup_lat !== null ? { lat: g.pickup_lat, lng: g.pickup_lng } : null,
    destinationPoint: g.seq === g.segment_count && g.destination_lat !== null ? { lat: g.destination_lat, lng: g.destination_lng } : null,
    segmentCount: g.segment_count, farePerHead: g.fare_per_head, passengers: g.passengers, totalFare: g.fare_per_head * g.passengers,
    status: g.status, requestedAt: g.ride_created_at, updatedAt: g.updated_at, completedAt: g.completed_at,
  }));
}

async function driverEarnings(driverId) {
  const since = (...modifiers) => get(`SELECT COALESCE(SUM(g.fare_per_head * r.passengers), 0) AS total, COUNT(*) AS rides
    FROM ride_segments g JOIN rides r ON r.ride_id = g.ride_id WHERE g.driver_id = ? AND g.status = 'Completed'
    ${modifiers.length ? `AND date(g.completed_at, 'localtime') >= date('now', 'localtime', ${placeholders(modifiers)})` : ''}`,
  [driverId, ...modifiers]);
  const [today, week, month, allTime] = [await since('+0 days'), await since('-6 days', 'weekday 0'), await since('start of month'), await since()];
  const cancelled = await get(`SELECT COUNT(*) AS count FROM ride_segments WHERE driver_id = ? AND status = 'Cancelled'
    AND date(updated_at, 'localtime') = date('now', 'localtime')`, [driverId]);
  return { completedToday: today.rides, cancelledToday: cancelled.count, daily: today.total, weekly: week.total,
    monthly: month.total, completedRides: allTime.rides, allTime: allTime.total };
}

const movingDriverLocation = (rideId, statuses) => get(`SELECT g.seq, g.status, d.location_lat, d.location_lng, d.location_accuracy,
  d.location_heading, strftime('%s', 'now') - strftime('%s', d.location_at) AS age_s FROM ride_segments g
  JOIN drivers d ON d.user_id = g.driver_id WHERE g.ride_id = ? AND g.status IN (${placeholders(statuses)}) ORDER BY g.seq LIMIT 1`,
[rideId, ...statuses]);

const countDrivers = (statuses) => get(`SELECT COUNT(*) AS count FROM drivers d JOIN users u ON u.user_id = d.user_id
  WHERE d.status IN (${placeholders(statuses)}) AND u.is_active = 1`, statuses);



const BETWEEN = '((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))';

async function contactInfo(me, otherId) {
  const other = await findUser(otherId);
  if (!other || other.role === me.role || !['passenger', 'driver'].includes(other.role)) return null;
  const ride = await get(`SELECT r.ride_id, r.pickup, r.destination, r.status FROM ride_segments g JOIN rides r ON r.ride_id = g.ride_id
    WHERE (r.passenger_id = ? AND g.driver_id = ?) OR (r.passenger_id = ? AND g.driver_id = ?) ORDER BY r.created_at DESC LIMIT 1`,
  [me.user_id, otherId, otherId, me.user_id]);
  if (!ride && !(await get(`SELECT 1 FROM messages WHERE ${BETWEEN} LIMIT 1`, [me.user_id, otherId, otherId, me.user_id]))) return null;
  const contact = {
    userId: other.user_id, role: other.role, canSend: Boolean(ride) && Boolean(other.is_active),
    ride: ride ? { rideId: ride.ride_id, pickup: ride.pickup, destination: ride.destination, status: ride.status } : null,
  };
  if (other.role !== 'driver') return { ...contact, name: maskName(fullName(other)) };
  const d = await findDriver(other.user_id);
  return { ...contact, name: fullName(other), plateNumber: d?.plate_number || null, serviceName: d?.service_name || null,
    serviceColor: d?.service_color || null, driverStatus: d?.status || 'Offline', picture: d?.profile_picture || null };
}

const messageResponse = (m, myId) => ({
  messageId: m.message_id, senderId: m.sender_id, receiverId: m.receiver_id, mine: m.sender_id === myId, rideId: m.ride_id,
  body: m.body, image: m.image || null, isRead: Boolean(m.is_read), createdAt: m.created_at,
});

async function conversationPartners(me) {
  const rows = await all(`SELECT g.driver_id AS id FROM ride_segments g JOIN rides r ON r.ride_id = g.ride_id
      WHERE r.passenger_id = ? AND g.driver_id IS NOT NULL
    UNION SELECT r.passenger_id FROM ride_segments g JOIN rides r ON r.ride_id = g.ride_id WHERE g.driver_id = ?
    UNION SELECT receiver_id FROM messages WHERE sender_id = ? UNION SELECT sender_id FROM messages WHERE receiver_id = ?`, [me, me, me, me]);
  return rows.map((row) => row.id);
}

async function conversationSummary(me, otherId) {
  const last = await get(`SELECT * FROM messages WHERE ${BETWEEN} ORDER BY message_id DESC LIMIT 1`, [me, otherId, otherId, me]);
  const unread = await get('SELECT COUNT(*) AS count FROM messages WHERE sender_id = ? AND receiver_id = ? AND is_read = 0', [otherId, me]);
  const lastMessage = last ? { body: last.body, hasImage: Boolean(last.image), mine: last.sender_id === me, createdAt: last.created_at } : null;
  return { unread: unread.count, lastMessage };
}

async function readConversation(me, otherId, afterId) {
  const rows = await all(`SELECT * FROM (SELECT * FROM messages WHERE ${BETWEEN} AND message_id > ? ORDER BY message_id DESC LIMIT 200)
    ORDER BY message_id`, [me, otherId, otherId, me, afterId]);
  await run('UPDATE messages SET is_read = 1 WHERE sender_id = ? AND receiver_id = ? AND is_read = 0', [otherId, me]);
  return rows.map((m) => messageResponse(m, me));
}

async function saveMessage(senderId, receiverId, rideId, body, image) {
  const saved = await run('INSERT INTO messages (sender_id, receiver_id, ride_id, body, image) VALUES (?, ?, ?, ?, ?)',
    [senderId, receiverId, rideId, body, image]);
  return messageResponse(await get('SELECT * FROM messages WHERE message_id = ?', [saved.id]), senderId);
}


const adminStats = () => get(`SELECT (SELECT COUNT(*) FROM users WHERE role = 'passenger') AS passengers,
  (SELECT COUNT(*) FROM users WHERE role = 'driver') AS drivers,
  (SELECT COUNT(*) FROM drivers WHERE status IN ('Available', 'Driving')) AS driversOnDuty,
  (SELECT COUNT(*) FROM services) AS services, (SELECT COUNT(*) FROM rides) AS totalRides,
  (SELECT COUNT(*) FROM rides WHERE status = 'Pending') AS pendingRides,
  (SELECT COUNT(*) FROM rides WHERE status IN ('Accepted', 'Assigned', 'In Progress')) AS activeRides,
  (SELECT COUNT(*) FROM rides WHERE status = 'Completed') AS completedRides,
  (SELECT COUNT(*) FROM rides WHERE status = 'Cancelled') AS cancelledRides,
  (SELECT COUNT(*) FROM drivers WHERE status = 'Available') AS availableTricycles`);

function listAccounts(role) {
  const name = "TRIM(u.first_name || ' ' || u.surname) AS full_name, u.username, u.is_active";
  if (role === 'passenger') {
    return all(`SELECT u.user_id, ${name}, u.city, COUNT(r.ride_id) AS ride_count, MAX(r.created_at) AS last_ride
      FROM users u LEFT JOIN rides r ON r.passenger_id = u.user_id WHERE u.role = 'passenger'
      GROUP BY u.user_id ORDER BY full_name COLLATE NOCASE`);
  }
  return all(`SELECT u.user_id, ${name}, d.plate_number, d.status, d.service_id, s.name AS service_name, s.color AS service_color,
    (SELECT COUNT(*) FROM ride_segments g WHERE g.driver_id = u.user_id AND g.status = 'Completed') AS completed_rides
    FROM users u JOIN drivers d ON d.user_id = u.user_id JOIN services s ON s.service_id = d.service_id
    ORDER BY s.name, full_name COLLATE NOCASE`);
}

async function placeList() {
  const rows = await all(`SELECT p.*, s.name AS service_name, s.town, s.color, s.service_type FROM places p
    LEFT JOIN services s ON s.service_id = p.service_id WHERE p.kind = 'transfer' OR s.is_active = 1 ORDER BY p.kind, s.town, p.name`);
  return rows.map((p) => ({
    name: p.name, kind: p.kind, serviceId: p.service_id, serviceName: p.service_name, town: p.town || 'Kalibo', color: p.color,
    residential: p.service_type === 'residential', location: p.lat === null ? null : { lat: p.lat, lng: p.lng },
    address: p.address, precise: Boolean(p.precise) || p.source === 'manual', source: p.source,
  }));
}

function savePlaceLocation(name, found) {
  if (!found) return run('UPDATE places SET lat = NULL, lng = NULL, address = NULL, precise = 0, source = NULL WHERE name = ?', [name]);
  return run(`UPDATE places SET lat = ?, lng = ?, address = ?, osm_ref = ?, precise = ?, source = 'geocoded', located_at = CURRENT_TIMESTAMP
    WHERE name = ?`, [found.lat, found.lng, found.address, found.osmRef, found.precise ? 1 : 0, name]);
}

module.exports = {
  adminStats, all, clearDriverLocation, contactInfo, conversationPartners, conversationSummary, countDrivers, createAccount,
  currentSegment, driverEarnings, findDriver, findRide, findUser, findUserByName, get, insertRecord, listAccounts,
  listDriverSegments, listRides, movingDriverLocation, newServiceId, notify, notifyPassenger, now, placeList, placeholders,
  readConfiguration, readConversation, replaceServiceAreas, run, saveMessage, saveRide, savePlaceLocation, serviceUsage,
  setUpDatabase, transaction, updateRecord,
};
