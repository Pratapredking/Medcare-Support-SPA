import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { getFaultServices } from './server/firebaseFaultServices.js';
import { createTechnicianFaultsHandler } from './server/technicianFaults.js';

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const handler = createTechnicianFaultsHandler(() => getFaultServices(env));
  const mountQueue = (server) => { server.middlewares.use('/api/technician/faults', handler); };
  return {
    plugins: [react(), { name: 'technician-fault-queue', configureServer: mountQueue, configurePreviewServer: mountQueue }],
    server: { host: '0.0.0.0' },
  };
});
