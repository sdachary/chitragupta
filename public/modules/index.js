// Module index - will aggregate all route modules
// For now, we'll keep the existing worker structure and gradually extract modules

// This file will eventually import all feature modules and register their routes
// with the main Hono app

export { default } from './utils/supabase.js';
// Other imports will be added as modules are extracted