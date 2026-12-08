import React from 'react';
import Vehicles from './Vehicles';
import { formatRideDate, pesos, shortId, statusClass, statusLabel } from './format';

function uniqueServices(segments) {
  const seen = new Map();
  segments.forEach((s) => seen.set(s.serviceName, s.serviceColor || s.color));
  return [...seen].map(([name, color]) => ({ name, color }));
}

function fromRide(ride) {
  const segments = ride.segments || [];
  const assigned = segments.filter((s) => s.driverName);
  const drivers = segments.length
    ? assigned.map((s) => ({ name: s.driverName, plate: s.plateNumber }))
    : ride.driver_name
      ? [{ name: ride.driver_name, plate: ride.plate_number }]
      : [];
  return {
    id: ride.ride_id,
    status: ride.status,
    passenger: ride.passenger_name,
    passengerDetail: ride.passenger_username ? `@${ride.passenger_username}` : '',
    drivers,
    noDriverText: ride.status === 'Cancelled' ? 'None' : 'Not yet assigned',
    services: uniqueServices(segments),
    pickup: ride.pickup,
    pickupAddress: ride.pickup_address,
    destination: ride.destination,
    destinationAddress: ride.destination_address,
    stops: segments.slice(0, -1).map((s) => s.to),
    fare: ride.fare,
    farePerHead: ride.fare_per_head || ride.fare,
    passengers: ride.passengers || 1,
    bookedAt: ride.created_at,
    paymentStatus: ride.payment_status,
  };
}

function fromRequest(request) {
  const notes = [];
  if (request.segmentCount > 1) notes.push(`Ride ${request.seq} of ${request.segmentCount} of this trip`);
  if (request.tripPickup && request.tripPickup !== request.from) notes.push(`Trip started at ${request.tripPickup}`);
  if (request.finalDestination && request.finalDestination !== request.to)
    notes.push(`Passenger continues to ${request.finalDestination}`);
  return {
    id: request.rideId,
    status: request.status,
    passenger: request.passengerName,
    passengerDetail: `${request.passengers} ${request.passengers === 1 ? 'passenger' : 'passengers'}`,
    drivers: null,
    services: [{ name: request.serviceName, color: request.serviceColor }],
    pickup: request.from,
    destination: request.to,
    stops: [],
    notes,
    fare: request.totalFare,
    farePerHead: request.farePerHead,
    passengers: request.passengers,
    bookedAt: request.requestedAt,
  };
}

function BookingCard({ ride, request, label = 'BOOKING', showPassenger = true, className = '', children }) {
  const booking = ride ? fromRide(ride) : fromRequest(request);
  return (
    <article className={`booking-card ${className}`}>
      <div className="ride-card-top booking-card-top">
        <div>
          <span className="eyebrow">
            {label} #{shortId(booking.id)}
          </span>
          <h3>
            {booking.pickup} <i className="bi bi-arrow-right" /> {booking.destination}
          </h3>
          <p>
            <i className="bi bi-calendar-event" /> {formatRideDate(booking.bookedAt)}
          </p>
        </div>
        <span className={`status-badge ${statusClass(booking.status)}`}>{statusLabel(booking.status)}</span>
      </div>

      {(booking.stops.length > 0 || booking.notes?.length > 0) && (
        <ul className="booking-stops">
          {booking.stops.map((stop) => (
            <li key={stop}>
              <i className="bi bi-signpost-split" /> Transfer stop: {stop}
            </li>
          ))}
          {booking.notes?.map((note) => (
            <li key={note}>
              <i className="bi bi-info-circle" /> {note}
            </li>
          ))}
        </ul>
      )}

      <div className="ride-detail-grid booking-details">
        <div>
          <span>Pickup</span>
          <strong>{booking.pickup}</strong>
          {booking.pickupAddress && <small>{booking.pickupAddress}</small>}
        </div>
        <div>
          <span>Destination</span>
          <strong>{booking.destination}</strong>
          {booking.destinationAddress && <small>{booking.destinationAddress}</small>}
        </div>
        {showPassenger && (
          <div>
            <span>Passenger</span>
            <strong>{booking.passenger}</strong>
            {booking.passengerDetail && <small>{booking.passengerDetail}</small>}
          </div>
        )}
        {booking.drivers && (
          <div>
            <span>Assigned driver</span>
            {booking.drivers.length ? (
              booking.drivers.map((d) => (
                <strong key={`${d.name}-${d.plate}`}>
                  {d.name}
                  {d.plate && <small>Plate {d.plate}</small>}
                </strong>
              ))
            ) : (
              <strong>{booking.noDriverText}</strong>
            )}
          </div>
        )}
        <div>
          <span>Tricycle service</span>
          <strong className="booking-services">
            {booking.services.length
              ? booking.services.map((s) => <Vehicles key={s.name} name={s.name} color={s.color} small />)
              : 'Not recorded'}
          </strong>
        </div>
        <div>
          <span>Estimated fare</span>
          <strong>{pesos(booking.fare)}</strong>
          <small>
            {pesos(booking.farePerHead)} × {booking.passengers}
            {booking.paymentStatus ? ` · ${booking.paymentStatus}` : ''}
          </small>
        </div>
      </div>
      {children}
    </article>
  );
}

export default BookingCard;
