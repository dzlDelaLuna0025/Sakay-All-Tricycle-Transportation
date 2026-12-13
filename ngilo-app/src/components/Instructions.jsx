import React from 'react';

const steps = [
  ['Choose your route', 'Tell us where you are from and where you want to go in Kalibo or Numancia.'],
  ['Review the fare', 'See each tricycle ride, any transfers, and the total for your group.'],
  ['Get your drivers', 'A random available driver from the right service is assigned for each ride.'],
  ['Follow live updates', 'Your driver updates the ride from Accepted to Completed.'],
];

function Instructions() {
  return (
    <section className="content-card instructions-card">
      <div className="section-heading">
        <div>
          <span className="eyebrow">HOW IT WORKS</span>
          <h2>From pickup to drop-off</h2>
        </div>
      </div>
      <div className="instruction-grid">
        {steps.map(([title, description], index) => (
          <div className="instruction-step" key={title}>
            <span>{String(index + 1).padStart(2, '0')}</span>
            <div>
              <strong>{title}</strong>
              <p>{description}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export default Instructions;
