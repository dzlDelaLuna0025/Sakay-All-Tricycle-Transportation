import React from 'react';
import BookingCard from './BookingCard';
import { FareSummary } from './FareCalculator';
import Vehicles from './Vehicles';

const rideSteps = ['Pending', 'Assigned', 'Accepted', 'In Progress', 'Completed'];
const stepLabels = { Pending: 'Pending Driver Assignment', Assigned: 'Driver Assigned' };
const segmentSteps = ['Assigned', 'Accepted', 'Arriving', 'Picked Up', 'In Transit', 'Completed'];
const activeStatuses = ['Pending', 'Accepted', 'Assigned', 'In Progress'];

function SegmentList({ segments, rideId, onChangeDriver, onMessage, actionLoading }) {
  const currentIndex = segments.findIndex((s) => !['Completed', 'Cancelled'].includes(s.status));
  return (
    <div className="segment-list">
      {segments.map((segment, index) => {
        const isCurrent = index === currentIndex;
        const step = segmentSteps.indexOf(segment.status);
        return (
          <div key={segment.segmentId} className={`segment-row ${isCurrent ? 'current' : ''}`}>
            <div className="segment-row-top">
              <Vehicles name={segment.serviceName} color={segment.serviceColor} small />
              <span className={`status-badge ${segment.statusClass}`}>{segment.statusLabel}</span>
            </div>
            <p className="segment-route">
              {segment.from} <i className="bi bi-arrow-right" /> {segment.to}
            </p>
            <div className="segment-driver">
              {segment.driverPicture ? (
                <img src={segment.driverPicture} alt="" className="driver-thumb" />
              ) : (
                <span className="driver-thumb placeholder">
                  <i className="bi bi-person" />
                </span>
              )}
              <div>
                <strong>
                  {segment.driverName ||
                    (segment.status === 'Waiting' ? 'No driver yet. Any eligible driver can accept it.' : 'Not yet assigned')}
                </strong>
                <small>{segment.plateNumber ? `Plate ${segment.plateNumber}` : 'No plate yet'}</small>
              </div>
              <div className="segment-actions">
                {segment.driverId && onMessage && (
                  <button type="button" className="btn btn-outline-navy btn-sm" onClick={() => onMessage(segment.driverId)}>
                    <i className="bi bi-chat-dots" /> Message
                  </button>
                )}
                {isCurrent && segment.status === 'Assigned' && onChangeDriver && (
                  <button
                    type="button"
                    className="btn btn-outline-navy btn-sm"
                    disabled={actionLoading === `driver-${rideId}`}
                    onClick={() => onChangeDriver(rideId)}
                  >
                    <i className="bi bi-arrow-repeat" />{' '}
                    {actionLoading === `driver-${rideId}` ? 'Changing…' : 'Change driver'}
                  </button>
                )}
              </div>
            </div>
            {isCurrent && step >= 0 && (
              <div className="mini-progress" aria-label={`Ride ${index + 1} status: ${segment.status}`}>
                {segmentSteps.map((name, i) => (
                  <span key={name} className={i <= step ? 'reached' : ''} title={name} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function RideProgress({ status }) {
  if (status === 'Cancelled') {
    return (
      <div className="cancelled-note">
        <i className="bi bi-x-circle" /> This ride was cancelled.
      </div>
    );
  }
  const currentStep = rideSteps.indexOf(status);
  return (
    <div className="ride-progress" aria-label={`Ride status: ${status}`}>
      {rideSteps.map((step, index) => (
        <div key={step} className={`${index <= currentStep ? 'reached' : ''} ${index === currentStep ? 'current' : ''}`}>
          <span>{index < currentStep || status === 'Completed' ? <i className="bi bi-check" /> : index + 1}</span>
          <small>{stepLabels[step] || step}</small>
        </div>
      ))}
    </div>
  );
}

function Ride({ ride, onCancel, onPay, onChangeDriver, onMessage, actionLoading }) {
  if (!ride) {
    return (
      <div className="empty-state">
        <span className="empty-icon">
          <i className="bi bi-signpost-split" />
        </span>
        <h3>No current ride</h3>
        <p>Your next ride request and its live status will appear here.</p>
      </div>
    );
  }

  const segments = ride.segments || [];
  const onboard = segments.some((s) => ['Picked Up', 'In Transit'].includes(s.status));
  const canCancel = activeStatuses.includes(ride.status) && !onboard;
  const canPay = onPay && ride.payment_status !== 'Paid (Simulated)' && ride.status !== 'Cancelled';

  return (
    <div className="ride-merged">
      <BookingCard ride={ride} label="RIDE" showPassenger={false} className="ride-status-card">
        {ride.status === 'Pending' && (
          <div className="no-driver-note" role="status">
            <i className="bi bi-hourglass-split" />
            <p className="mb-0">
              Your booking is saved. It stays pending until a driver of this service accepts it. No driver has accepted
              yet.
            </p>
          </div>
        )}
        <RideProgress status={ride.status} />

        {segments.length > 0 && (
          <>
            <h4 className="segment-heading">Tricycle services for this trip</h4>
            <SegmentList
              segments={segments}
              rideId={ride.ride_id}
              onChangeDriver={ride.status !== 'Cancelled' ? onChangeDriver : null}
              onMessage={onMessage}
              actionLoading={actionLoading}
            />
          </>
        )}

        {(canPay || (onCancel && canCancel)) && (
          <div className="ride-actions">
            {canPay && (
              <button
                className="btn btn-gold"
                type="button"
                disabled={actionLoading === `pay-${ride.ride_id}`}
                onClick={() => onPay(ride.ride_id)}
              >
                <i className="bi bi-wallet2" />{' '}
                {actionLoading === `pay-${ride.ride_id}` ? 'Recording…' : 'Simulate payment'}
              </button>
            )}
            {onCancel && canCancel && (
              <button
                className="btn btn-outline-danger"
                type="button"
                disabled={actionLoading === `cancel-${ride.ride_id}`}
                onClick={() => onCancel(ride.ride_id)}
              >
                <i className="bi bi-x-circle" />{' '}
                {actionLoading === `cancel-${ride.ride_id}` ? 'Cancelling…' : 'Cancel ride'}
              </button>
            )}
          </div>
        )}
      </BookingCard>

      <FareSummary
        segments={segments}
        farePerHeadText={ride.fare_per_head ? ride.fare_per_headText : ride.fareText}
        baseFareText={ride.baseFareText}
        passengers={ride.passengers || 1}
        additionalCharges={ride.additional_charges || 0}
        additionalChargesText={ride.additional_chargesText}
        totalText={ride.fareText}
        paymentStatus={ride.payment_status}
        legacy={segments.length === 0}
      />
    </div>
  );
}

export default Ride;
