import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { colorHex } from '../components/Vehicles';
import { AuthBrand } from './Login';
const PLATE_RE = /^[A-Z]-\d{3}$/;
const emptyForm = {
  surname: '',
  firstName: '',
  middleName: '',
  street: '',
  barangay: '',
  city: '',
  province: 'Aklan',
  zipCode: '',
  age: '',
  sex: '',
  role: 'passenger',
  plateNumber: '',
  serviceId: '',
  profilePicture: '',
  username: '',
  password: '',
  confirmPassword: '',
};
function driverUsername(firstName, surname) {
  const clean = (value) =>
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  return clean(firstName.trim().split(/\s+/)[0] || '') + clean(surname);
}
function Field({ id, label, children, hint }) {
  return (
    <div className="reg-field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <small className="field-hint">{hint}</small>}
    </div>
  );
}
const Signup = ({ apiRequest }) => {
  const [form, setForm] = useState(emptyForm);
  const [services, setServices] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  useEffect(() => {
    apiRequest('/services')
      .then((list) => setServices(list.filter((s) => s.active !== false)))
      .catch(() => setError('Could not load tricycle services. Is ngilo-api running?'));
  }, [apiRequest]);
  const update = (field) => (event) => setForm({ ...form, [field]: event.target.value });
  const isDriver = form.role === 'driver';
  const selectedService = services.find((s) => s.serviceId === form.serviceId);
  const input = (id, label, field, props = {}, hint) => (
    <Field id={id} label={label} hint={hint}>
      <input id={id} className="form-control" value={form[field]} onChange={update(field)} {...props} />
    </Field>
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
  const validate = () => {
    if (!form.surname.trim() || !form.firstName.trim()) return 'Surname and first name are required.';
    if (!form.street.trim() || !form.barangay.trim() || !form.city.trim() || !form.province.trim()) {
      return 'Street, barangay, city/municipality and province are required.';
    }
    if (form.zipCode && !/^\d{4}$/.test(form.zipCode)) return 'ZIP code must be 4 digits.';
    const age = Number(form.age);
    if (!Number.isInteger(age) || age < 1 || age > 120) return 'Enter a valid age.';
    if (isDriver && age < 18) return 'Drivers must be at least 18 years old.';
    if (!form.sex) return 'Select your sex.';
    if (isDriver) {
      if (!form.serviceId) return 'Choose your tricycle service destination.';
      if (!PLATE_RE.test(form.plateNumber)) return 'Plate number must look like N-123.';
      if (selectedService && form.plateNumber[0] !== selectedService.town[0]) {
        return `Plates for ${selectedService.town} services start with "${selectedService.town[0]}-".`;
      }
      if (!form.profilePicture) return 'Add a profile picture.';
    }
    if (!isDriver && !form.username.trim()) return 'Enter a username.';
    if (!form.password) return 'Enter a password.';
    if (form.password !== form.confirmPassword) return 'Password and Confirm Password must match.';
    return '';
  };
  const handleSignup = async (event) => {
    event.preventDefault();
    const problem = validate();
    setError(problem);
    if (problem) return;
    setLoading(true);
    try {
      const body = { ...form, age: Number(form.age), username: form.username.trim() };
      if (isDriver) delete body.username;
      if (!isDriver) {
        delete body.plateNumber;
        delete body.serviceId;
        delete body.profilePicture;
      }
      const account = await apiRequest('/signup', { method: 'POST', body });
      navigate('/login', { state: { registered: true, username: account.username, generated: isDriver } });
    } catch (requestError) {
      setError(requestError.message || 'Unable to create your account.');
    } finally {
      setLoading(false);
    }
  };
  return (
    <main className="auth-page register-page">
      <AuthBrand
        kicker="ACCOUNT REGISTRATION"
        script="Your next ride starts here."
        title={['JOIN', 'SAKAY ALL']}
        text="Create a passenger account to book rides, or a driver account to serve passengers around Kalibo and Numancia."
        points={[
          ['bi-shield-check', 'Passwords are securely hashed'],
          ['bi-incognito', 'Passenger names are hidden from drivers'],
        ]}
      />
      <section className="auth-form-panel">
        <div className="auth-form-wrap register-wrap">
          <span className="eyebrow">CREATE ACCOUNT</span>
          <h2>Your details</h2>
          {error && (
            <div className="alert alert-danger" role="alert">
              <i className="bi bi-exclamation-circle" /> {error}
            </div>
          )}
          <form onSubmit={handleSignup} className="auth-form reg-form" noValidate>
            <fieldset>
              <legend>I am registering as</legend>
              <div className="role-picker">
                {[
                  ['passenger', 'bi-person', 'Passenger', 'Book tricycle rides'],
                  ['driver', 'bi-truck-front', 'Driver', 'Receive ride requests'],
                ].map(([value, icon, label, hint]) => (
                  <label key={value} className={form.role === value ? 'active' : ''}>
                    <input type="radio" name="role" value={value} checked={form.role === value} onChange={update('role')} />
                    <i className={`bi ${icon}`} />
                    <strong>{label}</strong>
                    <small>{hint}</small>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>Personal information</legend>
              <div className="reg-grid three">
                {input('reg-surname', 'Surname', 'surname', { autoComplete: 'family-name' })}
                {input('reg-first', 'First name', 'firstName', { autoComplete: 'given-name' })}
                {input('reg-middle', 'Middle name', 'middleName', { autoComplete: 'additional-name' })}
              </div>
              <div className="reg-grid two">
                {input('reg-age', 'Age', 'age', { type: 'number', min: '1', max: '120' })}
                <Field id="reg-sex" label="Sex">
                  <select id="reg-sex" className="form-select" value={form.sex} onChange={update('sex')}>
                    <option value="">Select</option>
                    <option>Male</option>
                    <option>Female</option>
                  </select>
                </Field>
              </div>
            </fieldset>
            <fieldset>
              <legend>Address</legend>
              {input('reg-street', 'Street', 'street', { autoComplete: 'address-line1' })}
              <div className="reg-grid two">
                {input('reg-barangay', 'Barangay', 'barangay')}
                {input('reg-city', 'City/Municipality', 'city', { autoComplete: 'address-level2' })}
              </div>
              <div className="reg-grid two">
                {input('reg-province', 'Province', 'province', { autoComplete: 'address-level1' })}
                {input('reg-zip', 'ZIP code', 'zipCode', { inputMode: 'numeric', maxLength: 4, autoComplete: 'postal-code' })}
              </div>
            </fieldset>
            {isDriver && (
              <fieldset className="driver-fields">
                <legend>Driver details</legend>
                <Field id="reg-service" label="Tricycle service destination">
                  <select id="reg-service" className="form-select" value={form.serviceId} onChange={update('serviceId')}>
                    <option value="">Select your service</option>
                    {['Kalibo', 'Numancia'].map((town) => (
                      <optgroup key={town} label={town}>
                        {services
                          .filter((s) => s.town === town)
                          .map((s) => (
                            <option key={s.serviceId} value={s.serviceId}>
                              {s.name}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                  </select>
                </Field>
                {selectedService && (
                  <p className="service-preview">
                    <span className="service-dot" style={{ background: colorHex(selectedService.color) }} /> {selectedService.name}
                    {selectedService.barangays?.length ? ` (${selectedService.barangays.join(', ')})` : ''} · plates start with{' '}
                    <strong>{selectedService.town[0]}-</strong>
                  </p>
                )}
                {input(
                  'reg-plate',
                  'Tricycle plate number',
                  'plateNumber',
                  {
                    placeholder: 'N-123',
                    maxLength: 5,
                    onChange: (e) => setForm({ ...form, plateNumber: e.target.value.toUpperCase() }),
                  },
                  'One letter for the municipality (K = Kalibo, N = Numancia), a dash, then 3 digits.',
                )}
                <Field id="reg-photo" label="Profile picture" hint="JPG or PNG, under 1 MB. Passengers see this when you're assigned.">
                  <div className="photo-picker">
                    {form.profilePicture ? (
                      <img src={form.profilePicture} alt="Your profile preview" />
                    ) : (
                      <span className="photo-empty">
                        <i className="bi bi-person-bounding-box" />
                      </span>
                    )}
                    <input id="reg-photo" className="form-control" type="file" accept="image/jpeg,image/png" onChange={handlePicture} />
                  </div>
                </Field>
              </fieldset>
            )}
            <fieldset>
              <legend>Account credentials</legend>
              {isDriver
                ? input(
                    'reg-username',
                    'Username',
                    'username',
                    {
                      value: driverUsername(form.firstName, form.surname),
                      placeholder: 'Fill in your first name and surname',
                      readOnly: true,
                      onChange: undefined,
                    },
                    'Made from your first name and surname. A number is added if another account already uses it.',
                  )
                : input('reg-username', 'Username', 'username', { autoComplete: 'username' })}
              <div className="reg-grid two">
                {input('reg-password', 'New password', 'password', { type: 'password', autoComplete: 'new-password' })}
                {input('reg-confirm', 'Confirm password', 'confirmPassword', { type: 'password', autoComplete: 'new-password' })}
              </div>
            </fieldset>
            <button className="btn btn-navy auth-submit" type="submit" disabled={loading}>
              {loading ? (
                <>
                  <span className="spinner-border spinner-border-sm" /> Creating account…
                </>
              ) : (
                <>
                  Create {isDriver ? 'Driver' : 'Passenger'} Account <i className="bi bi-arrow-right" />
                </>
              )}
            </button>
          </form>
          <p className="auth-switch">
            Already registered? <Link to="/login">Back to Sign In</Link>
          </p>
        </div>
      </section>
    </main>
  );
};
export default Signup;
