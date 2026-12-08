import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import Loading from '../components/Loading';
import Notifications from '../components/Notifications';
import Vehicles, { DriverStatus } from '../components/Vehicles';
import MapView from '../components/MapView';
import BookingCard from '../components/BookingCard';
import DriverRequests from '../components/DriverRequests';
import Messages from '../components/Messages';
import useDriverLocation from '../components/useDriverLocation';
import DrivingHistory from './DrivingHistory';
import { pesos } from '../components/format';

const NEXT_STEP = {
  Accepted: ['Arriving', 'Mark as arriving', 'bi-geo'],
  Arriving: ['Picked Up', 'Passenger picked up', 'bi-person-check'],
  'Picked Up': ['In Transit', 'Start trip', 'bi-sign-turn-right'],
  'In Transit': ['Completed', 'Complete ride', 'bi-flag'],
};
const STEPS = ['Accepted', 'Arriving', 'Picked Up', 'In Transit', 'Completed'];

const pageTitles = {
  driver: ['Driver dashboard', 'Your requests, current ride and earnings.'],
  requests: ['Ride requests', 'Accept or reject rides assigned to you and pending bookings in your service.'],
  current: ['Current ride', 'Update the ride as you go.'],
  history: ['Driving history', 'Every completed and cancelled ride.'],
  messages: ['Messages', 'Chat with the passengers you drive.'],
  earnings: ['Earnings', 'Gross fares from completed rides.'],
  notifications: ['Notifications', 'Updates about your rides and account.'],
};

const STATUS_OPTIONS = [
  ['Offline', 'bi-moon', 'Not working'],
  ['Online', 'bi-wifi', 'Signed in, pick pending bookings yourself'],
  ['Available', 'bi-check-circle', 'Get ride requests automatically'],
];

