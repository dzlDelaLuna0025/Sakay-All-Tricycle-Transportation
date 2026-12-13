import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Vehicles from '../components/Vehicles';
const ROLE_LABEL = { admin: 'Administrator', driver: 'Driver', passenger: 'Passenger' };
const Profile = ({ apiRequest, user }) => {
  const navigate = useNavigate();
  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const fill = (p) => {
    setProfile(p);
    const { username, street, barangay, city, province, zipCode } = p;
    setForm({
      username,
      street,
      barangay,
      city,
      province,
      zipCode,
      age: p.age ?? '',
      profilePicture: '',
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    });
  };
  useEffect(() => {
    apiRequest('/profile')
      .then(fill)
      .catch((e) => setError(e.message));
  }, [apiRequest]);
  const goBack = () => navigate(user?.home || '/');
  const update = (field) => (event) => setForm({ ...form, [field]: event.target.value });
  const input = (id, label, field, props = {}) => (
    <>
      <label htmlFor={id}>{label}</label>
      <input id={id} className="form-control" value={form[field]} onChange={update(field)} {...props} />
    </>
  );
  const handlePicture = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const { image: picture } = await apiRequest('/images/profile', { method: 'POST', body: file });
      setForm((f) => ({ ...f, profilePicture: picture }));
      setError('');
    } catch (pictureError) {
      setError(pictureError.message);
    }
  };
  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setSuccess('');
    if (form.newPassword && form.newPassword !== form.confirmPassword) {
      setError('New password and confirmation must match.');
      return;
    }
    setSaving(true);
    try {
      const updated = await apiRequest('/profile', { method: 'PUT', body: form });
      const stored = JSON.parse(localStorage.getItem('user') || '{}');
      const { username, fullName, profilePicture } = updated;
      localStorage.setItem('user', JSON.stringify({ ...stored, username, fullName, profilePicture }));
      fill(updated);
      setSuccess('Profile saved.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  };
  if (!profile || !form) {
    return (
      <main className="standalone-profile">
        {error ? (
          <div className="alert alert-danger m-4">{error}</div>
        ) : (
          <div className="loading-state" role="status">
            <span className="spinner-border" aria-hidden="true" />
            <span>Loading your profile…</span>
          </div>
        )}
      </main>
    );
  }
  const isDriver = profile.role === 'driver';
  const address = [profile.street, profile.barangay, profile.city, profile.province, profile.zipCode].filter(Boolean).join(', ');
  const details = [
    ['bi-person', 'Full name', [profile.firstName, profile.middleName, profile.surname].filter(Boolean).join(' ')],
    ['bi-at', 'Username', profile.username],
    ['bi-shield-check', 'Account type', ROLE_LABEL[profile.role]],
    ['bi-geo-alt', 'Address', address],
    ['bi-calendar3', 'Age', profile.age],
    ['bi-gender-ambiguous', 'Sex', profile.sex],
    ...(isDriver
      ? [
          ['bi-truck-front', 'Plate number', profile.plateNumber],
          ['bi-signpost-split', 'Tricycle service', profile.serviceName],
        ]
      : []),
  ];
  return (
    <main className="standalone-profile">
      <header className="profile-header">
        <button className="brand-button" type="button" onClick={goBack}>
          <span className="brand-mark">
            <i className="bi bi-pin-map-fill" />
          </span>
          <span>
            <strong>SAKAY ALL</strong>
            <small>Account settings</small>
          </span>
        </button>
        <button className="btn btn-outline-navy" type="button" onClick={goBack}>
          <i className="bi bi-arrow-left" /> Back to dashboard
        </button>
      </header>
      <section className="profile-layout">
        <aside className="profile-info-card" aria-labelledby="profile-info-title">
          <div className="profile-info-head">
            {isDriver && profile.profilePicture ? (
              <img className="profile-avatar profile-photo" src={profile.profilePicture} alt="Your profile" />
            ) : (
              <span className="profile-avatar">{profile.firstName?.charAt(0).toUpperCase() || 'S'}</span>
            )}
            <div>
              <span className="profile-role-pill">{ROLE_LABEL[profile.role]}</span>
              <h1 id="profile-info-title">{profile.fullName}</h1>
              <p>@{profile.username}</p>
              {isDriver && <Vehicles name={profile.serviceName} color={profile.serviceColor} />}
            </div>
          </div>
          <h2 className="profile-info-title">Personal information</h2>
          <dl className="profile-info-list">
            {details.map(([icon, label, value]) => (
              <div key={label}>
                <dt>
                  <i className={`bi ${icon}`} aria-hidden="true" /> {label}
                </dt>
                <dd>{value === null || value === undefined || value === '' ? 'Not provided' : value}</dd>
              </div>
            ))}
          </dl>
          <p className="profile-info-note">
            <i className="bi bi-lock" /> Only you can see these details.
          </p>
        </aside>
        <div className="content-card profile-form-card">
          <div className="section-heading">
            <div>
              <span className="eyebrow">EDIT INFORMATION</span>
              <h2>Update your profile</h2>
              <p>
                Update your {isDriver ? '' : 'username, '}address, age{isDriver ? ', photo' : ''} or password. Contact the administrator to
                correct your name.
              </p>
            </div>
          </div>
          {error && (
            <div className="alert alert-danger" role="alert">
              {error}
            </div>
          )}
          {success && (
            <div className="alert alert-success" role="status">
              <i className="bi bi-check-circle" /> {success}
            </div>
          )}
          <form onSubmit={handleSubmit} className="profile-form">
            <label htmlFor="profile-username">Username</label>
            {isDriver ? (
              <>
                <input id="profile-username" className="form-control" value={form.username} readOnly />
                <small className="field-hint">Made from your name. Use it to sign in.</small>
              </>
            ) : (
              <input id="profile-username" className="form-control" value={form.username} onChange={update('username')} />
            )}
            {input('profile-street', 'Street', 'street')}
            <div className="reg-grid two">
              <div>{input('profile-barangay', 'Barangay', 'barangay')}</div>
              <div>{input('profile-city', 'City/Municipality', 'city')}</div>
            </div>
            <div className="reg-grid three">
              <div>{input('profile-province', 'Province', 'province')}</div>
              <div>{input('profile-zip', 'ZIP code', 'zipCode', { maxLength: 4 })}</div>
              <div>{input('profile-age', 'Age', 'age', { type: 'number' })}</div>
            </div>
            {isDriver && (
              <>
                <label htmlFor="profile-photo">New profile picture</label>
                <input id="profile-photo" className="form-control" type="file" accept="image/jpeg,image/png" onChange={handlePicture} />
              </>
            )}
            <h3 className="profile-subheading">Change password</h3>
            <small className="field-hint mb-2">Leave these empty to keep your current password.</small>
            <div className="reg-grid three">
              <div>
                {input('profile-current', 'Current password', 'currentPassword', { type: 'password', autoComplete: 'current-password' })}
              </div>
              <div>{input('profile-new', 'New password', 'newPassword', { type: 'password', autoComplete: 'new-password' })}</div>
              <div>
                {input('profile-confirm', 'Confirm new password', 'confirmPassword', { type: 'password', autoComplete: 'new-password' })}
              </div>
            </div>
            <button className="btn btn-navy" type="submit" disabled={saving}>
              {saving ? (
                <div className="loading-state loading-compact" role="status">
                  <span className="spinner-border" aria-hidden="true" />
                  <span>Saving…</span>
                </div>
              ) : (
                <>
                  <i className="bi bi-check2" /> Save profile changes
                </>
              )}
            </button>
          </form>
        </div>
      </section>
    </main>
  );
};
export default Profile;
