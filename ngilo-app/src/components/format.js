// Shared display helpers for Sakay All.

export function formatRideDate(value) {
  if (!value) return 'Not available';
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export const pesos = (value) => `₱${Number(value || 0).toFixed(2)}`;


export const statusClass = (status = '') => `status-${status.toLowerCase().replace(/\s+/g, '-')}`;

// Wording shown to people. The saved status stays the same ('Pending', 'Waiting'), so old records keep working.
const STATUS_LABELS = {
  Pending: 'Pending Driver Assignment',
  Waiting: 'Waiting for Available Driver',
  Assigned: 'Driver Assigned',
};
export const statusLabel = (status = '') => STATUS_LABELS[status] || status;

export const shortId = (id = '') => id.slice(0, 8).toUpperCase();

export function roleHome(role) {
  if (role === 'admin') return '/admin';
  if (role === 'driver') return '/driver';
  return '/home';
}
