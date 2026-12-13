import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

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
          <button key={link.id} type="button" className={activePage === link.id ? 'active' : ''} onClick={() => onNavigate(link.id)}>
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

// DASHBOARD FRAME (moved from components/DashboardLayout.jsx)

// Session storage key for the pickup and destination chosen on the booking map.
export const BOOKING_POINTS_KEY = 'sakay-booking-points';

// Shared page frame for the passenger, driver and administrator dashboards: sidebar, top bar,
// success/error alerts, loading state and footer. Each dashboard supplies its own pages as children.
function DashboardLayout({
  apiRequest,
  user,
  role,
  activePage,
  onNavigate,
  title,
  subtitle,
  chipLabel,
  unreadCount = 0,
  messageCount = 0,
  showBell = true,
  onRefresh,
  error,
  onClearError,
  notice,
  onClearNotice,
  loading,
  loadingLabel,
  children,
}) {
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const handleNavigate = (page) => {
    setSidebarOpen(false);
    if (page === 'profile') {
      navigate('/profile');
      return;
    }
    onNavigate(page);
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/logout', { method: 'POST' });
    } catch {
      // Local sign-out still proceeds if the API is already offline.
    } finally {
      localStorage.removeItem('user');
      sessionStorage.removeItem(BOOKING_POINTS_KEY);
      navigate('/login');
    }
  };

  return (
    <div className="app-shell">
      <Sidebar
        role={role}
        activePage={activePage}
        onNavigate={handleNavigate}
        onLogout={handleLogout}
        unreadCount={unreadCount}
        messageCount={messageCount}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />
      {sidebarOpen && (
        <button className="sidebar-overlay" type="button" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />
      )}
      <main className="app-main">
        <header className="app-topbar">
          <button className="mobile-menu" type="button" onClick={() => setSidebarOpen(true)} aria-label="Open navigation">
            <i className="bi bi-list" />
          </button>
          <div>
            <h1>{title}</h1>
            <p>{subtitle}</p>
          </div>
          <div className="topbar-actions">
            <button className="refresh-button" type="button" onClick={onRefresh} aria-label="Refresh data">
              <i className="bi bi-arrow-clockwise" />
            </button>
            {showBell && (
              <button
                className="topbar-bell"
                type="button"
                onClick={() => handleNavigate('notifications')}
                aria-label={`${unreadCount} unread notifications`}
              >
                <i className="bi bi-bell" />
                {unreadCount > 0 && <span>{unreadCount}</span>}
              </button>
            )}
            <button className="user-chip" type="button" onClick={() => navigate('/profile')}>
              <span>{user.fullName?.charAt(0).toUpperCase()}</span>
              <div>
                <strong>{user.fullName}</strong>
                <small>{chipLabel}</small>
              </div>
            </button>
          </div>
        </header>

        <div className="app-content">
          {error && (
            <div className="alert alert-danger alert-dismissible" role="alert">
              <i className="bi bi-exclamation-circle" /> {error}
              <button type="button" className="btn-close" onClick={onClearError} aria-label="Close" />
            </div>
          )}
          {notice && (
            <div className="alert alert-success alert-dismissible" role="status">
              <i className="bi bi-check-circle" /> {notice}
              <button type="button" className="btn-close" onClick={onClearNotice} aria-label="Close" />
            </div>
          )}
          {loading ? (
            <div className="loading-state" role="status">
              <span className="spinner-border" aria-hidden="true" />
              <span>{loadingLabel}</span>
            </div>
          ) : (
            children
          )}
        </div>
        <footer className="app-footer">Sakay All · All Rights Reserved 2026</footer>
      </main>
    </div>
  );
}

// Small shared pieces used by the pages (section titles, empty messages, table headers).
export function SectionHeading({ eyebrow, title, text, compact, children }) {
  return (
    <div className={`section-heading${compact ? ' compact' : ''}`}>
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h2>{title}</h2>
        {text && <p>{text}</p>}
      </div>
      {children}
    </div>
  );
}

export function EmptyState({ icon, title, text, children }) {
  return (
    <div className="empty-state">
      {icon && (
        <span className="empty-icon">
          <i className={`bi ${icon}`} />
        </span>
      )}
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}

export function TableHead({ columns }) {
  return (
    <thead>
      <tr>
        {columns.map((column, index) => (
          <th key={index}>{column}</th>
        ))}
      </tr>
    </thead>
  );
}

export default DashboardLayout;
