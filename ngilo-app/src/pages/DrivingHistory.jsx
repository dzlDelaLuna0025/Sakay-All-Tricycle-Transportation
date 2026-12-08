import React from 'react';
import Vehicles from '../components/Vehicles';
import { formatRideDate, pesos, shortId, statusClass } from '../components/format';

// Driver Driving History. Passenger names arrive already masked from the API.
function DrivingHistory({ history }) {
  return (
    <section className="content-card history-card">
      <div className="section-heading">
        <div>
          <span className="eyebrow">YOUR TRIPS</span>
          <h2>Driving history</h2>
          <p>Completed and cancelled rides you were assigned to.</p>
        </div>
        <span className="record-count">
          {history.length} {history.length === 1 ? 'record' : 'records'}
        </span>
      </div>
      {history.length === 0 ? (
        <div className="empty-state">
          <span className="empty-icon">
            <i className="bi bi-clock-history" />
          </span>
          <h3>No trips yet</h3>
          <p>Set yourself to Available to start receiving ride requests.</p>
        </div>
      ) : (
        <div className="table-responsive">
          <table className="table sakay-table">
            <thead>
              <tr>
                <th>Ride ID</th>
                <th>Passenger</th>
                <th>Route</th>
                <th>Service</th>
                <th>Date and time</th>
                <th>Total fare</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.segmentId}>
                  <td>
                    <code>#{shortId(h.rideId)}</code>
                  </td>
                  <td>{h.passengerName}</td>
                  <td>
                    <strong>{h.from}</strong>
                    <span className="table-route">{h.to}</span>
                  </td>
                  <td>
                    <Vehicles name={h.serviceName} color={h.serviceColor} small />
                  </td>
                  <td>{formatRideDate(h.completedAt || h.updatedAt)}</td>
                  <td>
                    {pesos(h.totalFare)}
                    <span className="table-route">
                      {h.passengers} × {pesos(h.farePerHead)}
                    </span>
                  </td>
                  <td>
                    <span className={`status-badge ${statusClass(h.status)}`}>{h.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default DrivingHistory;
