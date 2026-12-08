const radians = Math.PI / 180;
const earthRadiusKm = 6371;

export function hasCoordinates(location) {
  return Number.isFinite(location?.latitude) && Math.abs(location.latitude) <= 90
    && Number.isFinite(location?.longitude) && Math.abs(location.longitude) <= 180;
}

function hasRange(report) {
  return Number.isFinite(report?.technicianLocationRange) && report.technicianLocationRange >= 0
    && (report.technicianLocationRangeUnit ?? 'km') === 'km';
}

export function isWithinTechnicianRange(report, doctorLocation, technicianLocation) {
  if (!hasRange(report) || !hasCoordinates(doctorLocation) || !hasCoordinates(technicianLocation)) return false;

  const latitude1 = doctorLocation.latitude * radians;
  const latitude2 = technicianLocation.latitude * radians;
  const halfLatitudeDifference = (latitude2 - latitude1) / 2;
  const halfLongitudeDifference = (technicianLocation.longitude - doctorLocation.longitude) * radians / 2;
  const haversine = Math.sin(halfLatitudeDifference) ** 2
    + Math.cos(latitude1) * Math.cos(latitude2) * Math.sin(halfLongitudeDifference) ** 2;
  const distanceKm = 2 * earthRadiusKm * Math.asin(Math.sqrt(Math.min(1, haversine)));

  return distanceKm <= report.technicianLocationRange;
}

async function read(ref) {
  return (await ref.get()).val();
}

function queueRecord(report) {
  const { equipmentId, hospitalId, hospitalName, device, faultTitle, description, status,
    reportedById, doctorEmail, technicianId, createdAt, approvedAt, technicianLocationRange,
    technicianLocationRangeUnit } = report;
  return { equipmentId, hospitalId, hospitalName, device, faultTitle, description, status,
    reportedById, doctorEmail, technicianId, createdAt, approvedAt, technicianLocationRange,
    technicianLocationRangeUnit };
}

async function listFaults(db, technicianId) {
  const faults = db.ref('faultReports');
  const [location, approved] = await Promise.all([
    read(db.ref(`userLocations/${technicianId}`)),
    read(faults.orderByChild('technicianId').equalTo(technicianId)),
  ]);
  const reports = Object.entries(approved ?? {})
    .filter(([, report]) => report?.device && ['Approved', 'Accepted'].includes(report.status));
  const needsLocation = !hasCoordinates(location);

  if (!needsLocation) {
    const pending = Object.entries(await read(faults.orderByChild('status').equalTo('Pending')) ?? {})
      .filter(([, report]) => report?.device && report.reportedById && hasRange(report));
    const doctorIds = [...new Set(pending.map(([, report]) => report.reportedById))];
    const doctorLocations = new Map(await Promise.all(doctorIds.map(async (id) => [id, await read(db.ref(`userLocations/${id}`))])));
    reports.push(...pending.filter(([, report]) => isWithinTechnicianRange(report, doctorLocations.get(report.reportedById), location)));
  }

  return { reports: Object.fromEntries(reports.map(([id, report]) => [id, queueRecord(report)])), needsLocation };
}

function respond(response, status, payload) {
  response.statusCode = status;
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(payload));
}

export function createTechnicianFaultsHandler(getServices) {
  return async function technicianFaults(request, response) {
    if (request.method !== 'GET' && request.method !== 'PATCH') {
      response.setHeader('Allow', 'GET, PATCH');
      return respond(response, 405, { error: 'Method not allowed.' });
    }
    const token = /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (!token) return respond(response, 401, { error: 'Please sign in to view fault reports.' });

    let services;
    try {
      services = getServices();
    } catch {
      return respond(response, 503, { error: 'The technician queue requires Firebase server credentials.' });
    }

    const { auth, db } = services;
    let account;
    try {
      account = await auth.verifyIdToken(token);
    } catch {
      return respond(response, 401, { error: 'Your session expired. Please sign in again.' });
    }

    try {
      const profile = await read(db.ref(`userProfiles/${account.uid}`));
      if (profile?.role !== 'technician') return respond(response, 403, { error: 'Technician access is required.' });

      if (request.method === 'GET') return respond(response, 200, await listFaults(db, account.uid));

      const reportId = new URL(request.url, 'http://localhost').searchParams.get('reportId');
      if (!reportId || !/^[\w-]+$/.test(reportId)) return respond(response, 400, { error: 'Select a valid fault report.' });

      const ref = db.ref(`faultReports/${reportId}`);
      const report = await read(ref);
      const unavailable = { error: 'This report is no longer available in your queue.' };
      if (report?.status !== 'Pending' || !report.reportedById || !hasRange(report)) return respond(response, 404, unavailable);

      const [doctorLocation, technicianLocation] = await Promise.all([
        read(db.ref(`userLocations/${report.reportedById}`)),
        read(db.ref(`userLocations/${account.uid}`)),
      ]);
      if (!isWithinTechnicianRange(report, doctorLocation, technicianLocation)) return respond(response, 404, unavailable);

      const approval = { status: 'Approved', technicianId: account.uid, technicianEmail: account.email ?? profile.email ?? '', approvedAt: new Date().toISOString() };
      const result = await ref.transaction((current) => {
        if (current == null) return null;
        if (current?.status !== 'Pending' || current.reportedById !== report.reportedById
          || !isWithinTechnicianRange(current, doctorLocation, technicianLocation)) return undefined;
        return { ...current, ...approval };
      });
      if (!result.committed || !result.snapshot.exists()) return respond(response, 409, unavailable);
      return respond(response, 200, approval);
    } catch {
      return respond(response, 502, { error: 'Unable to access the technician fault queue. Please try again.' });
    }
  };
}
