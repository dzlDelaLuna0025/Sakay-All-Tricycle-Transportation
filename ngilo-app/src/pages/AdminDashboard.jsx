import { useCallback, useEffect, useMemo, useState } from 'react';
import DashboardLayout, { SectionHeading, EmptyState, TableHead } from '../components/Sidebar';
import MapView from '../components/MapView';
import Vehicles, { DriverStatus, driverAvailability } from '../components/Vehicles';
import BookingCard from '../components/BookingCard';
const ALL_STATUSES = ['Pending', 'Assigned', 'Accepted', 'In Progress', 'Completed', 'Cancelled'];
const pageTitles = {
  admin: ['Administrator overview', 'Monitor actual local application activity.'],
  requests: ['Ride monitoring', 'Follow every ride and step in when one gets stuck.'],
  passengers: ['Registered passengers', 'Passenger accounts and their ride activity.'],
  tricycles: ['Driver management', 'Registered drivers, their service and status.'],
  services: ['Tricycle services', 'Services, fare rules, barangays and service locations.'],
};
const TOWNS = ['Kalibo', 'Numancia'];
const SERVICE_TYPES = { poblacion: 'Poblacion (town centre)', main: 'Main service', residential: 'Residential / interior' };
const LEG_TYPES = {
  kalibo: 'Ride inside Kalibo',
  inter_town: 'Ride between Kalibo and Numancia',
  residential: 'Pob. Numancia ↔ residential area',
};
const peso = (n) => `₱${Number(n).toFixed(2).replace(/\.00$/, '')}`;
const emptyService = { name: '', town: 'Kalibo', type: 'main', color: '#2E8B57', description: '', active: true, barangayIds: [] };
const emptyRule = {
  name: '',
  legType: 'kalibo',
  baseFare: 15,
  additionalCharges: 0,
  serviceId: '',
  destinationBarangayId: '',
  active: true,
};
const emptyBarangay = { name: '', town: 'Kalibo', psgc: '', active: true, serviceIds: [], boundary: '' };
const toggle = (list, value) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
function Section({ eyebrow, title, text, count, onAdd, addLabel, children }) {
  return (
    <section className="content-card">
      <SectionHeading eyebrow={eyebrow} title={title} text={text}>
        <div className="d-flex gap-2 align-items-center">
          <span className="record-count">{count}</span>
          <button className="btn btn-navy btn-sm" type="button" onClick={onAdd}>
            <i className="bi bi-plus-lg" /> {addLabel}
          </button>
        </div>
      </SectionHeading>
      {children}
    </section>
  );
}
function EditorCard({ title, busy, onCancel, onSubmit, children }) {
  return (
    <form
      className="settings-editor"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <h3>{title}</h3>
      <div className="row g-3">{children}</div>
      <div className="d-flex gap-2 mt-3">
        <button className="btn btn-navy btn-sm" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button className="btn btn-outline-secondary btn-sm" type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
function Field({ label, wide, group, children }) {
  const Wrapper = group ? 'fieldset' : 'label';
  const Title = group ? 'legend' : 'span';
  return (
    <Wrapper className={wide ? 'col-12' : 'col-md-6'}>
      <Title className="form-label small fw-semibold d-block">{label}</Title>
      {children}
    </Wrapper>
  );
}
function RowActions({ onEdit, onDelete, busy }) {
  return (
    <td className="text-nowrap">
      <button className="btn btn-outline-navy btn-sm me-1" type="button" onClick={onEdit} disabled={busy}>
        <i className="bi bi-pencil" /> Edit
      </button>
      <button className="btn btn-outline-danger btn-sm" type="button" onClick={onDelete} disabled={busy}>
        <i className="bi bi-trash" />
        <span className="visually-hidden">Delete</span>
      </button>
    </td>
  );
}
const Status = ({ active }) => (
  <span className={`status-badge ${active ? 'status-completed' : 'status-cancelled'}`}>{active ? 'Active' : 'Disabled'}</span>
);
function ServiceSettings({ apiRequest, services, drivers, onChanged, onError }) {
  const [fareRules, setFareRules] = useState([]);
  const [barangays, setBarangays] = useState([]);
  const [editing, setEditing] = useState(null); // { kind, id, form }
  const [busy, setBusy] = useState(false);
  const loadSettings = useCallback(async () => {
    try {
      const [ruleData, barangayData] = await Promise.all([apiRequest('/admin/fare-rules'), apiRequest('/admin/barangays')]);
      setFareRules(ruleData);
      setBarangays(barangayData);
    } catch (error) {
      onError(error.message);
    }
  }, [apiRequest, onError]);
  useEffect(() => {
    loadSettings();
  }, [loadSettings]);
  const serviceName = (code) => services.find((s) => s.serviceId === code)?.name || code;
  const barangayName = (id) => barangays.find((b) => b.id === Number(id))?.name || 'Unknown barangay';
  const form = editing?.form;
  const setForm = (changes) => setEditing((current) => ({ ...current, form: { ...current.form, ...changes } }));
  const save = async (path, method, body, message) => {
    setBusy(true);
    onError('');
    try {
      await apiRequest(path, { method, body });
      setEditing(null);
      await Promise.all([loadSettings(), onChanged(message)]);
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  };
  const remove = (path, label) => {
    if (window.confirm(`Delete ${label}? This cannot be undone.`)) save(path, 'DELETE', undefined, `${label} was deleted.`);
  };
  const submit = () => {
    const { kind, id } = editing;
    const method = id ? 'PUT' : 'POST';
    const name = form.name.trim();
    if (kind === 'service') save(`/admin/services${id ? `/${id}` : ''}`, method, form, `${name} was saved.`);
    if (kind === 'rule') save(`/admin/fare-rules${id ? `/${id}` : ''}`, method, form, `Fare rule "${name}" was saved.`);
    if (kind === 'barangay') save(`/admin/barangays${id ? `/${id}` : ''}`, method, form, `${name} was saved.`);
  };
  const editor = (kind) =>
    editing?.kind === kind && (
      <EditorCard
        title={editing.id ? `Edit ${form.name || kind}` : `New ${kind === 'rule' ? 'fare rule' : kind}`}
        busy={busy}
        onCancel={() => setEditing(null)}
        onSubmit={submit}
      >
        {kind === 'service' && serviceFields()}
        {kind === 'rule' && ruleFields()}
        {kind === 'barangay' && barangayFields()}
      </EditorCard>
    );
  const textInput = (key, props = {}) => (
    <input className="form-control form-control-sm" value={form[key]} onChange={(e) => setForm({ [key]: e.target.value })} {...props} />
  );
  const select = (key, options, extra = {}) => (
    <select className="form-select form-select-sm" value={form[key]} onChange={(e) => setForm({ [key]: e.target.value, ...extra })}>
      {Object.entries(options).map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  );
  const activeBox = (label) => (
    <label className="col-12 form-check ms-2">
      <input className="form-check-input" type="checkbox" checked={form.active} onChange={(e) => setForm({ active: e.target.checked })} />
      <span className="form-check-label">{label}</span>
    </label>
  );
  const checkList = (items, key) => (
    <div className="settings-checks">
      {items.length === 0 && <small className="text-muted">None in {form.town} yet.</small>}
      {items.map(([value, label]) => (
        <label key={value} className="form-check form-check-inline">
          <input
            className="form-check-input"
            type="checkbox"
            checked={form[key].includes(value)}
            onChange={() => setForm({ [key]: toggle(form[key], value) })}
          />
          <span className="form-check-label">{label}</span>
        </label>
      ))}
    </div>
  );
  const towns = Object.fromEntries(TOWNS.map((t) => [t, t]));
  const serviceFields = () => (
    <>
      <Field label="Service name">{textInput('name', { required: true, maxLength: 60 })}</Field>
      <Field label="Display colour">
        <div className="d-flex gap-2 align-items-center">
          <input
            type="color"
            className="form-control form-control-color"
            value={form.color}
            onChange={(e) => setForm({ color: e.target.value })}
          />
          <Vehicles name={form.name || 'Preview'} color={form.color} small />
        </div>
      </Field>
      <Field label="Municipality">{select('town', towns, { barangayIds: [] })}</Field>
      <Field label="Service type">{select('type', SERVICE_TYPES)}</Field>
      <Field label="Description" wide>
        {textInput('description', { maxLength: 300, placeholder: 'Optional' })}
      </Field>
      <Field label="Assigned service area (barangays)" wide group>
        {checkList(
          barangays.filter((b) => b.town === form.town).map((b) => [b.id, b.name]),
          'barangayIds',
        )}
      </Field>
      {activeBox('Available for bookings and new drivers')}
    </>
  );
  const ruleFields = () => (
    <>
      <Field label="Rule name">{textInput('name', { required: true, maxLength: 80 })}</Field>
      <Field label="Applies to which ride">{select('legType', LEG_TYPES)}</Field>
      <Field label="Base fare per passenger (₱)">
        {textInput('baseFare', { type: 'number', min: 0, max: 1000, step: '0.5', required: true })}
      </Field>
      <Field label="Additional charges per ride (₱)">
        {textInput('additionalCharges', { type: 'number', min: 0, max: 1000, step: '0.5' })}
      </Field>
      <Field label="Only for this service">
        {select('serviceId', { '': 'All services', ...Object.fromEntries(services.map((s) => [s.serviceId, s.name])) })}
      </Field>
      <Field label="Only for trips ending in">
        {select('destinationBarangayId', {
          '': 'Any destination',
          ...Object.fromEntries(barangays.map((b) => [b.id, `${b.name}, ${b.town}`])),
        })}
      </Field>
      {activeBox('Active')}
      <small className="col-12 text-muted">
        The most specific active rule is used: service and destination first, then service, then destination, then the rule for all
        services. Each ride type always keeps one active rule for all services and destinations.
      </small>
    </>
  );
  const barangayFields = () => (
    <>
      <Field label="Barangay name">{textInput('name', { required: true, maxLength: 60 })}</Field>
      <Field label="Municipality">{select('town', towns, { serviceIds: [] })}</Field>
      <Field label="PSGC code">{textInput('psgc', { placeholder: 'Optional, 9–10 digits' })}</Field>
      <Field label="Services that serve this barangay" group>
        {checkList(
          services.filter((s) => s.town === form.town).map((s) => [s.serviceId, s.name]),
          'serviceIds',
        )}
      </Field>
      <Field
        label={
          editing.id ? 'New boundary (GeoJSON) — leave empty to keep the current boundary' : 'Boundary (GeoJSON Polygon or MultiPolygon)'
        }
        wide
      >
        <textarea
          className="form-control form-control-sm font-monospace"
          rows={4}
          value={form.boundary}
          onChange={(e) => setForm({ boundary: e.target.value })}
          placeholder='{"type":"Polygon","coordinates":[[[122.36,11.70], …]]} — use an official source such as PSA/NAMRIA'
        />
      </Field>
      {activeBox('Active (shown on the map and used to check pickup and destination points)')}
    </>
  );
  const driverCount = (code, test) => drivers.filter((d) => d.service_id === code && d.is_active && test(d)).length;
  return (
    <>
      <Section
        eyebrow="SERVICE DESTINATIONS"
        title="Registered tricycle services"
        text="Names, colours and service areas are saved in the database and used on maps, labels and driver details."
        count={`${services.length} services`}
        addLabel="Add service"
        onAdd={() => setEditing({ kind: 'service', form: emptyService })}
      >
        {editor('service')}
        <div className="table-responsive">
          <table className="table sakay-table">
            <TableHead columns={['Service', 'Municipality', 'Type', 'Service area', 'Drivers', 'Online', 'Available', 'Status', '']} />
            <tbody>
              {services.map((s) => (
                <tr key={s.serviceId}>
                  <td>
                    <Vehicles name={s.name} color={s.color} />
                    {s.description && <small className="d-block text-muted">{s.description}</small>}
                  </td>
                  <td>{s.town}</td>
                  <td>{SERVICE_TYPES[s.type]}</td>
                  <td>{s.barangays.join(', ') || '—'}</td>
                  <td>{driverCount(s.serviceId, () => true)}</td>
                  <td>{driverCount(s.serviceId, (d) => driverAvailability(d.status).online)}</td>
                  <td>{driverCount(s.serviceId, (d) => d.status === 'Available')}</td>
                  <td>
                    <Status active={s.active} />
                  </td>
                  <RowActions
                    busy={busy}
                    onEdit={() => setEditing({ kind: 'service', id: s.serviceId, form: { ...emptyService, ...s } })}
                    onDelete={() => remove(`/admin/services/${s.serviceId}`, s.name)}
                  />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      <Section
        eyebrow="FARES"
        title="Fare rules"
        text="Passengers see the new fare as soon as a rule is saved. Fares already booked keep their price."
        count={`${fareRules.length} rules`}
        addLabel="Add fare rule"
        onAdd={() => setEditing({ kind: 'rule', form: emptyRule })}
      >
        {editor('rule')}
        <div className="table-responsive">
          <table className="table sakay-table">
            <TableHead columns={['Rule', 'Ride', 'Base fare', 'Additional', 'Applies to', 'Status', '']} />
            <tbody>
              {fareRules.map((r) => (
                <tr key={r.ruleId}>
                  <td>{r.name}</td>
                  <td>{LEG_TYPES[r.legType]}</td>
                  <td>{peso(r.baseFare)} / passenger</td>
                  <td>{peso(r.additionalCharges)}</td>
                  <td>
                    {[r.serviceId && serviceName(r.serviceId), r.destinationBarangayId && `to ${barangayName(r.destinationBarangayId)}`]
                      .filter(Boolean)
                      .join(' · ') || 'All services and destinations'}
                  </td>
                  <td>
                    <Status active={r.active} />
                  </td>
                  <RowActions
                    busy={busy}
                    onEdit={() =>
                      setEditing({
                        kind: 'rule',
                        id: r.ruleId,
                        form: { ...r, serviceId: r.serviceId || '', destinationBarangayId: r.destinationBarangayId || '' },
                      })
                    }
                    onDelete={() => remove(`/admin/fare-rules/${r.ruleId}`, `fare rule "${r.name}"`)}
                  />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      <Section
        eyebrow="SERVICE AREA"
        title="Barangays and boundaries"
        text="Official PSA/NAMRIA boundaries decide whether a map point is inside the service area and which services serve it."
        count={`${barangays.length} barangays`}
        addLabel="Add barangay"
        onAdd={() => setEditing({ kind: 'barangay', form: emptyBarangay })}
      >
        {editor('barangay')}
        <div className="table-responsive">
          <table className="table sakay-table">
            <TableHead columns={['Barangay', 'Municipality', 'PSGC', 'Services', 'Status', '']} />
            <tbody>
              {barangays.map((b) => (
                <tr key={b.id}>
                  <td>{b.name}</td>
                  <td>{b.town}</td>
                  <td>{b.psgc || '—'}</td>
                  <td>{b.serviceIds.map(serviceName).join(', ') || 'Not served'}</td>
                  <td>
                    <Status active={b.active} />
                  </td>
                  <RowActions
                    busy={busy}
                    onEdit={() =>
                      setEditing({ kind: 'barangay', id: b.id, form: { ...emptyBarangay, ...b, psgc: b.psgc || '', boundary: '' } })
                    }
                    onDelete={() => remove(`/admin/barangays/${b.id}`, b.name)}
                  />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}
function AdminDashboard({ apiRequest, user }) {
  const [activePage, setActivePage] = useState('admin');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [actionLoading, setActionLoading] = useState('');
  const [services, setServices] = useState([]);
  const [stats, setStats] = useState(null);
  const [passengers, setPassengers] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [adminRides, setAdminRides] = useState([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [adminForms, setAdminForms] = useState({});
  const [placing, setPlacing] = useState('');
  const [mapRefreshKey, setMapRefreshKey] = useState(0);
  const loadData = useCallback(
    async (showLoader = true) => {
      if (showLoader) setLoading(true);
      setError('');
      try {
        const [serviceData, statsData, passengerData, driverData, rideData] = await Promise.all([
          apiRequest('/services'),
          apiRequest('/admin/stats'),
          apiRequest('/admin/passengers'),
          apiRequest('/admin/drivers'),
          apiRequest('/admin/rides'),
        ]);
        setServices(serviceData);
        setStats(statsData);
        setPassengers(passengerData);
        setDrivers(driverData);
        setAdminRides(rideData);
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
  const filteredAdminRides = useMemo(
    () => (statusFilter ? adminRides.filter((ride) => ride.status === statusFilter) : adminRides),
    [adminRides, statusFilter],
  );
  const [pageTitle, pageSubtitle] = pageTitles[activePage] || pageTitles.admin;
  const handleNavigate = (page) => {
    setActivePage(page);
    setNotice('');
    setError('');
  };
  const runAction = async (key, work, message) => {
    setActionLoading(key);
    setError('');
    try {
      const result = await work();
      await loadData(false);
      const text = typeof message === 'function' ? message(result) : message;
      if (text) setNotice(text);
      return true;
    } catch (requestError) {
      setError(requestError.message);
      return false;
    } finally {
      setActionLoading('');
    }
  };
  const savePlaceLocation = async (name, point, reset = false) => {
    try {
      await apiRequest('/admin/places/location', {
        method: 'PUT',
        body: reset ? { name, reset: true } : { name, ...point },
      });
      setNotice(reset ? `${name} was reset to its OpenStreetMap location.` : `${name} location saved.`);
    } catch (requestError) {
      setError(requestError.message);
    }
    setMapRefreshKey((k) => k + 1);
  };
  const refreshPlaces = async () => {
    try {
      const data = await apiRequest('/admin/places/refresh', { method: 'POST' });
      setNotice(
        `Checked place locations in OpenStreetMap (${data.refreshed} found` +
          (data.notFound?.length ? `; not found: ${data.notFound.join(', ')}` : '') +
          '). Positions you set by hand were kept.',
      );
    } catch (requestError) {
      setError(requestError.message);
    }
    setMapRefreshKey((k) => k + 1);
  };
  const handleAdminCancel = (ride) => {
    if (!window.confirm(`Cancel ride #${ride.ride_idText}? The passenger and driver will be notified.`)) return;
    runAction(
      `admin-${ride.ride_id}`,
      () => apiRequest(`/admin/rides/${ride.ride_id}`, { method: 'PATCH', body: { action: 'cancel' } }),
      `Ride #${ride.ride_idText} cancelled.`,
    );
  };
  const handleAdminReassign = (event, ride) => {
    event.preventDefault();
    const driverId = adminForms[ride.ride_id];
    if (!driverId) return;
    runAction(
      `admin-${ride.ride_id}`,
      () => apiRequest(`/admin/rides/${ride.ride_id}`, { method: 'PATCH', body: { action: 'reassign', driverId } }),
      `Driver assigned to ride #${ride.ride_idText}.`,
    );
  };
  const handleToggleActive = (account) => {
    const activate = !account.is_active;
    if (!window.confirm(`${activate ? 'Reactivate' : 'Deactivate'} ${account.full_name}?`)) return;
    runAction(
      `user-${account.user_id}`,
      () => apiRequest(`/admin/users/${account.user_id}/active`, { method: 'PATCH', body: { active: activate } }),
      `${account.full_name} ${activate ? 'reactivated' : 'deactivated'}.`,
    );
  };
  const adminOverview = () => (
    <>
      <section className="admin-welcome">
        <div>
          <span className="eyebrow">LOCAL DISPATCH BOARD</span>
          <h2>Good day, {user.fullName}.</h2>
          <p>Review rides, drivers and services in one place.</p>
        </div>
        <button className="btn btn-gold" type="button" onClick={() => handleNavigate('requests')}>
          <i className="bi bi-clipboard2-check" /> Monitor rides
        </button>
      </section>
      <section className="stat-grid admin-stats">
        {[
          ['Total passengers', stats?.passengers, 'bi-people', 'navy'],
          ['Registered drivers', stats?.drivers, 'bi-person-badge', 'gold'],
          ['Active rides', stats?.activeRides, 'bi-signpost-2', 'green'],
          ['Registered tricycle services', stats?.services, 'bi-signpost-split', 'navy'],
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
      <div className="dashboard-grid admin-dashboard-grid">
        <section className="content-card">
          <SectionHeading eyebrow="RECENT REQUESTS" title="Latest ride activity" compact>
            <button className="text-button" type="button" onClick={() => handleNavigate('requests')}>
              Manage all <i className="bi bi-arrow-right" />
            </button>
          </SectionHeading>
          {adminRides.length === 0 ? (
            <EmptyState icon="bi-clipboard2" title="No ride requests yet" text="Passenger requests will appear here automatically." />
          ) : (
            <div className="compact-ride-list">
              {adminRides.slice(0, 5).map((ride) => (
                <button type="button" key={ride.ride_id} onClick={() => handleNavigate('requests')}>
                  <span className="notification-icon">
                    <i className="bi bi-signpost-2" />
                  </span>
                  <span>
                    <strong>{ride.passenger_name}</strong>
                    <small>
                      {ride.pickup} → {ride.destination}
                    </small>
                  </span>
                  <span className={`status-badge ${ride.statusClass}`}>{ride.statusLabel}</span>
                </button>
              ))}
            </div>
          )}
        </section>
        <section className="content-card">
          <SectionHeading eyebrow="RIDE BREAKDOWN" title="All saved rides" compact />
          <div className="breakdown-list">
            <div>
              <span>Completed rides</span>
              <strong>{stats?.completedRides ?? 0}</strong>
            </div>
            <div>
              <span>Cancelled rides</span>
              <strong>{stats?.cancelledRides ?? 0}</strong>
            </div>
            <div>
              <span>Waiting for a driver</span>
              <strong>{stats?.pendingRides ?? 0}</strong>
            </div>
            <div>
              <span>Drivers on duty</span>
              <strong>{stats?.driversOnDuty ?? 0}</strong>
            </div>
            <div>
              <span>Total requests</span>
              <strong>{stats?.totalRides ?? 0}</strong>
            </div>
          </div>
          <p className="simulation-note">
            <i className="bi bi-info-circle" /> Counts are calculated from current database records.
          </p>
        </section>
      </div>
    </>
  );
  const requestsPage = () => (
    <section className="content-card requests-card">
      <SectionHeading
        eyebrow="RIDE MONITORING"
        title="All ride requests"
        text="Drivers move rides forward themselves. Step in to cancel a ride or hand a waiting ride to a specific driver."
      >
        <select
          className="form-select status-filter"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
          aria-label="Filter rides by status"
        >
          <option value="">All statuses</option>
          {ALL_STATUSES.map((status) => (
            <option key={status}>{status}</option>
          ))}
        </select>
      </SectionHeading>
      {filteredAdminRides.length === 0 ? (
        <EmptyState icon="bi-clipboard2-check" title="No matching requests">
          <p>{statusFilter ? `There are no ${statusFilter.toLowerCase()} rides.` : 'Passenger ride requests will appear here.'}</p>
        </EmptyState>
      ) : (
        <div className="admin-request-list">
          {filteredAdminRides.map((ride) => {
            const segments = ride.segments || [];
            const current = segments.find((s) => !['Completed', 'Cancelled'].includes(s.status));
            const canReassign = current && ['Waiting', 'Assigned'].includes(current.status);
            const candidates = canReassign
              ? drivers.filter((d) => d.service_id === current.serviceId && d.status === 'Available' && d.is_active)
              : [];
            const closed = ['Completed', 'Cancelled'].includes(ride.status);
            return (
              <BookingCard key={ride.ride_id} ride={ride} className="admin-booking">
                {segments.length > 0 && (
                  <ol className="admin-segments">
                    {segments.map((s) => (
                      <li key={s.segmentId}>
                        <Vehicles name={s.serviceName} color={s.serviceColor} small />
                        <span>
                          {s.from} → {s.to}
                        </span>
                        <span>{s.driverName ? `${s.driverName} (${s.plateNumber})` : 'No driver'}</span>
                        <span className={`status-badge ${s.statusClass}`}>{s.statusLabel}</span>
                      </li>
                    ))}
                  </ol>
                )}
                {!closed && (
                  <form className="request-controls" onSubmit={(event) => handleAdminReassign(event, ride)}>
                    {canReassign && (
                      <>
                        <label>
                          Assign {current.serviceName} driver
                          <select
                            className="form-select form-select-sm"
                            value={adminForms[ride.ride_id] || ''}
                            onChange={(event) => setAdminForms({ ...adminForms, [ride.ride_id]: event.target.value })}
                          >
                            <option value="">{candidates.length ? 'Select driver' : 'No available drivers'}</option>
                            {candidates.map((d) => (
                              <option key={d.user_id} value={d.user_id}>
                                {d.plate_number} — {d.full_name} (@{d.username})
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          className="btn btn-navy btn-sm"
                          type="submit"
                          disabled={!adminForms[ride.ride_id] || actionLoading === `admin-${ride.ride_id}`}
                        >
                          <i className="bi bi-person-check" /> Assign
                        </button>
                      </>
                    )}
                    <button
                      className="btn btn-outline-danger btn-sm"
                      type="button"
                      disabled={actionLoading === `admin-${ride.ride_id}`}
                      onClick={() => handleAdminCancel(ride)}
                    >
                      <i className="bi bi-x-circle" /> Cancel ride
                    </button>
                  </form>
                )}
              </BookingCard>
            );
          })}
        </div>
      )}
    </section>
  );
  const passengersPage = () => (
    <section className="content-card">
      <SectionHeading eyebrow="USER MANAGEMENT" title="Registered passengers" text="Only passenger accounts are listed.">
        <span className="record-count">{passengers.length} passengers</span>
      </SectionHeading>
      {passengers.length === 0 ? (
        <EmptyState icon="bi-people" title="No passengers registered" text="Passengers sign up from the Create Account page." />
      ) : (
        <div className="table-responsive">
          <table className="table sakay-table">
            <TableHead columns={['Passenger', 'Username', 'Ride count', 'Last ride', 'Account']} />
            <tbody>
              {passengers.map((passenger) => (
                <tr key={passenger.user_id}>
                  <td>
                    <span className="table-avatar">{passenger.full_name.charAt(0).toUpperCase()}</span>
                    <strong>{passenger.full_name}</strong>
                  </td>
                  <td>@{passenger.username}</td>
                  <td>{passenger.ride_count}</td>
                  <td>{passenger.last_ride ? passenger.last_rideText : 'No rides yet'}</td>
                  <td>
                    <button
                      type="button"
                      className={`btn btn-sm ${passenger.is_active ? 'btn-outline-danger' : 'btn-outline-navy'}`}
                      disabled={actionLoading === `user-${passenger.user_id}`}
                      onClick={() => handleToggleActive(passenger)}
                    >
                      {passenger.is_active ? 'Deactivate' : 'Reactivate'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
  const driversPage = () => (
    <section className="content-card">
      <SectionHeading
        eyebrow="DRIVER MANAGEMENT"
        title="Registered drivers"
        text="Drivers register themselves and choose their service. Deactivated drivers can't sign in or get rides."
      >
        <span className="record-count">
          {drivers.filter((d) => d.is_active && driverAvailability(d.status).online).length} online ·{' '}
          {drivers.filter((d) => d.is_active && d.status === 'Available').length} available
        </span>
      </SectionHeading>
      {drivers.length === 0 ? (
        <EmptyState
          icon="bi-truck-front"
          title="No drivers yet"
          text="Drivers sign up from the Create Account page by choosing the Driver role."
        />
      ) : (
        <div className="tricycle-grid">
          {drivers.map((d) => (
            <article className={`tricycle-card ${d.is_active ? '' : 'inactive'}`} key={d.user_id}>
              <div className="tricycle-card-top">
                <span className="tricycle-icon">
                  <i className="bi bi-truck-front" />
                </span>
                <DriverStatus status={d.status} active={Boolean(d.is_active)} />
              </div>
              <h3>{d.plate_number}</h3>
              <p className="mb-1">{d.full_name}</p>
              <small className="d-block mb-2">@{d.username}</small>
              <Vehicles name={d.service_name} color={d.service_color} small />
              <small className="d-block mt-2">{d.completed_rides} completed rides</small>
              <button
                type="button"
                className={`btn btn-sm mt-2 ${d.is_active ? 'btn-outline-danger' : 'btn-outline-navy'}`}
                disabled={actionLoading === `user-${d.user_id}`}
                onClick={() => handleToggleActive(d)}
              >
                {d.is_active ? 'Deactivate' : 'Reactivate'}
              </button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
  const servicesPage = () => (
    <>
      <ServiceSettings
        apiRequest={apiRequest}
        services={services}
        drivers={drivers}
        onError={(message) => {
          setError(message);
          if (message) setNotice('');
        }}
        onChanged={async (message) => {
          await loadData(false);
          setNotice(message);
          setMapRefreshKey((k) => k + 1);
        }}
      />
      <section className="content-card">
        <div className="section-heading compact">
          <div>
            <span className="eyebrow">SERVICE LOCATIONS</span>
            <h2>Places on OpenStreetMap</h2>
            <p>
              Positions come from OpenStreetMap and are only kept when they fall inside the service&apos;s own barangay. Drag a marker to
              the real service location, or place one that is missing.
            </p>
          </div>
          <button className="btn btn-outline-navy btn-sm" type="button" onClick={refreshPlaces}>
            <i className="bi bi-arrow-clockwise" /> Refresh from OpenStreetMap
          </button>
        </div>
        <div className="pin-tools mb-2">
          <label htmlFor="place-picker" className="small fw-semibold">
            Place a marker
          </label>
          <select
            id="place-picker"
            className="form-select form-select-sm w-auto"
            value={placing}
            onChange={(event) => setPlacing(event.target.value)}
          >
            <option value="">Choose a service or the transfer point…</option>
            {services.map((s) => (
              <option key={s.serviceId} value={s.name}>
                {s.name}
              </option>
            ))}
            <option value="Oyo Torong">Oyo Torong (transfer point)</option>
          </select>
          {placing && <small className="text-muted align-self-center">Tap the map where {placing} is.</small>}
        </div>
        <MapView
          apiRequest={apiRequest}
          eyebrow="ADMIN"
          title="Service locations and transfer point"
          editablePlaces
          onPlaceMoved={(name, point) => savePlaceLocation(name, point)}
          onMapClick={
            placing
              ? (point) => {
                  savePlaceLocation(placing, point);
                  setPlacing('');
                }
              : undefined
          }
          refreshKey={mapRefreshKey}
          note="Drag a coloured marker to its real position. Tap a marker to see its service."
        />
      </section>
    </>
  );
  const renderContent = () => {
    if (activePage === 'requests') return requestsPage();
    if (activePage === 'passengers') return passengersPage();
    if (activePage === 'tricycles') return driversPage();
    if (activePage === 'services') return servicesPage();
    return adminOverview();
  };
  return (
    <DashboardLayout
      apiRequest={apiRequest}
      user={user}
      role="admin"
      activePage={activePage}
      onNavigate={handleNavigate}
      title={pageTitle}
      subtitle={pageSubtitle}
      chipLabel="Administrator"
      showBell={false}
      onRefresh={() => loadData(false)}
      error={error}
      onClearError={() => setError('')}
      notice={notice}
      onClearNotice={() => setNotice('')}
      loading={loading}
      loadingLabel="Loading administrator records…"
    >
      {renderContent()}
    </DashboardLayout>
  );
}
export default AdminDashboard;
