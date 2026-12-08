import './App.css';
import { cloneElement } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import FrontPage from './pages/FrontPage';
import Home from './pages/Home';
import DriverDashboard from './pages/DriverDashboard';
import Profile from './pages/Profile';
import Register from './pages/Register';
import Login from './pages/Login';
import { roleHome } from './components/format';

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:3001';

function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem('user'));
  } catch {
    localStorage.removeItem('user');
    return null;
  }
}

async function apiRequest(path, options = {}) {
  const user = getStoredUser();
  const headers = { ...(options.headers || {}) };
  if (options.body) headers['Content-Type'] = 'application/json';
  if (user?.token) headers.Authorization = `Bearer ${user.token}`;

  let response;
  try {
    response = await fetch(`${API_URL}/api${path}`, {
      ...options,
      headers,
      body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body,
    });
  } catch {
    throw new Error('Cannot reach the Sakay All server. Make sure ngilo-api is running.');
  }
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!response.ok) {
    if (response.status === 401 && user?.token && path !== '/login') {
      localStorage.removeItem('user');
      window.location.assign('/login');
    }
    const error = new Error(data?.error || 'The server could not complete your request.');
    error.status = response.status;
    throw error;
  }
  return data;
}

function RequireAuth({ children, role }) {
  const user = getStoredUser();
  if (!user?.token) return <Navigate to="/login" replace />;
  if (role && user.role !== role) return <Navigate to={roleHome(user.role)} replace />;
  return cloneElement(children, { user });
}

// Signed-in users who open the login or sign-up page go straight to their dashboard.
function GuestOnly({ children }) {
  const user = getStoredUser();
  if (user?.token) return <Navigate to={roleHome(user.role)} replace />;
  return children;
}

function App() {
  return (
    <Router>
      <Routes>
        <Route path="/" element={<FrontPage />} />
        <Route
          path="/login"
          element={
            <GuestOnly>
              <Login apiRequest={apiRequest} />
            </GuestOnly>
          }
        />
        <Route
          path="/signup"
          element={
            <GuestOnly>
              <Register apiRequest={apiRequest} />
            </GuestOnly>
          }
        />
        <Route
          path="/home"
          element={
            <RequireAuth role="passenger">
              <Home apiRequest={apiRequest} />
            </RequireAuth>
          }
        />
        <Route
          path="/admin"
          element={
            <RequireAuth role="admin">
              <Home apiRequest={apiRequest} />
            </RequireAuth>
          }
        />
        <Route
          path="/driver"
          element={
            <RequireAuth role="driver">
              <DriverDashboard apiRequest={apiRequest} />
            </RequireAuth>
          }
        />
        <Route
          path="/profile"
          element={
            <RequireAuth>
              <Profile apiRequest={apiRequest} />
            </RequireAuth>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Router>
  );
}

export default App;
