import citiesUrl from 'cities.json/cities.json?url';

const radians = Math.PI / 180;
const earthRadiusKm = 6371;
const maxDistanceKm = 50;
let cityData;

export async function findNearbyCity({ latitude, longitude }) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return '';

  try {
    cityData ??= fetch(citiesUrl, { signal: AbortSignal.timeout(15_000) }).then((response) => {
      if (!response.ok) throw new Error('Could not load city data.');
      return response.json();
    });
    const cities = await cityData;
    const latitudeRadians = latitude * radians;
    const cosLatitude = Math.cos(latitudeRadians);
    let closest = Math.sin(maxDistanceKm / (2 * earthRadiusKm)) ** 2;
    let name = '';

    for (const city of cities) {
      const cityLatitude = Number(city.lat) * radians;
      const latitudeComponent = Math.sin((cityLatitude - latitudeRadians) / 2) ** 2;
      if (latitudeComponent >= closest) continue;

      const longitudeComponent = Math.sin((Number(city.lng) - longitude) * radians / 2) ** 2;
      const distance = latitudeComponent + cosLatitude * Math.cos(cityLatitude) * longitudeComponent;
      if (distance < closest) {
        closest = distance;
        name = city.name;
      }
    }

    return name ? `Near ${name}`.slice(0, 200) : '';
  } catch {
    cityData = undefined;
    return '';
  }
}
