/**
 * Public configuration for the static frontend.
 *
 * Points to the deployed Cloudflare Worker proxy that keeps your
 * DATA_GOV_API_KEY secret on the server side and enables CORS for GitHub Pages.
 * Never put your data.gov.in API key in this file!
 */
window.CIN_CHECKER_CONFIG = {
  registryApiUrl: 'https://cin-checker-proxy.cin-checker-jyotishka.workers.dev',
  mcaPortalUrl: 'https://www.mca.gov.in/content/mca/global/en/mca/master-data/MDS.html',
};
