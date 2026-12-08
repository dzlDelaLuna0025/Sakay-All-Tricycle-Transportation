import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Loading from '../components/Loading';
import Vehicles from '../components/Vehicles';
import { roleHome } from '../components/format';
import { readProfilePicture } from '../components/images';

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
    setForm({
      username: p.username,
      street: p.street,
      barangay: p.barangay,
      city: p.city,
      province: p.province,
      zipCode: p.zipCode,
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

  const goBack = () => navigate(roleHome(user?.role));
  const update = (field) => (event) => setForm({ ...form, [field]: event.target.value });

  const handlePicture = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const picture = await readProfilePicture(file);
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
      localStorage.setItem(
        'user',
        JSON.stringify({
          ...stored,
          username: updated.username,
          fullName: updated.fullName,
          profilePicture: updated.profilePicture,
        }),
      );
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
        {error ? <div className="alert alert-danger m-4">{error}</div> : <Loading label="Loading your profile…" />}
      </main>
    );
  }

  const isDriver = profile.role === 'driver';
  const address = [profile.street, profile.barangay, profile.city, profile.province, profile.zipCode]
    .filter(Boolean)
    .join(', ');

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
        <div className="profile-summary">
          {isDriver && profile.profilePicture ? (
            <img className="profile-avatar profile-photo" src={profile.profilePicture} alt="Your profile" />
          ) : (
            <span className="profile-avatar">{profile.firstName?.charAt(0).toUpperCase() || 'S'}</span>
          )}
          <span className="eyebrow">{ROLE_LABEL[profile.role]?.toUpperCase()}</span>
          <h1>{profile.fullName}</h1>
          <p>@{profile.username}</p>
          {isDriver && (
            <div className="mt-2">
              <Vehicles name={profile.serviceName} color={profile.serviceColor} />{' '}
              <strong className="ms-2">{profile.plateNumber}</strong>
            </div>
          )}

          <dl className="profile-details">
            <div>
              <dt>Surname</dt>
              <dd>{profile.surname || '—'}</dd>
            </div>
            <div>
              <dt>First name</dt>
              <dd>{profile.firstName || '—'}</dd>
            </div>
            <div>
              <dt>Middle initial</dt>
              <dd>{profile.middleInitial || '—'}</dd>
            </div>
            <div>
              <dt>Address</dt>
              <dd>{address || '—'}</dd>
            </div>
            <div>
              <dt>Age</dt>
              <dd>{profile.age ?? '—'}</dd>
            </div>
            <div>
              <dt>Sex</dt>
              <dd>{profile.sex || '—'}</dd>
            </div>
            <div>
              <dt>Username</dt>
              <dd>{profile.username}</dd>
            </div>
            <div>
              <dt>Account role</dt>
              <dd>{ROLE_LABEL[profile.role]}</dd>
            </div>
          </dl>
          <div className="profile-local-note">
            <i className="bi bi-lock" /> Only you can see these details.
          </div>
        </div>

        <div className="content-card profile-form-card">
          <div className="section-heading">
            <div>
              <span className="eyebrow">ACCOUNT INFORMATION</span>
              <h2>Edit profile</h2>
              <p>
                Update your {isDriver ? '' : 'username, '}address, age{isDriver ? ', photo' : ''} or password. Contact the
                administrator to correct your name.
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
            <label htmlFor="profile-street">Street</label>
            <input id="profile-street" className="form-control" value={form.street} onChange={update('street')} />
            <div className="reg-grid two">
              <div>
                <label htmlFor="profile-barangay">Barangay</label>
                <input
                  id="profile-barangay"
                  className="form-control"
                  value={form.barangay}
                  onChange={update('barangay')}
                />
              </div>
              <div>
                <label htmlFor="profile-city">City/Municipality</label>
                <input id="profile-city" className="form-control" value={form.city} onChange={update('city')} />
              </div>
            </div>
            <div className="reg-grid three">
              <div>
                <label htmlFor="profile-province">Province</label>
                <input
                  id="profile-province"
                  className="form-control"
                  value={form.province}
                  onChange={update('province')}
                />
              </div>
              <div>
                <label htmlFor="profile-zip">ZIP code</label>
                <input
                  id="profile-zip"
                  className="form-control"
                  maxLength={4}
                  value={form.zipCode}
                  onChange={update('zipCode')}
                />
              </div>
              <div>
                <label htmlFor="profile-age">Age</label>
                <input
                  id="profile-age"
                  className="form-control"
                  type="number"
                  value={form.age}
                  onChange={update('age')}
                />
              </div>
            </div>
            {isDriver && (
              <>
                <label htmlFor="profile-photo">New profile picture</label>
                <input
                  id="profile-photo"
                  className="form-control"
                  type="file"
                  accept="image/jpeg,image/png"
                  onChange={handlePicture}
                />
              </>
            )}
            <h3 className="profile-subheading">Change password</h3>
            <div className="reg-grid three">
              <div>
                <label htmlFor="profile-current">Current password</label>
                <input
                  id="profile-current"
                  className="form-control"
                  type="password"
                  value={form.currentPassword}
                  onChange={update('currentPassword')}
                  autoComplete="current-password"
                />
              </div>
              <div>
                <label htmlFor="profile-new">New password</label>
                <input
                  id="profile-new"
                  className="form-control"
                  type="password"
                  value={form.newPassword}
                  onChange={update('newPassword')}
                  autoComplete="new-password"
                />
              </div>
              <div>
                <label htmlFor="profile-confirm">Confirm new password</label>
                <input
                  id="profile-confirm"
                  className="form-control"
                  type="password"
                  value={form.confirmPassword}
                  onChange={update('confirmPassword')}
                  autoComplete="new-password"
                />
              </div>
            </div>
            <button className="btn btn-navy" type="submit" disabled={saving}>
              {saving ? (
                <Loading compact label="Saving…" />
              ) : (
                <>
                  <i className="bi bi-check2" /> Save changes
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
