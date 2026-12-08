import { useEffect, useRef, useState } from 'react';

const LOCATION_SEND_MS = 10000;

function useDriverLocation(apiRequest, sharing) {
  const [myLocation, setMyLocation] = useState(null);
  const [locationState, setLocationState] = useState('idle');
  const lastSentRef = useRef(0);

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
    lastSentRef.current = 0;
    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const { latitude, longitude, accuracy, heading } = position.coords;
        const point = {
          location: { lat: latitude, lng: longitude },
          accuracy,
          heading: Number.isFinite(heading) ? heading : null,
        };
        setMyLocation(point);
        setLocationState('on');
        const now = Date.now();
        if (now - lastSentRef.current >= LOCATION_SEND_MS) {
          lastSentRef.current = now;
          apiRequest('/driver/location', {
            method: 'PUT',
            body: { lat: latitude, lng: longitude, accuracy, heading: point.heading },
          }).catch(() => {});
        }
      },
      (geoError) => setLocationState(geoError.code === 1 ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [sharing, apiRequest]);

  return { myLocation, locationState };
}

export default useDriverLocation;
