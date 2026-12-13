import React, { useEffect, useState } from 'react';
import Vehicles, { DriverStatus } from './Vehicles';

const formatKm = (meters) => `${(meters / 1000).toFixed(1)} km`;
const formatMinutes = (seconds) => `${Math.max(1, Math.round(seconds / 60))} min`;

function AvailableDriver({ segments }) {
  const first = segments[0];
  if (!first) return null;
  const driver = first.driver;
  return (
    <div className="available-driver">
      <span className="eyebrow">AVAILABLE DRIVER</span>
      {driver ? (
        <div className="segment-driver">
          <span className="driver-thumb placeholder">
            <i className="bi bi-person" />
          </span>
          <div>
            <strong>{driver.name}</strong>
            <small className="d-flex flex-wrap gap-1 align-items-center">
              <Vehicles name={driver.serviceName} color={driver.serviceColor} small />
              <DriverStatus status={driver.status} />
            </small>
            <small>
              {driver.location
                ? 'Shown on the map at their current location.'
                : 'This driver has not shared their location yet.'}
              {first.availableDrivers > 1 ? ` ${first.availableDrivers - 1} more available.` : ''}
            </small>
          </div>
        </div>
      ) : (
        <div className="no-driver-note" role="status">
          <i className="bi bi-info-circle" />
          <div>
            <p className="mb-1">
              {first.onlineDrivers
                ? 'All drivers online in this service area are busy right now. You can still submit your booking. Your request will remain pending until a driver becomes available.'
                : 'No drivers are currently online in this service area. You can still submit your booking. Your request will remain pending until a driver becomes available.'}
            </p>
            <small>
              Service: <Vehicles name={first.serviceName} color={first.serviceColor} small /> · Status after booking:{' '}
              <strong>Pending Driver Assignment</strong>
            </small>
          </div>
        </div>
      )}
      {segments.length > 1 && (
        <small className="d-block text-muted mt-1">
          Drivers for your other rides are chosen when you reach them (
          {segments
            .slice(1)
            .map((s) => `${s.serviceName}: ${s.availableDrivers} available now`)
            .join(', ')}
          ).
        </small>
      )}
    </div>
  );
}

function TripDetails({ quote }) {
  const services = [...new Set(quote.segments.map((s) => s.serviceName))].join(', ');
  return (
    <>
      <dl className="fare-breakdown">
        <div>
          <dt>Pickup</dt>
          <dd>
            {quote.pickup.label}
            {quote.pickup.address && <small className="d-block text-muted">{quote.pickup.address}</small>}
          </dd>
        </div>
        <div>
          <dt>Destination</dt>
          <dd>
            {quote.destination.label}
            {quote.destination.address && <small className="d-block text-muted">{quote.destination.address}</small>}
          </dd>
        </div>
        <div>
          <dt>Assigned service</dt>
          <dd>{services}</dd>
        </div>
        <div>
          <dt>Pickup barangay</dt>
          <dd>
            {quote.pickup.barangay}, {quote.pickup.town}
          </dd>
        </div>
        <div>
          <dt>Destination barangay</dt>
          <dd>
            {quote.destination.barangay}, {quote.destination.town}
          </dd>
        </div>
        <div>
          <dt>Municipality</dt>
          <dd>
            {quote.pickup.town === quote.destination.town
              ? quote.pickup.town
              : `${quote.pickup.town} → ${quote.destination.town}`}
          </dd>
        </div>
        <div>
          <dt>Road distance</dt>
          <dd>{quote.distanceMeters != null ? formatKm(quote.distanceMeters) : 'Not available'}</dd>
        </div>
        <div>
          <dt>Estimated travel time</dt>
          <dd>{quote.durationSeconds != null ? formatMinutes(quote.durationSeconds) : 'Not available'}</dd>
        </div>
      </dl>
      <AvailableDriver segments={quote.segments} />
      {quote.routeError && (
        <p className="fare-note">
          <i className="bi bi-info-circle" /> The road route could not be loaded ({quote.routeError}). The fare does not
          depend on distance, so it is still correct.
        </p>
      )}
    </>
  );
}