function DriverDashboard({ apiRequest, user }) {
  const navigate = useNavigate();
  const [activePage, setActivePage] = useState('driver');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [overview, setOverview] = useState(null);
  const [history, setHistory] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [busy, setBusy] = useState('');
  const [messageCount, setMessageCount] = useState(0);
  const [messageContact, setMessageContact] = useState(null);

  const loadData = useCallback(
    async (showLoader = true) => {
      if (showLoader) setLoading(true);
      try {
        const [o, h, n, m] = await Promise.all([
          apiRequest('/driver/overview'),
          apiRequest('/driver/history'),
          apiRequest('/notifications'),
          apiRequest('/messages/unread'),
        ]);
        setOverview(o);
        setHistory(h);
        setNotifications(n);
        setMessageCount(m.count);
      } catch (requestError) {
        setError(requestError.message || 'Unable to load data. Make sure ngilo-api is running.');
      } finally {
        setLoading(false);
      }
    },
    [apiRequest],
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Check for new requests every 10 seconds.
  useEffect(() => {
    const timer = setInterval(() => loadData(false), 10000);
    return () => clearInterval(timer);
  }, [loadData]);

  const act = async (key, work, message) => {
    setBusy(key);
    setError('');
    try {
      await work();
      await loadData(false);
      if (message) setNotice(message);
      return true;
    } catch (requestError) {
      setError(requestError.message);
      return false;
    } finally {
      setBusy('');
    }
  };

  const setStatus = (status) =>
    act('status', () => apiRequest('/driver/status', { method: 'PATCH', body: { status } }), `You are now ${status}.`);
  const advance = (ride) => {
    const [next] = NEXT_STEP[ride.status];
    if (next === 'Completed' && !window.confirm('Mark this ride as completed?')) return;
    act(
      'advance',
      () => apiRequest(`/driver/segments/${ride.segmentId}/status`, { method: 'PATCH', body: { status: next } }),
      next === 'Completed' ? 'Ride completed. Nice work!' : `Status updated to ${next}.`,
    );
  };

  const handleNavigate = (page) => {
    if (page === 'profile') {
      navigate('/profile');
      return;
    }
    if (page === 'messages') setMessageContact(null);
    setActivePage(page);
    setSidebarOpen(false);
    setNotice('');
    setError('');
  };

  const openMessages = (userId) => {
    handleNavigate('messages');
    setMessageContact(userId);
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/logout', { method: 'POST' });
    } catch {
      /* offline: still sign out locally */
    }
    localStorage.removeItem('user');
    navigate('/login');
  };

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const [pageTitle, pageSubtitle] = pageTitles[activePage] || pageTitles.driver;
  const status = overview?.status || 'Offline';
  const profile = overview?.profile || user;

  const sharing = Boolean(overview) && status !== 'Offline';
  const { myLocation, locationState } = useDriverLocation(apiRequest, sharing);

  const locationNote = {
    idle: ['off', 'bi-geo', 'Location sharing is off while you are Offline.'],
    waiting: ['', 'bi-hourglass-split', 'Waiting for your location… allow location access when the browser asks.'],
    on: ['on', 'bi-broadcast', status === 'Available'
        ? 'Sharing your real location. Passengers booking in your service area can see where you are while you are Available.'
        : 'Sharing your real location. Passengers see it only during their active ride with you.'],
    denied: [
      'off',
      'bi-geo-alt',
      'Location permission is blocked. Allow it in your browser settings so passengers can see you.',
    ],
    unavailable: ['off', 'bi-exclamation-triangle', 'Your location is unavailable right now. Check GPS or Wi-Fi.'],
  }[locationState];

  const statusPanel = () => (
    <section className="content-card driver-status-card">
      <div className="section-heading compact">
        <div>
          <span className="eyebrow">DRIVER STATUS</span>
          <h2>{status === 'Driving' ? 'Currently driving' : status}</h2>
        </div>
        <DriverStatus status={status} />
      </div>
      {status === 'Driving' ? (
        <p className="text-muted mb-0">
          <i className="bi bi-truck-front" /> You have a ride in progress. Your status changes back to Available when
          you finish or decline it.
        </p>
      ) : (
        <div className="status-toggle" role="group" aria-label="Set your status">
          {STATUS_OPTIONS.map(([value, icon, hint]) => (
            <button
              key={value}
              type="button"
              className={status === value ? 'active' : ''}
              disabled={busy === 'status'}
              onClick={() => setStatus(value)}
            >
              <i className={`bi ${icon}`} />
              <strong>{value}</strong>
              <small>{hint}</small>
            </button>
          ))}
        </div>
      )}
      <p className={`location-share ${locationNote[0]}`}>
        <i className={`bi ${locationNote[1]}`} /> {locationNote[2]}
      </p>
    </section>
  );

  const requestsPanel = () => (
    <DriverRequests
      apiRequest={apiRequest}
      status={status}
      requests={overview?.requests}
      pendingBookings={overview?.pendingBookings}
      onChanged={() => loadData(false)}
      onAccepted={() => setActivePage('current')}
      onMessage={openMessages}
    />
  );

  const currentRide = (withMap = false) => {
    const ride = overview?.current;
    if (!ride) {
      return (
        <div className="empty-state">
          <span className="empty-icon">
            <i className="bi bi-geo-alt" />
          </span>
          <h3>No current ride</h3>
          <p>Accept a ride request to start.</p>
        </div>
      );
    }
    const step = STEPS.indexOf(ride.status);
    const [, label, icon] = NEXT_STEP[ride.status];
    return (
      <BookingCard request={ride} label="RIDE" className="ride-status-card">
        <div className="ride-progress" aria-label={`Ride status: ${ride.status}`}>
          {STEPS.map((name, index) => (
            <div key={name} className={`${index <= step ? 'reached' : ''} ${index === step ? 'current' : ''}`}>
              <span>{index < step ? <i className="bi bi-check" /> : index + 1}</span>
              <small>{name}</small>
            </div>
          ))}
        </div>
        <div className="ride-actions">
          <button className="btn btn-outline-navy" type="button" onClick={() => openMessages(ride.passengerId)}>
            <i className="bi bi-chat-dots" /> Message passenger
          </button>
          <button
            className="btn btn-gold btn-lg"
            type="button"
            disabled={busy === 'advance'}
            onClick={() => advance(ride)}
          >
            <i className={`bi ${icon}`} /> {busy === 'advance' ? 'Updating…' : label}
          </button>
        </div>
        {withMap && (
          <MapView
            apiRequest={apiRequest}
            eyebrow="YOUR ROUTE"
            title={`${ride.from} → ${ride.to}`}
            pickup={ride.from}
            destination={ride.to}
            segments={[
              { from: ride.from, to: ride.to, serviceName: ride.serviceName, serviceColor: ride.serviceColor },
            ]}
            pickupPoint={ride.pickupPoint}
            destinationPoint={ride.destinationPoint}
            selfLocation={myLocation}
            note={
              ride.finalDestination !== ride.to
                ? `Passenger transfers at ${ride.to} and continues to ${ride.finalDestination}.`
                : 'Blue marker is your real location.'
            }
          />
        )}
      </BookingCard>
    );
  };

  const earnings = () => {
    const e = overview?.earnings || {};
    return (
      <section className="content-card">
        <div className="section-heading compact">
          <div>
            <span className="eyebrow">EARNINGS SUMMARY</span>
            <h2>Gross fares</h2>
            <p>Completed rides only. No deductions are applied.</p>
          </div>
        </div>
        <div className="breakdown-list">
          <div>
            <span>Today</span>
            <strong>{pesos(e.daily)}</strong>
          </div>
          <div>
            <span>This week</span>
            <strong>{pesos(e.weekly)}</strong>
          </div>
          <div>
            <span>This month</span>
            <strong>{pesos(e.monthly)}</strong>
          </div>
          <div>
            <span>Completed rides (all time)</span>
            <strong>{e.completedRides ?? 0}</strong>
          </div>
        </div>
      </section>
    );
  };

  const serviceInfo = () => (
    <section className="content-card">
      <div className="section-heading compact">
        <div>
          <span className="eyebrow">YOUR TRICYCLE</span>
          <h2>Service information</h2>
        </div>
      </div>
      <div className="driver-service">
        {profile.profilePicture ? (
          <img src={profile.profilePicture} alt="Your profile" className="driver-photo" />
        ) : (
          <span className="driver-photo placeholder">
            <i className="bi bi-person" />
          </span>
        )}
        <div>
          <strong className="d-block fs-4">{profile.plateNumber}</strong>
          <Vehicles name={profile.serviceName} color={profile.serviceColor} />
          <div className="mt-2">
            <DriverStatus status={status} />
          </div>
        </div>
      </div>
    </section>
  );

  const dashboard = () => {
    const s = overview?.summary || {};
    return (
      <>
        <section className="welcome-banner">
          <div>
            <span className="eyebrow">DRIVER WORKSPACE</span>
            <h2>Good Day, {profile.firstName || user.fullName}!</h2>
            <p>
              You&apos;re ready to serve passengers around Kalibo and Numancia. Check your ride requests and start your
              next journey.
            </p>
          </div>
          <div className="welcome-illustration" aria-hidden="true">
            <i className="bi bi-truck-front" />
            <span>{profile.plateNumber}</span>
          </div>
        </section>
        <section className="stat-grid admin-stats">
          {[
            ["Today's completed rides", s.completedToday, 'bi-check2-circle', 'green'],
            ['Pending ride requests', s.pendingRequests, 'bi-inbox', 'gold'],
            ["Today's earnings", pesos(s.earningsToday), 'bi-cash-stack', 'navy'],
            ['Cancelled rides today', s.cancelledToday, 'bi-x-circle', 'navy'],
          ].map(([label, value, icon, color]) => (
            <div className="stat-card" key={label}>
              <span className={`stat-icon ${color}`}>
                <i className={`bi ${icon}`} />
              </span>
              <div>
                <strong>{value ?? 0}</strong>
                <span>{label}</span>
              </div>
            </div>
          ))}
        </section>
        {statusPanel()}
        {requestsPanel()}
        <section className="content-card current-ride-section">
          <div className="section-heading compact">
            <div>
              <span className="eyebrow">CURRENT RIDE</span>
              <h2>On the road</h2>
            </div>
          </div>
          {currentRide()}
        </section>
        <div className="dashboard-grid">
          {earnings()}
          {serviceInfo()}
        </div>
      </>
    );
  };

  const renderContent = () => {
    if (activePage === 'requests')
      return (
        <>
          {statusPanel()}
          {requestsPanel()}
        </>
      );
    if (activePage === 'current')
      return (
        <>
          {statusPanel()}
          {currentRide(true)}
        </>
      );
    if (activePage === 'history') return <DrivingHistory history={history} />;
    if (activePage === 'earnings')
      return (
        <div className="dashboard-grid">
          {earnings()}
          {serviceInfo()}
        </div>
      );
    if (activePage === 'messages')
      return <Messages apiRequest={apiRequest} user={user} contactId={messageContact} onUnreadChange={setMessageCount} />;
    if (activePage === 'notifications')
      return (
        <Notifications
          apiRequest={apiRequest}
          notifications={notifications}
          setNotifications={setNotifications}
          onError={setError}
        />
      );
    return dashboard();
  };

  return (
    <div className="app-shell">
      <Sidebar
        role="driver"
        activePage={activePage}
        onNavigate={handleNavigate}
        onLogout={handleLogout}
        unreadCount={unreadCount}
        messageCount={messageCount}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />
      {sidebarOpen && (
        <button
          className="sidebar-overlay"
          type="button"
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <main className="app-main">
        <header className="app-topbar">
          <button
            className="mobile-menu"
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open navigation"
          >
            <i className="bi bi-list" />
          </button>
          <div>
            <h1>{pageTitle}</h1>
            <p>{pageSubtitle}</p>
          </div>
          <div className="topbar-actions">
            <button className="refresh-button" type="button" onClick={() => loadData(false)} aria-label="Refresh data">
              <i className="bi bi-arrow-clockwise" />
            </button>
            <button
              className="topbar-bell"
              type="button"
              onClick={() => handleNavigate('notifications')}
              aria-label={`${unreadCount} unread notifications`}
            >
              <i className="bi bi-bell" />
              {unreadCount > 0 && <span>{unreadCount}</span>}
            </button>
            <button className="user-chip" type="button" onClick={() => navigate('/profile')}>
              <span>{user.fullName?.charAt(0).toUpperCase()}</span>
              <div>
                <strong>{user.fullName}</strong>
                <small>{profile.plateNumber || 'Driver'}</small>
              </div>
            </button>
          </div>
        </header>
        <div className="app-content">
          {error && (
            <div className="alert alert-danger alert-dismissible" role="alert">
              <i className="bi bi-exclamation-circle" /> {error}
              <button type="button" className="btn-close" onClick={() => setError('')} aria-label="Close" />
            </div>
          )}
          {notice && (
            <div className="alert alert-success alert-dismissible" role="status">
              <i className="bi bi-check-circle" /> {notice}
              <button type="button" className="btn-close" onClick={() => setNotice('')} aria-label="Close" />
            </div>
          )}
          {loading ? <Loading label="Loading your dashboard…" /> : renderContent()}
        </div>
        <footer className="app-footer">Sakay All · All Rights Reserved 2026</footer>
      </main>
    </div>
  );
}

export default DriverDashboard;
