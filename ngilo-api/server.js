require('dotenv').config({ quiet: true });
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcrypt');
const { randomBytes, randomUUID } = require('crypto');
const db = require('./databaseServer');
const service = require('./serviceServer');

const { HttpError, ensure, text, ACTIVE_RIDE, MOVING_SEGMENT } = service;
const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use((req, res, next) => {
  const sendJson = res.json.bind(res);
  res.json = (data) => sendJson(service.addDisplayText(data));
  next();
});



async function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  ensure(token, 401, 'Please sign in to continue.');
  const session = await db.get("SELECT user_id FROM sessions WHERE token = ? AND expires_at > datetime('now')", [token]);
  ensure(session, 401, 'Your session has ended. Please sign in again.');
  const user = await db.findUser(session.user_id);
  if (!user || !user.is_active) {
    await db.run('DELETE FROM sessions WHERE token = ?', [token]);
    throw new HttpError(401, 'Your account is no longer available. Please contact the administrator.');
  }
  Object.assign(req, { token, user });
  next();
}

function allow(roles, message) {
  return [requireAuth, (req, res, next) => next(ensure(roles.includes(req.user.role), 403, message))];
}

const signedIn = [requireAuth];
const admin = allow(['admin'], 'Administrator access is required.');
const passenger = allow(['passenger'], 'Passenger access is required.');
const driver = allow(['driver'], 'Driver access is required.');
const rider = allow(['passenger', 'driver'], 'Messages are for passengers and drivers.');



function readAge(value) {
  const age = Number(value);
  ensure(Number.isInteger(age) && age >= 1 && age <= 120, 400, 'Enter a valid age.');
  return age;
}

function readZipCode(value) {
  const zip = text(value, 10);
  ensure(!zip || /^\d{4}$/.test(zip), 400, 'ZIP code must be 4 digits.');
  return zip;
}

function readNewPassword(password, confirmation) {
  ensure(typeof password === 'string' && password, 400, 'Enter a password.');
  ensure(password.length <= 72, 400, 'Password can be at most 72 characters.');
  ensure(password === confirmation, 400, 'Password and Confirm Password must match.');
  return password;
}

function readCoordinates(body, message) {
  const lat = Number(body?.lat);
  const lng = Number(body?.lng);
  ensure(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180, 400, message);
  return { lat, lng };
}

async function requireFreeUsername(username, exceptUserId = '') {
  ensure(!(await db.findUserByName(username, exceptUserId)), 409, 'That username is already registered.');
}

async function userResponse(user, withPrivateFields = false) {
  const d = user.role === 'driver' ? await db.findDriver(user.user_id) : null;
  const middleInitial = user.middle_name ? `${user.middle_name.trim()[0].toUpperCase()}.` : '';
  const result = {
    userId: user.user_id, username: user.username, firstName: user.first_name || user.username, surname: user.surname,
    fullName: [user.first_name, middleInitial, user.surname].filter(Boolean).join(' ') || user.username, middleInitial, role: user.role,
    home: service.roleHome(user.role),
    ...(d && { plateNumber: d.plate_number, serviceId: d.service_id, serviceName: d.service_name, serviceColor: d.service_color }),
    ...(d && { driverStatus: d.status, profilePicture: d.profile_picture || null }),
  };
  if (!withPrivateFields) return result;
  const { middle_name: middleName, street, barangay, city, province, zip_code: zipCode, age, sex } = user;
  return { ...result, middleName, street, barangay, city, province, zipCode, age, sex };
}



