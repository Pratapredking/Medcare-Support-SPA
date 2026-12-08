import { getFaultServices } from '../../server/firebaseFaultServices.js';
import { createTechnicianFaultsHandler } from '../../server/technicianFaults.js';

export default createTechnicianFaultsHandler(() => getFaultServices(process.env));
