// The only copy of Kareer's public origins. tools/build.js, the Worker, the site and
// the extension all import these. Production builds can override the production
// gateway with the KAREER_GATEWAY_ORIGIN build environment variable.
export const STAGING_GATEWAY_ORIGIN = 'https://kareer-gateway-staging.amromousa8.workers.dev';
export const PRODUCTION_GATEWAY_ORIGIN = 'https://api.kareer.cc';
export const SITE_ORIGIN = 'https://kareer.cc';
export const SUPPORT_EMAIL = 'support@kareer.cc';
