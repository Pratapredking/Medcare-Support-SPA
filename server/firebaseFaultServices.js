import { createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';
import { JWT } from 'google-auth-library';

const firebaseScopes = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/firebase.database',
  'https://www.googleapis.com/auth/firebase.messaging',
  'https://www.googleapis.com/auth/identitytoolkit',
  'https://www.googleapis.com/auth/userinfo.email',
];

function serviceAccountOptions(serviceAccountJson) {
  const account = JSON.parse(serviceAccountJson);
  const projectId = account?.project_id ?? account?.projectId;
  const email = account?.client_email ?? account?.clientEmail;
  const key = account?.private_key ?? account?.privateKey;
  if (![projectId, email, key].every((value) => typeof value === 'string' && value.trim())) {
    throw new Error('Firebase service account requires a project ID, client email, and private key.');
  }
  createPrivateKey(key);

  // Construct the service-account client directly to avoid Firebase Admin's deprecated fromJSON call.
  const client = new JWT({ email, key, keyId: account.private_key_id, scopes: firebaseScopes });
  return {
    projectId,
    credential: {
      async getAccessToken() {
        const { token } = await client.getAccessToken();
        const expiresAt = client.credentials.expiry_date;
        if (!token || !Number.isFinite(expiresAt)) {
          throw new Error('Google did not return a Firebase access token with an expiration.');
        }
        return { access_token: token, expires_in: Math.floor((expiresAt - Date.now()) / 1000) };
      },
    },
  };
}

export function getFaultServices(env) {
  const databaseURL = env.FIREBASE_DATABASE_URL || env.VITE_FIREBASE_DATABASE_URL;
  const serviceAccount = env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const serviceAccountPath = env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!databaseURL || (!serviceAccount && !serviceAccountPath)) {
    throw new Error('Missing Firebase server configuration.');
  }

  // Vite's loadEnv() returns GOOGLE_APPLICATION_CREDENTIALS in the supplied env
  // object, but it does not add it to process.env. applicationDefault() only
  // consults process.env, so local technician requests were initialized without
  // the configured service account and valid ID tokens were reported as expired.
  const credential = serviceAccount
    ? serviceAccountOptions(serviceAccount)
    : serviceAccountOptions(readFileSync(serviceAccountPath, 'utf8'));

  const name = 'technician-fault-queue';
  const app = getApps().find((candidate) => candidate.name === name) ?? initializeApp({
    databaseURL,
    ...credential,
  }, name);
  return { auth: getAuth(app), db: getDatabase(app) };
}
