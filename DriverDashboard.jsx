import { useCallback, useEffect, useState } from 'react';
import DashboardLayout, { SectionHeading, EmptyState } from '../components/Sidebar';
import Notifications from '../components/Notifications';
import Vehicles, { DriverStatus } from '../components/Vehicles';
import MapView from '../components/MapView';
import BookingCard from '../components/BookingCard';
import DriverRequests from '../components/DriverRequests';
import Messages from '../components/Messages';
import DrivingHistory from './DrivingHistory';
const RETRY_LOCATION_MS = 10000;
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
  const [activePage, setActivePage] = useState('driver');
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
    if (page === 'messages') setMessageContact(null);
    setActivePage(page);
    setNotice('');
    setError('');
  };
  const openMessages = (userId) => {
    handleNavigate('messages');
    setMessageContact(userId);
  };
  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const [pageTitle, pageSubtitle] = pageTitles[activePage] || pageTitles.driver;
  const status = overview?.status || 'Offline';
  const profile = overview?.profile || user;
  const sharing = Boolean(overview) && status !== 'Offline';
  const [myLocation, setMyLocation] = useState(null);
  const [locationState, setLocationState] = useState('idle');
  useEffect(() => {
    if (!sharing) {
      setMyLocation(null);
      setLocationState('idle');
      return undefined;
    }
    if (!navigator.geolocation) {
      setLocationState('unavailable');
      return undefined;
    }
    setLocationState('waiting');
    let nextSendAt = 0;
    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const { latitude, longitude, accuracy, heading } = position.coords;
        const cleanHeading = Number.isFinite(heading) ? heading : null;
        setMyLocation({ location: { lat: latitude, lng: longitude }, accuracy, heading: cleanHeading });
        setLocationState('on');
        if (Date.now() < nextSendAt) return;
        nextSendAt = Infinity;
        apiRequest('/driver/location', {
          method: 'PUT',
          body: { lat: latitude, lng: longitude, accuracy, heading: cleanHeading },
        })
          .then((result) => {
            nextSendAt = Date.now() + (result?.nextUpdateMs || 0);
          })
          .catch(() => {
            nextSendAt = Date.now() + RETRY_LOCATION_MS;
          });
      },
      (geoError) => setLocationState(geoError.code === 1 ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [sharing, apiRequest]);
  const locationNote = {
    idle: ['off', 'bi-geo', 'Location sharing is off while you are Offline.'],
    waiting: ['', 'bi-hourglass-split', 'Waiting for your location… allow location access when the browser asks.'],
    on: [
      'on',
      'bi-broadcast',
      status === 'Available'
        ? 'Sharing your real location. Passengers booking in your service area can see where you are while you are Available.'
        : 'Sharing your real location. Passengers see it only during their active ride with you.',
    ],
    denied: ['off', 'bi-geo-alt', 'Location permission is blocked. Allow it in your browser settings so passengers can see you.'],
    unavailable: ['off', 'bi-exclamation-triangle', 'Your location is unavailable right now. Check GPS or Wi-Fi.'],
  }[locationState];
  const statusPanel = () => (
    <section className="content-card driver-status-card">
      <SectionHeading eyebrow="DRIVER STATUS" title={status === 'Driving' ? 'Currently driving' : status} compact>
        <DriverStatus status={status} />
      </SectionHeading>
      {status === 'Driving' ? (
        <p className="text-muted mb-0">
          <i className="bi bi-truck-front" /> You have a ride in progress. Your status changes back to Available when you finish or decline
          it.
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
      return <EmptyState icon="bi-geo-alt" title="No current ride" text="Accept a ride request to start." />;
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
          <button className="btn btn-gold btn-lg" type="button" disabled={busy === 'advance'} onClick={() => advance(ride)}>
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
            segments={[{ from: ride.from, to: ride.to, serviceName: ride.serviceName, serviceColor: ride.serviceColor }]}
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
        <SectionHeading eyebrow="EARNINGS SUMMARY" title="Gross fares" text="Completed rides only. No deductions are applied." compact />
        <div className="breakdown-list">
          <div>
            <span>Today</span>
            <strong>{e.dailyText}</strong>
          </div>
          <div>
            <span>This week</span>
            <strong>{e.weeklyText}</strong>
          </div>
          <div>
            <span>This month</span>
            <strong>{e.monthlyText}</strong>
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
      <SectionHeading eyebrow="YOUR TRICYCLE" title="Service information" compact />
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
            <p>You&apos;re ready to serve passengers around Kalibo and Numancia. Check your ride requests and start your next journey.</p>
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
            ["Today's earnings", s.earningsTodayText, 'bi-cash-stack', 'navy'],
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
          <SectionHeading eyebrow="CURRENT RIDE" title="On the road" compact />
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
      return <Notifications apiRequest={apiRequest} notifications={notifications} setNotifications={setNotifications} onError={setError} />;
    return dashboard();
  };
  return (
    <DashboardLayout
      apiRequest={apiRequest}
      user={user}
      role="driver"
      activePage={activePage}
      onNavigate={handleNavigate}
      title={pageTitle}
      subtitle={pageSubtitle}
      chipLabel={profile.plateNumber || 'Driver'}
      unreadCount={unreadCount}
      messageCount={messageCount}
      onRefresh={() => loadData(false)}
      error={error}
      onClearError={() => setError('')}
      notice={notice}
      onClearNotice={() => setNotice('')}
      loading={loading}
      loadingLabel="Loading your dashboard…"
    >
      {renderContent()}
    </DashboardLayout>
  );
}
export default DriverDashboard;
