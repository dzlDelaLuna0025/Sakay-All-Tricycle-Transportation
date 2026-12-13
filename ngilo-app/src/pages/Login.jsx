import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
export function AuthBrand({ kicker, script, title, text, points }) {
  return (
    <section className="auth-brand-panel">
      <div className="auth-brand-top">
        <span className="brand-mark large">
          <i className="bi bi-pin-map-fill" />
        </span>
        <Link to="/" className="brand-kicker">
          {kicker}
        </Link>
      </div>
      <div className="auth-brand-copy">
        <p className="auth-script">{script}</p>
        <h1>
          {title[0]}
          <br />
          <span>{title[1]}</span>
        </h1>
        <p>{text}</p>
      </div>
      <div className="auth-service-list">
        {points.map(([icon, label]) => (
          <span key={label}>
            <i className={`bi ${icon}`} /> {label}
          </span>
        ))}
      </div>
    </section>
  );
}
const Login = ({ apiRequest }) => {
  const location = useLocation();
  const [username, setUsername] = useState(location.state?.username || '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const navigate = useNavigate();
  const handleLogin = async (event) => {
    event.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('Username and password are required.');
      return;
    }
    setLoading(true);
    try {
      const data = await apiRequest('/login', { method: 'POST', body: { username: username.trim(), password } });
      localStorage.setItem('user', JSON.stringify(data));
      navigate(data.home);
    } catch (requestError) {
      setError(requestError.message || 'Unable to sign in. Check that the API is running.');
    } finally {
      setLoading(false);
    }
  };
  return (
    <main className="auth-page">
      <AuthBrand
        kicker="KALIBO & NUMANCIA, AKLAN"
        script="Your Ride, Your Way."
        title={['SAKAY', 'ALL']}
        text="A simple online tricycle platform for convenient rides around Kalibo and Numancia, Aklan."
        points={[
          ['bi-check2-circle', '13 tricycle services, colour-coded'],
          ['bi-check2-circle', 'Automatic fares with transfers'],
          ['bi-check2-circle', 'Saved ride history'],
        ]}
      />
      <section className="auth-form-panel">
        <div className="auth-form-wrap">
          <span className="eyebrow">WELCOME BACK</span>
          <h2>Sign in to your account</h2>
          <p className="auth-subtitle">Passengers, drivers and the administrator all sign in here.</p>
          {location.state?.registered && (
            <div className="alert alert-success" role="status">
              <i className="bi bi-check-circle" /> Account created.{' '}
              {location.state.generated ? (
                <>
                  Your username is <strong>{location.state.username}</strong>. Sign in with it and your password.
                </>
              ) : (
                'You can now sign in.'
              )}
            </div>
          )}
          {error && (
            <div className="alert alert-danger" role="alert">
              <i className="bi bi-exclamation-circle" /> {error}
            </div>
          )}
          <form onSubmit={handleLogin} className="auth-form">
            <label htmlFor="login-username" className="w-100 text-start">
              Username
            </label>
            <div className="input-with-icon">
              <i className="bi bi-person" />
              <input
                id="login-username"
                type="text"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="username"
                placeholder="Enter your username"
                autoFocus
              />
            </div>
            <label htmlFor="login-password" className="w-100 text-start">
              Password
            </label>
            <div className="input-with-icon">
              <i className="bi bi-key" />
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                placeholder="Enter your password"
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                <i className={`bi ${showPassword ? 'bi-eye-slash' : 'bi-eye'}`} />
              </button>
            </div>
            <button className="btn btn-navy auth-submit" type="submit" disabled={loading}>
              {loading ? (
                <>
                  <span className="spinner-border spinner-border-sm" /> Signing in…
                </>
              ) : (
                <>
                  Sign In <i className="bi bi-arrow-right" />
                </>
              )}
            </button>
          </form>
          <p className="auth-switch">
            New to Sakay All? <Link to="/signup">Create Account</Link>
          </p>
          <p className="auth-switch">
            <Link to="/">
              <i className="bi bi-arrow-left" /> Back to home
            </Link>
          </p>
          <p className="validation-note">This is for School Project purposes only.</p>
        </div>
      </section>
    </main>
  );
};
export default Login;
