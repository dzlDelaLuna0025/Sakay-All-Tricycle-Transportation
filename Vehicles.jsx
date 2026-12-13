import React from 'react';

const SERVICE_COLORS = {
  Violet: '#7B4FA0',
  Green: '#2E8B57',
  Orange: '#E07B24',
  Blue: '#2F6DB5',
};

// Services store a hex colour (#RRGGBB); older records may still hold a colour name.
export const colorHex = (color) => (/^#[0-9a-f]{6}$/i.test(color || '') ? color : SERVICE_COLORS[color] || '#789B8A');

const SIGNED_IN = ['Online', 'Available', 'Driving'];

const AVAILABILITY = {
  Available: ['Available', 'bi-check-circle-fill', 'Taking ride requests now'],
  Driving: ['Busy', 'bi-hourglass-split', 'Handling a ride right now'],
  Online: ['Unavailable', 'bi-dash-circle', 'Signed in but not taking automatic requests'],
  Offline: ['Unavailable', 'bi-dash-circle', 'Not working right now'],
};

export function driverAvailability(status) {
  const [label, icon, hint] = AVAILABILITY[status] || AVAILABILITY.Offline;
  return { online: SIGNED_IN.includes(status), label, icon, hint };
}

export function DriverStatus({ status, active = true }) {
  if (!active) {
    return (
      <span className="driver-states">
        <span className="driver-state deactivated">
          <i className="bi bi-slash-circle" /> Deactivated
        </span>
      </span>
    );
  }
  const { online, label, icon, hint } = driverAvailability(status);
  return (
    <span className="driver-states">
      <span className={`driver-state ${online ? 'online' : 'offline'}`}>
        <i className="bi bi-circle-fill" /> {online ? 'Online' : 'Offline'}
      </span>
      <span className={`driver-state ${label.toLowerCase()}`} title={hint}>
        <i className={`bi ${icon}`} /> {label}
      </span>
    </span>
  );
}

function Vehicles({ name, color, small = false }) {
  return (
    <span className={`service-badge ${small ? 'service-badge-sm' : ''}`} style={{ '--service-color': colorHex(color) }}>
      <span className="service-dot" aria-hidden="true" />
      {name}
    </span>
  );
}

export default Vehicles;
