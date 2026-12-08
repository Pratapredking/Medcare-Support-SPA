const FIREBASE_API_KEY = process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY;
const FIREBASE_DATABASE_URL = (process.env.FIREBASE_DATABASE_URL || process.env.VITE_FIREBASE_DATABASE_URL || '').replace(/\/$/, '');

function sendJson(response, status, payload) {
  response.status(status);
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.json(payload);
}

async function readJson(response, fallback) {
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload?.error?.message || payload?.error || fallback;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return payload;
}

function firebaseUrl(path, idToken) {
  return `${FIREBASE_DATABASE_URL}/${path}.json?auth=${encodeURIComponent(idToken)}`;
}

function parseBearerToken(request) {
  const authorization = request.headers.authorization || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || '';
}

function normalizedStatus(value) {
  if (!value) return '';
  const status = String(value).trim().toLowerCase();
  if (status === 'pending') return 'Pending';
  if (status === 'approved' || status === 'accepted') return 'Approved';
  return null;
}

function reportList(payload, doctorId, status, hospitalId) {
  if (!payload || typeof payload !== 'object') return [];
  return Object.entries(payload)
    .map(([id, report]) => ({
      id,
      hospitalId: report?.hospitalId || '',
      hospitalName: report?.hospitalName || '',
      equipmentId: report?.equipmentId || '',
      medicalEquipmentName: report?.device || '',
      faultTitle: report?.faultTitle || '',
      description: report?.description || '',
      ...(Number.isFinite(report?.technicianLocationRange) ? {
        technicianLocationRange: report.technicianLocationRange,
        technicianLocationRangeUnit: report.technicianLocationRangeUnit ?? 'km',
      } : {}),
      status: report?.status === 'Approved' || report?.status === 'Accepted' ? 'Approved' : 'Pending',
      createdAt: report?.createdAt || '',
      approvedAt: report?.approvedAt || '',
      technicianEmail: report?.technicianEmail || '',
      reportedById: report?.reportedById || '',
    }))
    .filter((report) => report.medicalEquipmentName && report.reportedById === doctorId)
    .filter((report) => !status || report.status === status)
    .filter((report) => !hospitalId || report.hospitalId === hospitalId)
    .map(({ reportedById: _reportedById, ...report }) => report)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export default async function handler(request, response) {
  if (request.method === 'OPTIONS') {
    response.setHeader('Allow', 'GET, OPTIONS');
    response.status(204).end();
    return;
  }
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET, OPTIONS');
    sendJson(response, 405, { error: 'Method not allowed. Use GET.' });
    return;
  }
  if (!FIREBASE_API_KEY || !FIREBASE_DATABASE_URL) {
    sendJson(response, 500, { error: 'Firebase server environment variables are not configured.' });
    return;
  }

  const idToken = parseBearerToken(request);
  if (!idToken) {
    sendJson(response, 401, { error: 'Missing Authorization header. Use Bearer <FIREBASE_ID_TOKEN>.' });
    return;
  }
  if (idToken.startsWith('AIza')) {
    sendJson(response, 401, { error: 'A Firebase Web API key cannot authenticate a doctor. Use the signed-in doctor user ID token.' });
    return;
  }

  const status = normalizedStatus(request.query?.status);
  const hospitalId = String(request.query?.hospitalId || '').trim();
  if (status === null) {
    sendJson(response, 400, { error: 'Invalid status. Use Pending or Approved.' });
    return;
  }

  try {
    const identityResponse = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_API_KEY)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    const identity = await readJson(identityResponse, 'Invalid or expired Firebase ID token.');
    const doctor = identity?.users?.[0];
    if (!doctor?.localId) {
      sendJson(response, 401, { error: 'Invalid or expired Firebase ID token.' });
      return;
    }

    const [profileResponse, mappingResponse, reportsResponse] = await Promise.all([
      fetch(firebaseUrl(`userProfiles/${encodeURIComponent(doctor.localId)}`, idToken)),
      fetch(firebaseUrl(`doctorHospitalMappings/${encodeURIComponent(doctor.localId)}`, idToken)),
      fetch(`${firebaseUrl('faultReports', idToken)}&orderBy=%22reportedById%22&equalTo=${encodeURIComponent(JSON.stringify(doctor.localId))}`),
    ]);
    const [profile, mapping, reports] = await Promise.all([
      readJson(profileResponse, 'Unable to read the doctor profile.'),
      readJson(mappingResponse, 'Unable to read hospital assignments.'),
      readJson(reportsResponse, 'Unable to read fault reports.'),
    ]);

    if (profile?.role !== 'doctor') {
      sendJson(response, 403, { error: 'This endpoint is available only to Doctor accounts.' });
      return;
    }
    const assignedHospitalIds = Array.isArray(mapping?.hospitalIds) ? mapping.hospitalIds.filter(Boolean) : [];
    if (hospitalId && !assignedHospitalIds.includes(hospitalId)) {
      sendJson(response, 403, { error: 'The requested hospital is not assigned to this doctor.' });
      return;
    }

    const faults = reportList(reports, doctor.localId, status, hospitalId);
    sendJson(response, 200, {
      doctor: { id: doctor.localId, email: doctor.email || profile.email || '' },
      filters: { status: status || null, hospitalId: hospitalId || null },
      assignedHospitalIds,
      count: faults.length,
      faults,
    });
  } catch (error) {
    const statusCode = error?.status === 401 || error?.status === 403 ? error.status : 502;
    sendJson(response, statusCode, { error: statusCode === 502 ? 'Unable to retrieve doctor fault reports.' : error.message });
  }
}
