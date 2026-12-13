import React, { useEffect, useMemo, useState } from 'react';
import BookingCard from '../components/BookingCard';
import { SectionHeading, EmptyState } from '../components/Sidebar';
function RideHistory({ apiRequest, rides, onBook }) {
  const [filter, setFilter] = useState('');
  const [statuses, setStatuses] = useState([]);
  useEffect(() => {
    apiRequest('/ride-statuses')
      .then(setStatuses)
      .catch(() => setStatuses([]));
  }, [apiRequest]);
  const shown = useMemo(() => (filter ? rides.filter((r) => r.status === filter) : rides), [rides, filter]);
  return (
    <section className="content-card history-card">
      <SectionHeading eyebrow="SAVED RECORDS" title="Ride history" text="Completed and cancelled rides stay here.">
        <div className="d-flex gap-2 align-items-center">
          <select
            className="form-select status-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label="Filter rides by status"
          >
            <option value="">All statuses</option>
            {statuses.map((s) => (
              <option key={s.status} value={s.status}>
                {s.statusLabel}
              </option>
            ))}
          </select>
          <span className="record-count">
            {shown.length} {shown.length === 1 ? 'record' : 'records'}
          </span>
        </div>
      </SectionHeading>
      {rides.length === 0 ? (
        <EmptyState icon="bi-clock-history" title="No ride history yet" text="Book your first tricycle to create a saved record.">
          {onBook && (
            <button className="btn btn-gold" type="button" onClick={onBook}>
              Book a tricycle
            </button>
          )}
        </EmptyState>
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