app.post('/api/signup', async (req, res) => {
  const body = req.body || {};
  const role = body.role === 'driver' ? 'driver' : 'passenger';
  const user = {
    user_id: randomUUID(), username: role === 'driver' ? '' : text(body.username, 40), role,
    surname: text(body.surname, 60), first_name: text(body.firstName, 60), middle_name: text(body.middleName, 60),
    street: text(body.street), barangay: text(body.barangay, 80), city: text(body.city, 80), province: text(body.province, 80),
    zip_code: readZipCode(body.zipCode), age: readAge(body.age), sex: text(body.sex, 10),
  };
  ensure(user.surname && user.first_name, 400, 'Surname and first name are required.');
  ensure(user.street && user.barangay && user.city && user.province, 400, 'Street, barangay, city/municipality and province are required.');
  ensure(['Male', 'Female'].includes(user.sex), 400, 'Select your sex.');
  ensure(role === 'driver' || user.username, 400, 'Enter a username.');
  const password = readNewPassword(body.password, body.confirmPassword);
  if (user.username) await requireFreeUsername(user.username);
  let welcome = () => 'Welcome to Sakay All! Your passenger account is ready.';
  let driverRecord = null;
  if (role === 'driver') {
    ensure(user.age >= 18, 400, 'Drivers must be at least 18 years old.');
    const plate = text(body.plateNumber, 5).toUpperCase();
    ensure(/^[A-Z]-\d{3}$/.test(plate), 400, 'Plate number must look like N-123.');
    const chosen = await db.get('SELECT * FROM services WHERE service_id = ? AND is_active = 1', [text(body.serviceId, 20)]);
    ensure(chosen, 400, 'Choose a registered tricycle service.');
    ensure(plate[0] === chosen.town[0], 400, `Plates for ${chosen.town} services start with "${chosen.town[0]}-".`);
    ensure(!(await db.get('SELECT 1 FROM drivers WHERE plate_number = ?', [plate])), 409, 'That plate number is already registered.');
    driverRecord = { plate_number: plate, service_id: chosen.service_id, profile_picture: service.readProfilePicture(body.profilePicture) };
    welcome = (name) => `Welcome to Sakay All! Your driver account for ${chosen.name} (${plate}) is ready. Sign in with the username "${name}".`;
  }
  user.password = await bcrypt.hash(password, 10);
  const username = await db.createAccount(user, driverRecord, welcome);
  res.status(201).json({ userId: user.user_id, username, role });
});

app.post('/api/login', async (req, res) => {
  const username = text(req.body.username, 40);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  ensure(username && password, 400, 'Username and password are required.');
  const user = await db.findUserByName(username);
  ensure(user && (await bcrypt.compare(password, user.password)), 401, 'Invalid username or password.');
  ensure(user.is_active, 403, 'This account has been deactivated. Please contact the administrator.');
  const token = randomBytes(32).toString('hex');
  await db.run("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', '+7 days'))", [token, user.user_id]);
  res.json({ token, ...(await userResponse(user)) });
});

app.post('/api/logout', signedIn, async (req, res) => {
  await db.run('DELETE FROM sessions WHERE token = ?', [req.token]);
  if (req.user.role === 'driver') {
    await db.run("UPDATE drivers SET status = 'Offline' WHERE user_id = ? AND status IN ('Online', 'Available')", [req.user.user_id]);
    await db.clearDriverLocation(req.user.user_id);
  }
  res.json({ success: true });
});

app.get('/api/profile', signedIn, async (req, res) => res.json(await userResponse(req.user, true)));

app.put('/api/profile', signedIn, async (req, res) => {
  const body = req.body || {};
  const me = req.user;
  const username = me.role === 'driver' ? me.username : text(body.username, 40);
  ensure(username, 400, 'Enter a username.');
  await requireFreeUsername(username, me.user_id);
  await db.run('UPDATE users SET username = ?, street = ?, barangay = ?, city = ?, province = ?, zip_code = ?, age = ? WHERE user_id = ?', [
    username, text(body.street) || me.street, text(body.barangay, 80) || me.barangay, text(body.city, 80) || me.city,
    text(body.province, 80) || me.province, body.zipCode === undefined ? me.zip_code : readZipCode(body.zipCode),
    body.age === undefined || body.age === '' ? me.age : readAge(body.age), me.user_id,
  ]);
  if (me.role === 'driver' && body.profilePicture) {
    await db.run('UPDATE drivers SET profile_picture = ? WHERE user_id = ?', [service.readProfilePicture(body.profilePicture), me.user_id]);
  }
  if (body.newPassword) {
    ensure(await bcrypt.compare(String(body.currentPassword || ''), me.password), 400, 'Your current password is incorrect.');
    const password = await bcrypt.hash(readNewPassword(body.newPassword, body.confirmPassword), 10);
    await db.run('UPDATE users SET password = ? WHERE user_id = ?', [password, me.user_id]);
    await db.run('DELETE FROM sessions WHERE user_id = ? AND token <> ?', [me.user_id, req.token]);
  }
  res.json(await userResponse(await db.findUser(me.user_id), true));
});



