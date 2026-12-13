import React, { useState } from 'react';
import BookingCard from './BookingCard';

function EmptyState({ icon, title, text }) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <i className={`bi ${icon}`} />
      </span>
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}

function DriverRequests({ apiRequest, status, requests = [], pendingBookings = [], onChanged, onAccepted, onMessage }) {
  const [busy, setBusy] = useState('');
  const [feedback, setFeedback] = useState(null);

  const act = async (key, path, success) => {
    setBusy(key);
    setFeedback(null);
    try {
      const result = await apiRequest(path, { method: 'POST' });
      await onChanged();
      setFeedback({ type: 'success', text: result?.message || success });
      return true;
    } catch (requestError) {
      setFeedback({ type: 'danger', text: requestError.message });
      await onChanged();
      return false;
    } finally {
      setBusy('');
    }
  };

  const accept = async (item, pending) => {
    const ok = await act(
      `accept-${item.segmentId}`,
      `/driver/segments/${item.segmentId}/${pending ? 'claim' : 'accept'}`,
      'Request accepted. Head to the pickup point.',
    );
    if (ok && onAccepted) onAccepted();
  };

  const reject = (item, pending) => {
    const question = pending
      ? 'Reject this booking? It stays pending for other drivers, and you will not see it again.'
      : 'Reject this ride request? It will be offered to another driver.';
    if (!window.confirm(question)) return;
    act(`reject-${item.segmentId}`, `/driver/segments/${item.segmentId}/decline`, 'Request rejected.');
  };

  const card = (item, pending) => (
    <BookingCard
      key={item.segmentId}
      request={item}
      label={pending ? 'BOOKING' : 'RIDE'}
      className={`driver-request ${pending ? 'pending-booking' : ''}`}
    >
      <div className="ride-actions">
        {onMessage && !pending && (
          <button className="btn btn-outline-navy" type="button" onClick={() => onMessage(item.passengerId)}>
            <i className="bi bi-chat-dots" /> Message
          </button>
        )}
        <button className="btn btn-outline-danger" type="button" disabled={Boolean(busy)} onClick={() => reject(item, pending)}>
          <i className="bi bi-x" /> {busy === `reject-${item.segmentId}` ? 'Rejecting…' : 'Reject request'}
        </button>
        <button className="btn btn-navy" type="button" disabled={Boolean(busy)} onClick={() => accept(item, pending)}>
          <i className="bi bi-check2" /> {busy === `accept-${item.segmentId}` ? 'Accepting…' : 'Accept request'}
        </button>
      </div>
    </BookingCard>
  );

  return (
    <section className="content-card driver-requests">
      <div className="section-heading compact">
        <div>
          <span className="eyebrow">INCOMING REQUESTS</span>
          <h2>Passenger bookings</h2>
          <p>Accept a request to take the ride, or reject it so it goes to another driver.</p>
        </div>
        <span className="record-count">{requests.length + pendingBookings.length} waiting</span>
      </div>

      {feedback && (
        <div className={`alert alert-${feedback.type} alert-dismissible`} role="status">
          <i className={`bi ${feedback.type === 'success' ? 'bi-check-circle' : 'bi-exclamation-circle'}`} />{' '}
          {feedback.text}
          <button type="button" className="btn-close" onClick={() => setFeedback(null)} aria-label="Close" />
        </div>
      )}

      <h3 className="request-group-title">Assigned to you</h3>
      {requests.length ? (
        <div className="request-cards">{requests.map((r) => card(r, false))}</div>
      ) : (
        <EmptyState
          icon="bi-inbox"
          title="No ride requests"
          text={
            status === 'Available'
              ? 'New requests for your service will show up here.'
              : status === 'Driving'
                ? 'Finish your current ride to receive new requests.'
                : 'Set your status to Available to receive requests automatically.'
          }
        />
      )}

      {status !== 'Driving' && (
        <>
          <h3 className="request-group-title">
            Pending bookings <small>Booked while no driver was free. The first driver to accept gets the ride.</small>
          </h3>
          {status === 'Offline' ? (
            <EmptyState
              icon="bi-moon"
              title="You are Offline"
              text="Go Online or Available to see pending bookings for your service."
            />
          ) : pendingBookings.length ? (
            <div className="request-cards">{pendingBookings.map((b) => card(b, true))}</div>
          ) : (
            <EmptyState
              icon="bi-inbox"
              title="No pending bookings"
              text="Bookings waiting for a driver in your service area will show up here."
            />
          )}
        </>
      )}
    </section>
  );
}

export default DriverRequests;
