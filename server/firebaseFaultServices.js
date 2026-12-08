import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';

export function getFaultServices(env) {
  const databaseURL = env.FIREBASE_DATABASE_URL || env.VITE_FIREBASE_DATABASE_URL;
  const serviceAccount = env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!databaseURL || (!serviceAccount && !env.GOOGLE_APPLICATION_CREDENTIALS)) {
    throw new Error('Missing Firebase server configuration.');
  }

  const name = 'technician-fault-queue';
  const app = getApps().find((candidate) => candidate.name === name) ?? initializeApp({
    databaseURL,
    credential: serviceAccount ? cert(JSON.parse(serviceAccount)) : applicationDefault(),
  }, name);
  return { auth: getAuth(app), db: getDatabase(app) };
}
