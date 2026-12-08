import React, { useMemo, useState } from 'react';
import BookingCard from '../components/BookingCard';
import { statusLabel } from '../components/format';

const STATUSES = ['Pending', 'Assigned', 'Accepted', 'In Progress', 'Completed', 'Cancelled'];

function RideHistory({ rides, onBook }) {
  const [filter, setFilter] = useState('');
  const shown = useMemo(() => (filter ? rides.filter((r) => r.status === filter) : rides), [rides, filter]);

  return (
    <section className="content-card history-card">
      <div className="section-heading">
        <div>
          <span className="eyebrow">SAVED RECORDS</span>
          <h2>Ride history</h2>
          <p>Completed and cancelled rides stay here.</p>
        </div>
        <div className="d-flex gap-2 align-items-center">
          <select
            className="form-select status-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label="Filter rides by status"
          >
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </select>
          <span className="record-count">
            {shown.length} {shown.length === 1 ? 'record' : 'records'}
          </span>
        </div>
      </div>

      {rides.length === 0 ? (
        <div className="empty-state">
          <span className="empty-icon">
            <i className="bi bi-clock-history" />
          </span>
          <h3>No ride history yet</h3>
          <p>Book your first tricycle to create a saved record.</p>
          {onBook && (
            <button className="btn btn-gold" type="button" onClick={onBook}>
              Book a tricycle
            </button>
          )}
        </div>
      ) : shown.length === 0 ? (
        <div className="empty-state">
          <h3>No {filter.toLowerCase()} rides</h3>
        </div>
      ) : (
        <div className="booking-list">
          {shown.map((ride) => (
            <BookingCard key={ride.ride_id} ride={ride} label="RIDE" showPassenger={false} />
          ))}
        </div>
      )}
    </section>
  );
}

export default RideHistory;
