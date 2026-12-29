/**
 * Optional public configuration for the static frontend.
 *
 * Leave `registryApiUrl` empty to run offline format checks only (users can still
 * paste a proxy URL inside the UI's "Configure proxy" panel).
 *
 * After deploying worker/index.js to Cloudflare Workers, set this to your
 * deployed Worker URL (never put your data.gov.in API key here!):
 *
 *   registryApiUrl: 'https://cin-checker-proxy.<your-subdomain>.workers.dev'
 */
window.CIN_CHECKER_CONFIG = {
  registryApiUrl: '',
  mcaPortalUrl: 'https://www.mca.gov.in/content/mca/global/en/mca/master-data/MDS.html',
};
