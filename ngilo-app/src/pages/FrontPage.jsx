import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Vehicles from '../components/Vehicles';
import photo1 from '../assets/imgs/front-1.jpg';
import photo2 from '../assets/imgs/front-2.jpg';
import photo3 from '../assets/imgs/front-3.png';
import photo4 from '../assets/imgs/front-4.jpg';
import photo5 from '../assets/imgs/front-5.jpg';
import photo6 from '../assets/imgs/front-6.webp';
const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:3001';
const photos = [
  [photo4, 'Blue and yellow tricycles under the Vibrant Kalibo arch'],
  [photo1, 'A green tricycle driver riding through a Kalibo street'],
  [photo2, 'An orange and white tricycle parked near a Kalibo church'],
  [photo5, 'Green Tigayon tricycles lined up on a wet street'],
  [photo3, 'Violet Pob. Kalibo tricycles on a city road'],
  [photo6, 'Green Numancia tricycles and drivers lined up along the road'],
];
const steps = [
  ['bi-geo-alt', 'Pick your route', 'Choose where you are from and where you want to go.'],
  ['bi-receipt', 'See your fare', 'Every ride and transfer is listed, with the total for your group.'],
  ['bi-person-check', 'Get a driver', 'An available driver from the right service is assigned for you.'],
  ['bi-flag', 'Ride and arrive', 'Follow each step until you reach your destination.'],
];
const reasons = [
  ['bi-cash-coin', 'Clear fares', 'No guessing. Fares follow the per-service rules for Kalibo and Numancia.'],
  ['bi-arrow-left-right', 'Transfers handled', 'Going from Kalibo to Numancia? We plan each tricycle you need.'],
  ['bi-palette', 'Colour-coded services', 'Know which tricycle to look for by its service colour.'],
  ['bi-shield-lock', 'Privacy first', 'Drivers only ever see a masked version of your name.'],
];
const cardSection = (extraClass, eyebrow, title, cards, numbered) => (
  <section className={`front-section${extraClass}`}>
    <div className="front-section-inner">
      <span className="eyebrow">{eyebrow}</span>
      <h2>{title}</h2>
      <div className="front-cards">
        {cards.map(([icon, heading, body], index) => (
          <article key={heading}>
            {numbered && <span className="front-step">{index + 1}</span>}
            <i className={`bi ${icon}`} />
            <h3>{heading}</h3>
            <p>{body}</p>
          </article>
        ))}
      </div>
    </div>
  </section>
);
function FrontPage() {
  const [services, setServices] = useState([]);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    fetch(`${API_URL}/api/services`)
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => setServices(list.filter((s) => s.active !== false)))
      .catch(() => setServices([]));
  }, []);
  const towns = ['Kalibo', 'Numancia'];
  return (
    <div className="front-page">
      <header className="front-nav">
        <a href="#home" className="front-brand">
          <span className="brand-mark">
            <i className="bi bi-pin-map-fill" />
          </span>{' '}
          SAKAY ALL
        </a>
        <button
          className="front-menu-toggle"
          type="button"
          aria-label="Open menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <i className={`bi ${menuOpen ? 'bi-x-lg' : 'bi-list'}`} />
        </button>
        <nav className={menuOpen ? 'open' : ''} aria-label="Front page">
          {['Home', 'About', 'Services'].map((label) => (
            <a key={label} href={`#${label.toLowerCase()}`} onClick={() => setMenuOpen(false)}>
              {label}
            </a>
          ))}
        </nav>
      </header>
      <section id="home" className="front-hero">
        <div className="front-grid" aria-hidden="false">
          {photos.map(([src, alt]) => (
            <img key={src} src={src} alt={alt} />
          ))}
        </div>
        <div className="front-hero-overlay" />
        <div className="front-hero-copy">
          <span className="eyebrow">WELCOME TO SAKAY ALL</span>
          <h1>Your Journey Around Kalibo and Numancia Starts Here.</h1>
          <p>
            Discover a convenient way to travel around Kalibo and Numancia. Find your tricycle service, choose your destination, and
            calculate your fare with Sakay All.
          </p>
          <div className="d-flex flex-wrap gap-2 justify-content-center">
            <Link to="/signup" className="btn btn-gold btn-lg">
              Start Your Journey <i className="bi bi-arrow-right" />
            </Link>
            <Link to="/login" className="btn btn-outline-light btn-lg">
              Login
            </Link>
          </div>
        </div>
      </section>
      <section id="about" className="front-section">
        <div className="front-section-inner two-col">
          <div>
            <span className="eyebrow">ABOUT US</span>
            <h2>A tricycle platform made for Aklan</h2>
          </div>
          <p>
            Sakay All connects passengers with registered tricycle drivers in Kalibo and Numancia. Passengers book rides and see their fare
            before they go. Drivers receive requests for their own service area and track their earnings. Everything runs on the same local
            service map and fare rules.
          </p>
        </div>
      </section>
      <section id="services" className="front-section alt">
        <div className="front-section-inner">
          <span className="eyebrow">TRICYCLE SERVICES</span>
          <h2>Service destinations</h2>
          {services.length === 0 ? (
            <p className="text-muted">Service list will appear when the Sakay All server is running.</p>
          ) : (
            <div className="front-services">
              {towns.map((town) => (
                <div key={town} className="front-service-group">
                  <h3>{town}</h3>
                  <div className="d-flex flex-wrap gap-2">
                    {services
                      .filter((s) => s.town === town)
                      .map((s) => (
                        <Vehicles key={s.serviceId} name={s.name} color={s.color} />
                      ))}
                  </div>
                  {services.some((s) => s.town === town && s.residential) && (
                    <small className="d-block mt-2 text-muted">
                      {services
                        .filter((s) => s.town === town && s.residential)
                        .flatMap((s) => s.barangays)
                        .join(', ')}{' '}
                      are residential / interior areas.
                    </small>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
      {cardSection('', 'HOW IT WORKS', 'Booking in four steps', steps, true)}
      {cardSection(' alt', 'WHY SAKAY ALL', 'Convenient and accessible', reasons, false)}
      <footer className="front-footer">© 2026 Sakay All. All Rights Reserved.</footer>
    </div>
  );
}
export default FrontPage;