export function FareSummary({
  segments, farePerHeadText, baseFareText, passengers, additionalCharges = 0, additionalChargesText, totalText, paymentStatus, legacy, children,
}) {
  return (
    <div className="fare-card">
      <div className="fare-heading">
        <div>
          <span className="eyebrow">FARE COMPUTATION</span>
          <h3>{totalText}</h3>
        </div>
        {paymentStatus && (
          <span className={`payment-pill ${paymentStatus === 'Paid (Simulated)' ? 'paid' : ''}`}>{paymentStatus}</span>
        )}
      </div>

      {segments.length > 0 && (
        <ol className="fare-segments">
          {segments.map((segment, index) => (
            <li key={`${segment.serviceName}-${index}`}>
              <span className="segment-number">Ride {index + 1}</span>
              <div>
                <Vehicles name={segment.serviceName} color={segment.serviceColor || segment.color} small />
                <small>
                  {segment.from} <i className="bi bi-arrow-right" /> {segment.to}
                </small>
              </div>
              <strong>{segment.farePerHeadText}</strong>
            </li>
          ))}
        </ol>
      )}

      {children}

      <dl className="fare-breakdown fare-calculation">
        <div>
          <dt>Fare per passenger</dt>
          <dd>
            {farePerHeadText}
            {segments.length > 1 && (
              <small className="d-block text-muted">{segments.map((s) => s.farePerHeadText).join(' + ')}</small>
            )}
          </dd>
        </div>
        <div>
          <dt>Number of tricycle transfers</dt>
          <dd>{Math.max(segments.length - 1, 0)}</dd>
        </div>
        <div>
          <dt>Number of passengers</dt>
          <dd>{passengers}</dd>
        </div>
        <div className="fare-line">
          <dt>Base fare</dt>
          <dd>
            {baseFareText}
            <small className="d-block text-muted">
              {farePerHeadText} × {passengers}
            </small>
          </dd>
        </div>
        <div className="fare-line">
          <dt>Additional charges</dt>
          <dd>
            {additionalChargesText || '₱0.00'}
            {!additionalCharges && <small className="d-block text-muted">None in the Sakay All fare rules</small>}
          </dd>
        </div>
        <div className="fare-total">
          <dt>Total fare</dt>
          <dd>{totalText}</dd>
        </div>
      </dl>
      <p className="fare-disclaimer">
        {legacy
          ? 'This ride was booked before the per-service fare rules, so it has no ride-by-ride breakdown.'
          : 'Fares are per passenger, per tricycle ride. Payment is simulated; no real transaction occurs.'}
      </p>
    </div>
  );
}

function FareCalculator({ apiRequest, tripBody, quote, onQuote, hint }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    if (!tripBody) {
      setLoading(false);
      return undefined;
    }
    let ignore = false;
    setLoading(true);
    apiRequest('/fare', { method: 'POST', body: tripBody })
      .then((data) => {
        if (!ignore) onQuote(data);
      })
      .catch((requestError) => {
        if (!ignore) setError(requestError.message);
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
      onQuote(null);
    };
  }, [apiRequest, tripBody, onQuote]);

  if (quote) {
    return (
      <FareSummary
        segments={quote.segments}
        farePerHeadText={quote.farePerHeadText}
        baseFareText={quote.baseFareText}
        passengers={quote.passengers}
        additionalCharges={quote.additionalCharges}
        additionalChargesText={quote.additionalChargesText}
        totalText={quote.totalFareText}
      >
        <TripDetails quote={quote} />
      </FareSummary>
    );
  }
  if (loading) {
    return (
      <div className="loading-state" role="status">
        <span className="spinner-border" aria-hidden="true" />
        <span>Calculating fare…</span>
      </div>
    );
  }
  return (
    <div className={`fare-card fare-empty ${error ? 'fare-failed' : ''}`}>
      <i className={`bi ${error ? 'bi-exclamation-circle' : 'bi-receipt'}`} />
      <p>{error ? `The fare can't be calculated: ${error}` : hint}</p>
    </div>
  );
}

export default FareCalculator;