app.get('/api/notifications', signedIn, async (req, res) => {
  res.json(await db.all('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC', [req.user.user_id]));
});

app.patch('/api/notifications/read-all', signedIn, async (req, res) => {
  await db.run('UPDATE notifications SET is_read = 1 WHERE user_id = ?', [req.user.user_id]);
  res.json({ success: true });
});

app.patch('/api/notifications/:id/read', signedIn, async (req, res) => {
  const result = await db.run('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [req.params.id, req.user.user_id]);
  ensure(result.changes, 404, 'Notification not found.');
  res.json({ success: true });
});



async function findContact(me, otherId) {
  return service.requireRecord(await db.contactInfo(me, text(otherId, 60)), 'Conversation');
}

app.get('/api/messages/unread', rider, async (req, res) => {
  res.json(await db.get('SELECT COUNT(*) AS count FROM messages WHERE receiver_id = ? AND is_read = 0', [req.user.user_id]));
});

app.get('/api/conversations', rider, async (req, res) => {
  const conversations = [];
  for (const id of await db.conversationPartners(req.user.user_id)) {
    const contact = await db.contactInfo(req.user, id);
    if (contact) conversations.push({ ...contact, ...(await db.conversationSummary(req.user.user_id, id)) });
  }
  conversations.sort((a, b) => String(b.lastMessage?.createdAt || '').localeCompare(String(a.lastMessage?.createdAt || '')));
  res.json(conversations);
});

app.get('/api/conversations/:userId/messages', rider, async (req, res) => {
  const contact = await findContact(req.user, req.params.userId);
  res.json({ contact, messages: await db.readConversation(req.user.user_id, contact.userId, Number(req.query.after) || 0) });
});

app.post('/api/conversations/:userId/messages', rider, async (req, res) => {
  const contact = await findContact(req.user, req.params.userId);
  ensure(contact.canSend, 403, 'You can only message people you share a ride with.');
  const body = text(req.body?.body, 1001);
  ensure(body.length <= 1000, 400, 'Messages can be at most 1000 characters.');
  const image = service.readMessageImage(req.body?.image);
  ensure(body || image, 400, 'Write a message or attach a picture.');
  res.status(201).json(await db.saveMessage(req.user.user_id, contact.userId, contact.ride.rideId, body, image));
});



app.get('/api/services', (req, res) => res.json(service.listServices()));
app.get('/api/coverage', (req, res) => res.json(service.coverageGeoJson()));
app.get('/api/places', signedIn, async (req, res) => res.json({ places: await db.placeList() }));

app.post('/api/locate', signedIn, async (req, res) => {
  service.allowRouteCall(req.user.user_id);
  const { lat, lng } = readCoordinates(req.body, 'Choose a point on the map.');
  if (req.body.current && !service.findBarangay(lat, lng)) {
    return res.json({ lat, lng, inServiceArea: false, address: await service.addressAt({ lat, lng }) });
  }
  const point = service.validateServiceArea({ lat, lng });
  res.json({ ...point, inServiceArea: true, address: await service.addressAt(point) });
});

app.post('/api/fare', signedIn, async (req, res) => {
  service.allowRouteCall(req.user.user_id);
  res.json(await service.planTrip(req.body));
});

app.post('/api/maps/routes', signedIn, async (req, res) => {
  const segments = (Array.isArray(req.body.segments) ? req.body.segments.slice(0, 4) : [])
    .map((s) => ({ from: text(s?.from, 60), to: text(s?.to, 60) }))
    .filter((s) => s.from && s.to && s.from !== s.to);
  ensure(segments.length, 400, 'Send at least one ride segment.');
  service.allowRouteCall(req.user.user_id);
  res.json({ routes: await service.routesForSegments(segments, req.body.pickupPoint, req.body.destinationPoint) });
});

app.get('/api/tricycles/availability', signedIn, async (req, res) => {
  res.json({ available: (await db.countDrivers(['Available'])).count });
});



const pictureUpload = express.raw({ type: () => true, limit: '25mb' });

app.post('/api/images/profile', pictureUpload, async (req, res) => {
  res.json({ image: await service.preparePicture('profile', req.get('content-type'), req.body) });
});

app.post('/api/images/message', rider, pictureUpload, async (req, res) => {
  res.json({ image: await service.preparePicture('message', req.get('content-type'), req.body) });
});



app.get('/api/ride-statuses', (req, res) => res.json(service.historyStatuses()));

async function findOwnRide(req) {
  return service.requireRecord(await db.get('SELECT * FROM rides WHERE ride_id = ? AND passenger_id = ?', [req.params.rideId, req.user.user_id]), 'Ride');
}

app.post('/api/rides', passenger, async (req, res) => {
  const trip = await service.planTrip(req.body);
  const quoted = req.body.quotedTotal === undefined || Number(req.body.quotedTotal) === trip.totalFare;
  ensure(quoted, 409, 'The fare changed. Review the new fare before booking.');
  const rideId = randomUUID();
  await db.transaction(async () => {
    const active = await db.get(`SELECT 1 FROM rides WHERE passenger_id = ? AND status IN (${db.placeholders(ACTIVE_RIDE)})`, [
      req.user.user_id, ...ACTIVE_RIDE,
    ]);
    ensure(!active, 409, 'Finish or cancel your current ride before booking another.');
    await db.saveRide(rideId, req.user.user_id, trip);
    const first = await db.currentSegment(rideId);
    const driverId = await service.assignRandomDriver(first, [], text(req.body.driverId, 60) || null);
    await service.updateRideStatus(rideId);
    await db.notify(req.user.user_id, driverId
      ? `Ride requested. A ${first.service_label} driver was assigned for your first ride.`
      : `Booking saved: Pending Driver Assignment. It stays pending until a ${first.service_label} driver accepts it.`, rideId);
  });
  res.status(201).json(await db.findRide(rideId));
});

app.get('/api/rides/mine', passenger, async (req, res) => {
  res.json(await db.listRides('WHERE r.passenger_id = ? ORDER BY r.created_at DESC', [req.user.user_id]));
});

app.patch('/api/rides/:rideId/cancel', passenger, async (req, res) => {
  await db.transaction(async () => {
    const ride = await findOwnRide(req);
    ensure(ACTIVE_RIDE.includes(ride.status), 409, `A ${ride.status.toLowerCase()} ride cannot be cancelled.`);
    const onBoard = await db.get("SELECT 1 FROM ride_segments WHERE ride_id = ? AND status IN ('Picked Up', 'In Transit')", [ride.ride_id]);
    ensure(!onBoard, 409, 'You are already on board. Ask your driver to finish this ride.');
    await service.cancelRide(ride, 'Your ride was cancelled.');
  });
  res.json(await db.findRide(req.params.rideId));
});

app.patch('/api/rides/:rideId/change-driver', passenger, async (req, res) => {
  await db.transaction(async () => {
    const ride = await findOwnRide(req);
    const segment = await db.currentSegment(ride.ride_id);
    ensure(segment?.status === 'Assigned', 409, 'You can only change a driver who has not accepted yet.');
    const newDriver = await service.findAvailableDriver(segment, [segment.driver_id]);
    ensure(newDriver, 409, `No other ${segment.service_label} driver is available right now.`);
    await service.freeDriver(segment.driver_id);
    await db.notify(segment.driver_id, 'The passenger chose a different driver for a ride request.', ride.ride_id);
    await service.assignDriver(segment, newDriver);
    await db.notify(ride.passenger_id, 'A different driver was assigned. Your fare did not change.', ride.ride_id);
  });
  res.json(await db.findRide(req.params.rideId));
});

app.patch('/api/rides/:rideId/pay', passenger, async (req, res) => {
  const ride = await findOwnRide(req);
  ensure(ride.status !== 'Cancelled', 409, 'A cancelled ride cannot be paid.');
  if (ride.payment_status !== 'Paid (Simulated)') {
    await db.updateRecord('rides', 'ride_id', ride.ride_id, { payment_status: 'Paid (Simulated)' });
    await db.notify(ride.passenger_id, `Simulated payment recorded for your ${ride.destination} ride.`, ride.ride_id);
  }
  res.json(await db.findRide(ride.ride_id));
});

app.get('/api/rides/:rideId/driver-location', passenger, async (req, res) => {
  const ride = await findOwnRide(req);
  if (!ACTIVE_RIDE.includes(ride.status)) return res.json({ sharing: false, reason: `This ride is ${ride.status.toLowerCase()}.` });
  const g = await db.movingDriverLocation(ride.ride_id, MOVING_SEGMENT);
  if (!g) return res.json({ sharing: false, reason: 'Your driver will appear here after accepting the ride.' });
  if (g.location_lat === null || g.age_s === null || g.age_s > 120) {
    return res.json({ sharing: false, segmentSeq: g.seq, reason: "Waiting for your driver's phone to share its location." });
  }
  const location = { lat: g.location_lat, lng: g.location_lng };
  res.json({ sharing: true, segmentSeq: g.seq, segmentStatus: g.status, location, accuracy: g.location_accuracy, heading: g.location_heading, updatedSecondsAgo: g.age_s });
});




app.get('/api/driver/overview', driver, async (req, res) => {
  const id = req.user.user_id;
  const d = await db.findDriver(id);
  const pendingBookings = await service.pendingBookingsFor({ ...d, user_id: id });
  const requests = await db.listDriverSegments("WHERE g.driver_id = ? AND g.status = 'Assigned' ORDER BY g.updated_at", [id]);
  const moving = `WHERE g.driver_id = ? AND g.status IN (${db.placeholders(MOVING_SEGMENT)})`;
  const [current = null] = await db.listDriverSegments(moving, [id, ...MOVING_SEGMENT]);
  const { completedToday, cancelledToday, daily, weekly, monthly, completedRides, allTime } = await db.driverEarnings(id);
  res.json({
    profile: await userResponse(req.user), status: d.status, requests, pendingBookings, current,
    summary: { completedToday, pendingRequests: requests.length + pendingBookings.length, earningsToday: daily, cancelledToday },
    earnings: { daily, weekly, monthly, completedRides, allTime },
  });
});

app.get('/api/driver/history', driver, async (req, res) => {
  const where = "WHERE g.driver_id = ? AND g.status IN ('Completed', 'Cancelled') ORDER BY g.updated_at DESC";
  res.json(await db.listDriverSegments(where, [req.user.user_id]));
});

app.patch('/api/driver/status', driver, async (req, res) => {
  const { status } = req.body;
  ensure(['Offline', 'Online', 'Available'].includes(status), 400, 'Choose Offline, Online or Available.');
  await db.transaction(async () => {
    ensure((await db.findDriver(req.user.user_id)).status !== 'Driving', 409, 'Finish or decline your current ride first.');
    await db.run('UPDATE drivers SET status = ? WHERE user_id = ?', [status, req.user.user_id]);
    if (status === 'Offline') await db.clearDriverLocation(req.user.user_id);
    if (status === 'Available') await service.offerWaitingSegment(req.user.user_id);
  });
  res.json({ status: (await db.findDriver(req.user.user_id)).status });
});

async function findSegment(segmentId, driverId = null) {
  const sql = `SELECT * FROM ride_segments WHERE segment_id = ? ${driverId ? 'AND driver_id = ?' : ''}`;
  return db.get(sql, driverId ? [segmentId, driverId] : [segmentId]);
}

function requireServedBooking(segment, driverRecord) {
  ensure(segment, 404, 'Booking not found.');
  ensure(service.servedServices(driverRecord.service_id).includes(segment.service_id), 403, 'This booking is for another tricycle service.');
}

app.post('/api/driver/segments/:id/accept', driver, async (req, res) => {
  await db.transaction(async () => {
    const segment = service.requireRecord(await findSegment(req.params.id, req.user.user_id), 'Ride request');
    const accepted = await db.run(
      "UPDATE ride_segments SET status = 'Accepted', updated_at = CURRENT_TIMESTAMP WHERE segment_id = ? AND driver_id = ? AND status = 'Assigned'",
      [segment.segment_id, req.user.user_id],
    );
    ensure(accepted.changes === 1, 409, 'This request is no longer waiting for you.');
    await service.updateRideStatus(segment.ride_id);
    await db.notifyPassenger(segment.ride_id, `Your driver accepted the ride from ${segment.from_place}.`);
  });
  res.json({ success: true });
});

app.post('/api/driver/segments/:id/claim', driver, async (req, res) => {
  await db.transaction(async () => {
    const me = await db.findDriver(req.user.user_id);
    ensure(me.status !== 'Driving', 409, 'Finish your current ride before accepting another.');
    ensure(['Online', 'Available'].includes(me.status), 409, 'Go Online or Available before accepting bookings.');
    const segment = await findSegment(req.params.id);
    requireServedBooking(segment, me);
    const ride = await db.get('SELECT status FROM rides WHERE ride_id = ?', [segment.ride_id]);
    ensure(ride && ride.status !== 'Cancelled', 409, 'This booking was cancelled.');
    ensure((await db.currentSegment(segment.ride_id))?.segment_id === segment.segment_id, 409, 'This booking is not ready for a driver yet.');
    const claimed = await db.run(
      `UPDATE ride_segments SET driver_id = ?, status = 'Accepted', updated_at = CURRENT_TIMESTAMP
       WHERE segment_id = ? AND status = 'Waiting' AND driver_id IS NULL`,
      [req.user.user_id, segment.segment_id],
    );
    ensure(claimed.changes === 1, 409, 'Another driver already took this booking.');
    await db.run("UPDATE drivers SET status = 'Driving' WHERE user_id = ?", [req.user.user_id]);
    await service.updateRideStatus(segment.ride_id);
    await db.notifyPassenger(segment.ride_id, `A ${segment.service_label} driver accepted your booking from ${segment.from_place}.`);
  });
  res.json({ success: true });
});

app.post('/api/driver/segments/:id/decline', driver, async (req, res) => {
  const me = req.user.user_id;
  const message = await db.transaction(async () => {
    const segment = service.requireRecord(await findSegment(req.params.id), 'Ride request');
    const decline = () => db.run('INSERT OR IGNORE INTO segment_declines (segment_id, driver_id) VALUES (?, ?)', [segment.segment_id, me]);
    if (segment.driver_id === me && segment.status === 'Assigned') {
      await decline();
      await service.freeDriver(me);
      const nextDriver = await service.assignRandomDriver(segment, [me]);
      await service.updateRideStatus(segment.ride_id);
      await db.notifyPassenger(segment.ride_id, nextDriver
        ? 'Your driver was unavailable, so another driver was assigned.'
        : `Your driver could not take the ride. Your booking is pending until another ${segment.service_label} driver accepts it.`);
      await service.offerWaitingSegment(me);
      return nextDriver ? 'Request rejected. It was passed to another driver.' : 'Request rejected. It is pending again for other drivers.';
    }
    ensure(!segment.driver_id || segment.driver_id === me, 403, 'This request belongs to another driver.');
    ensure(segment.status === 'Waiting' && !segment.driver_id, 409, 'Only new requests can be rejected.');
    requireServedBooking(segment, await db.findDriver(me));
    if ((await decline()).changes) {
      await db.notifyPassenger(segment.ride_id, `A ${segment.service_label} driver passed on your booking. It stays pending for other drivers.`);
    }
    return 'Booking rejected. You will not see it again; other drivers still can.';
  });
  res.json({ success: true, message });
});

const STEP_MESSAGES = {
  Arriving: () => 'Your driver is on the way to pick you up.',
  'Picked Up': () => 'You have been picked up. Enjoy your ride!',
  'In Transit': (segment) => `On the way to ${segment.to_place}.`,
  Completed: (segment) => `You arrived at ${segment.to_place}.`,
};

app.patch('/api/driver/segments/:id/status', driver, async (req, res) => {
  const next = req.body.status;
  await db.transaction(async () => {
    const segment = service.requireRecord(await findSegment(req.params.id, req.user.user_id), 'Ride request');
    const step = service.DRIVER_STEPS.indexOf(segment.status);
    ensure(step >= 0 && service.DRIVER_STEPS[step + 1] === next, 409, `This ride can't move from ${segment.status} to ${next}.`);
    const completedAt = next === 'Completed' ? db.now() : segment.completed_at;
    await db.updateRecord('ride_segments', 'segment_id', segment.segment_id, { status: next, completed_at: completedAt });
    await db.notifyPassenger(segment.ride_id, STEP_MESSAGES[next](segment));
    if (next === 'Completed') {
      await service.freeDriver(req.user.user_id);
      const following = await db.currentSegment(segment.ride_id);
      if (following) {
        const assigned = await service.assignRandomDriver(following);
        await db.notifyPassenger(segment.ride_id, assigned
          ? `Transfer: your ${following.service_label} driver for ${following.from_place} to ${following.to_place} is assigned.`
          : `Transfer: waiting for an available ${following.service_label} driver.`);
      }
      await service.offerWaitingSegment(req.user.user_id);
    }
    await service.updateRideStatus(segment.ride_id);
  });
  res.json({ success: true });
});

app.put('/api/driver/location', driver, async (req, res) => {
  const { lat, lng } = readCoordinates(req.body, 'Send a valid latitude and longitude.');
  ensure((await db.findDriver(req.user.user_id)).status !== 'Offline', 409, 'Go Online before sharing your location.');
  res.json(await service.saveDriverLocation(req.user.user_id, { lat, lng }, req.body));
});



app.get('/api/admin/stats', admin, async (req, res) => res.json(await db.adminStats()));
app.get('/api/admin/passengers', admin, async (req, res) => res.json(await db.listAccounts('passenger')));
app.get('/api/admin/drivers', admin, async (req, res) => res.json(await db.listAccounts('driver')));

app.patch('/api/admin/users/:userId/active', admin, async (req, res) => {
  const active = req.body.active ? 1 : 0;
  await db.transaction(async () => {
    const user = service.requireRecord(await db.findUser(req.params.userId), 'User');
    ensure(user.role !== 'admin', 400, 'The administrator account cannot be deactivated.');
    if (!active && user.role === 'driver') {
      const busy = await db.get(`SELECT 1 FROM ride_segments WHERE driver_id = ? AND status IN ('Assigned', ${db.placeholders(MOVING_SEGMENT)})`, [
        user.user_id, ...MOVING_SEGMENT,
      ]);
      ensure(!busy, 409, 'This driver has a ride in progress. Try again after it ends.');
      await db.run("UPDATE drivers SET status = 'Offline' WHERE user_id = ?", [user.user_id]);
      await db.clearDriverLocation(user.user_id);
    }
    await db.run('UPDATE users SET is_active = ? WHERE user_id = ?', [active, user.user_id]);
    if (!active) await db.run('DELETE FROM sessions WHERE user_id = ?', [user.user_id]);
  });
  res.json({ success: true });
});

app.get('/api/admin/rides', admin, async (req, res) => {
  const { status } = req.query;
  ensure(!status || [...ACTIVE_RIDE, 'Completed', 'Cancelled'].includes(status), 400, 'Invalid ride status.');
  res.json(await db.listRides(`${status ? 'WHERE r.status = ?' : ''} ORDER BY r.created_at DESC`, status ? [status] : []));
});

app.patch('/api/admin/rides/:rideId', admin, async (req, res) => {
  const { action, driverId } = req.body;
  await db.transaction(async () => {
    const ride = service.requireRecord(await db.get('SELECT * FROM rides WHERE ride_id = ?', [req.params.rideId]), 'Ride');
    ensure(ACTIVE_RIDE.includes(ride.status), 409, `This ride is already ${ride.status.toLowerCase()}.`);
    if (action === 'cancel') return service.cancelRide(ride, 'Your ride was cancelled by the administrator.');
    ensure(action === 'reassign', 400, 'Unknown action.');
    const segment = await db.currentSegment(ride.ride_id);
    ensure(['Waiting', 'Assigned'].includes(segment?.status), 409, 'Only a ride that has not been accepted yet can be reassigned.');
    const chosen = await db.get(
      `SELECT d.user_id FROM drivers d JOIN users u ON u.user_id = d.user_id
       WHERE d.user_id = ? AND d.service_id = ? AND d.status = 'Available' AND u.is_active = 1`,
      [driverId, segment.service_id],
    );
    ensure(chosen, 409, `Choose an available ${segment.service_label} driver.`);
    if (segment.driver_id) await service.freeDriver(segment.driver_id);
    await service.assignDriver(segment, chosen.user_id);
    await db.notify(ride.passenger_id, 'The administrator assigned a driver to your ride.', ride.ride_id);
    await service.updateRideStatus(ride.ride_id);
  });
  res.json(await db.findRide(req.params.rideId));
});

app.put('/api/admin/places/location', admin, async (req, res) => {
  const name = text(req.body.name, 60);
  ensure(await db.get('SELECT 1 FROM places WHERE name = ?', [name]), 404, 'Unknown place.');
  if (req.body.reset) {
    await db.savePlaceLocation(name, null);
    await service.refreshPlaceLocations();
  } else {
    const lat = Number(req.body.lat);
    const lng = Number(req.body.lng);
    ensure(service.findBarangay(lat, lng), 400, 'That point is outside Kalibo and Numancia.');
    await db.run("UPDATE places SET lat = ?, lng = ?, precise = 1, source = 'manual', located_at = CURRENT_TIMESTAMP WHERE name = ?", [lat, lng, name]);
  }
  res.json({ places: await db.placeList() });
});

app.post('/api/admin/places/refresh', admin, async (req, res) => {
  res.json({ ...(await service.refreshPlaceLocations(true)), places: await db.placeList() });
});

const CONFIGURATION_ROUTES = {
  services: [service.listServices, service.createTricycleService, service.updateTricycleService, service.deleteTricycleService],
  'fare-rules': [service.listFareRules, service.createFareRule, service.updateFareRule, service.deleteFareRule],
  barangays: [service.listBarangays, service.createBarangay, service.updateBarangay, service.deleteBarangay],
};

for (const [name, [list, create, update, remove]] of Object.entries(CONFIGURATION_ROUTES)) {
  app.get(`/api/admin/${name}`, admin, (req, res) => res.json(list()));
  app.post(`/api/admin/${name}`, admin, async (req, res) => res.status(201).json((await create(req.body), list())));
  app.put(`/api/admin/${name}/:id`, admin, async (req, res) => res.json((await update(req.params.id, req.body), list())));
  app.delete(`/api/admin/${name}/:id`, admin, async (req, res) => res.json((await remove(req.params.id), list())));
}
app.get('/api/admin/barangays/:id', admin, (req, res) => res.json(service.getBarangay(req.params.id)));



app.use((error, req, res, next) => {
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request body is not valid JSON.' });
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large.' });
  if (String(error.message).includes('UNIQUE')) return res.status(409).json({ error: 'That record already exists.' });
  console.error(error);
  res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
});

async function startServer() {
  await db.setUpDatabase();
  await service.loadConfiguration();
  for (const ride of await db.all(`SELECT ride_id FROM rides WHERE status IN (${db.placeholders(ACTIVE_RIDE)})`, ACTIVE_RIDE)) {
    await service.updateRideStatus(ride.ride_id);
  }
  const port = Number(process.env.PORT) || 3001;
  app.listen(port, () => console.log(`Sakay All API running on http://localhost:${port}`));
  service.refreshPlaceLocations()
    .then(({ notFound }) => notFound.length && console.log(`OpenStreetMap could not find: ${notFound.join(', ')}.`))
    .catch((error) => console.error('OpenStreetMap lookup failed:', error.message));
}

startServer().catch((error) => {
  console.error('Server startup failed:', error.message);
  process.exitCode = 1;
});
