import React from 'react';

const passengerLinks = [
  { id: 'dashboard', label: 'Dashboard', icon: 'bi-grid-1x2' },
  { id: 'book', label: 'Book a tricycle', icon: 'bi-pin-map' },
  { id: 'rides', label: 'My rides', icon: 'bi-clock-history' },
  { id: 'messages', label: 'Messages', icon: 'bi-chat-dots' },
  { id: 'notifications', label: 'Notifications', icon: 'bi-bell' },
  { id: 'profile', label: 'Profile', icon: 'bi-person' },
];

const driverLinks = [
  { id: 'driver', label: 'Dashboard', icon: 'bi-speedometer2' },
  { id: 'requests', label: 'Ride requests', icon: 'bi-inbox' },
  { id: 'current', label: 'Current ride', icon: 'bi-geo-alt' },
  { id: 'history', label: 'Driving history', icon: 'bi-clock-history' },
  { id: 'messages', label: 'Messages', icon: 'bi-chat-dots' },
  { id: 'earnings', label: 'Earnings', icon: 'bi-cash-stack' },
  { id: 'notifications', label: 'Notifications', icon: 'bi-bell' },
  { id: 'profile', label: 'Profile', icon: 'bi-person' },
];

const adminLinks = [
  { id: 'admin', label: 'Overview', icon: 'bi-grid-1x2' },
  { id: 'requests', label: 'Ride monitoring', icon: 'bi-clipboard2-check' },
  { id: 'passengers', label: 'Passengers', icon: 'bi-people' },
  { id: 'tricycles', label: 'Drivers', icon: 'bi-truck-front' },
  { id: 'services', label: 'Tricycle services', icon: 'bi-signpost-split' },
  { id: 'profile', label: 'Profile', icon: 'bi-person' },
];

const workspaceLabel = {
  admin: 'Administrator workspace',
  driver: 'Driver workspace',
  passenger: 'Passenger workspace',
};

function Sidebar({ role, activePage, onNavigate, onLogout, unreadCount, messageCount = 0, isOpen, onClose }) {
  const links = role === 'admin' ? adminLinks : role === 'driver' ? driverLinks : passengerLinks;

  return (
    <aside className={`app-sidebar ${isOpen ? 'is-open' : ''}`}>
      <div className="sidebar-brand">
        <span className="brand-mark">
          <i className="bi bi-pin-map-fill" />
        </span>
        <div>
          <strong>SAKAY ALL</strong>
          <span>Your Ride, Your Way.</span>
        </div>
        <button className="sidebar-close" type="button" onClick={onClose} aria-label="Close navigation">
          <i className="bi bi-x-lg" />
        </button>
      </div>

      <div className="sidebar-role">
        <span className="role-dot" />
        {workspaceLabel[role] || workspaceLabel.passenger}
      </div>

      <nav className="sidebar-nav" aria-label="Main navigation">
        {links.map((link) => (
          <button
            key={link.id}
            type="button"
            className={activePage === link.id ? 'active' : ''}
            onClick={() => onNavigate(link.id)}
          >
            <i className={`bi ${link.icon}`} />
            <span>{link.label}</span>
            {link.id === 'notifications' && unreadCount > 0 && <span className="nav-count">{unreadCount}</span>}
            {link.id === 'messages' && messageCount > 0 && <span className="nav-count">{messageCount}</span>}
          </button>
        ))}
      </nav>

      <div className="sidebar-bottom">
        <div className="local-note">
          <i className="bi bi-check" />
          <span>All Rights Reserved 2026</span>
        </div>
        <button className="logout-button" type="button" onClick={onLogout}>
          <i className="bi bi-box-arrow-left" /> Sign out
        </button>
      </div>
    </aside>
  );
}

export default Sidebar;
