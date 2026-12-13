import React from 'react';
import Vehicles from '../components/Vehicles';
import { SectionHeading, EmptyState, TableHead } from '../components/Sidebar';
function DrivingHistory({ history }) {
  return (
    <section className="content-card history-card">
      <SectionHeading eyebrow="YOUR TRIPS" title="Driving history" text="Completed and cancelled rides you were assigned to.">
        <span className="record-count">
          {history.length} {history.length === 1 ? 'record' : 'records'}
        </span>
      </SectionHeading>
      {history.length === 0 ? (
        <EmptyState icon="bi-clock-history" title="No trips yet" text="Set yourself to Available to start receiving ride requests." />
      ) : (
        <div className="table-responsive">
          <table className="table sakay-table">
            <TableHead columns={['Ride ID', 'Passenger', 'Route', 'Service', 'Date and time', 'Total fare', 'Status']} />
            <tbody>
              {history.map((h) => (
                <tr key={h.segmentId}>
                  <td>
                    <code>#{h.rideIdText}</code>
                  </td>
                  <td>{h.passengerName}</td>
                  <td>
                    <strong>{h.from}</strong>
                    <span className="table-route">{h.to}</span>
                  </td>
                  <td>
                    <Vehicles name={h.serviceName} color={h.serviceColor} small />
                  </td>
                  <td>{h.completedAt ? h.completedAtText : h.updatedAtText}</td>
                  <td>
                    {h.totalFareText}
                    <span className="table-route">
                      {h.passengers} × {h.farePerHeadText}
                    </span>
                  </td>
                  <td>
                    <span className={`status-badge ${h.statusClass}`}>{h.status}</span>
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
