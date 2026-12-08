import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, MapPin } from 'lucide-react';
import { getAccountLocation, saveAccountLocation } from './api';
import { findNearbyCity } from './nearbyCity';

function getCurrentPosition() {
  if (!window.isSecureContext) {
    throw new Error('Open the app over HTTPS or localhost to use your device location.');
  }
  if (!navigator.geolocation) {
    throw new Error('This browser does not support location sharing.');
  }

  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, ({ code }) => {
      const messages = {
        1: 'Location access was denied. Allow location access in your browser and try again.',
        2: 'Your device could not determine its location. Check that location services are enabled.',
        3: 'Finding your location took too long. Try again.',
      };
      reject(new Error(messages[code] || 'Could not determine your location. Try again.'));
    }, { enableHighAccuracy: true, timeout: 15_000 });
  });
}

async function findPlaceName(latitude, longitude, signal) {
  const params = new URLSearchParams({ latitude, longitude, localityLanguage: 'en' });
  try {
    const response = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?${params}`, {
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
    });
    if (!response.ok) return '';
    const { locality, city, principalSubdivision, countryName } = await response.json();
    return ([locality, city, principalSubdivision, countryName]
      .find((name) => typeof name === 'string' && name.trim()) || '').trim().slice(0, 200);
  } catch {
    return '';
  }
}

export default function AccountLocation({ session, onSaved }) {
  const [location, setLocation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const lifetime = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    lifetime.current = signal;
    getAccountLocation(session, AbortSignal.any([signal, AbortSignal.timeout(12_000)]))
      .then(async (saved) => {
        if (signal.aborted) return;
        if (saved && !saved.label) {
          const label = await findNearbyCity(saved);
          if (!signal.aborted) setLocation({ ...saved, label });
        } else {
          setLocation(saved);
        }
      })
      .catch(() => { if (!signal.aborted) setError('Could not load your saved location. Reload the page or sign in again.'); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [session]);

  async function updateLocation() {
    const signal = lifetime.current;
    setError('');
    setSaving(true);
    try {
      const { coords: { latitude, longitude, accuracy }, timestamp } = await getCurrentPosition();
      if (signal.aborted) return;
      let label = await findPlaceName(latitude, longitude, signal);
      if (!signal.aborted && !label) label = await findNearbyCity({ latitude, longitude });
      if (signal.aborted) return;

      const next = { latitude, longitude, accuracy, capturedAt: timestamp, ...(label ? { label } : {}) };
      try {
        await saveAccountLocation(session, next, AbortSignal.any([signal, AbortSignal.timeout(12_000)]));
      } catch {
        throw new Error('Could not save your location. Try again or sign in again if your session expired.');
      }
      if (!signal.aborted) {
        setLocation(next);
        onSaved?.();
      }
    } catch (failure) {
      if (!signal.aborted) setError(failure.message);
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }

  const savedLabel = location && (location.label || 'Place name unavailable');
  let place = savedLabel || (error ? 'Location unavailable' : 'No location saved');
  if (loading) place = 'Loading saved location…';
  if (saving) place = 'Finding and saving location…';

  return (
    <section className="account-location" aria-labelledby="account-location-title">
      <div className="account-location__pill">
        <MapPin size={24} aria-hidden="true" />
        <div className="account-location__details">
          <h2 id="account-location-title">Your Current Location</h2>
          <p role="status">{place}</p>
        </div>
        <button type="button" className="button button--secondary account-location__button" onClick={updateLocation} disabled={loading || saving} aria-describedby="account-location-privacy">
          {saving && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
          {location ? 'Update location' : 'Use my location'}
        </button>
      </div>
      <p id="account-location-privacy" className="account-location__note">Save your device location to your account. BigDataCloud uses your coordinates to find the place name.</p>
      {error && <p className="account-location__error" role="alert">{error}</p>}
    </section>
  );
}
