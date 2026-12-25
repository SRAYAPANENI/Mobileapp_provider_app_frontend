// Single source of truth for the backend URL.
// Both api.ts and background-location.ts import from here — update ngrok
// in exactly one place instead of two.

// Your machine's LAN IP for physical device testing — phone must be on the
// same WiFi as this machine. Must match the customer app's DEV_LAN_IP.
const DEV_LAN_IP = '192.168.1.6';
// const DEV_URL = `http://${DEV_LAN_IP}:8000/v1`;

// TEMPORARY ngrok tunnel — lets a release APK reach the local backend over
// mobile data/any network, not just the same WiFi as DEV_LAN_IP.
// Previous accounts' URLs — each hit its monthly bandwidth cap (ERR_NGROK_725):
// const NGROK_URL = 'https://underrate-snowfield-chemist.ngrok-free.dev/v1';
// const NGROK_URL = 'https://lavender-strife-monopoly.ngrok-free.dev/v1';
const NGROK_URL = 'https://dill-unstirred-amply.ngrok-free.dev/v1';
// Dodorez API on AWS (Mumbai) — see skofy-backend/deploy/README.md.
// No laptop or ngrok tunnel needed. Switch back to NGROK_URL to test
// against a local backend. Must match the customer app's BASE_URL.
const AWS_URL = 'https://13-207-52-180.sslip.io/v1';
// The UI test build (ui-tests/build-apk.js) points at the backend on the test
// PC instead. Only an address on that PC is accepted, so a stray variable can
// never send a real build somewhere else.
const UI_TEST_URL = process.env.EXPO_PUBLIC_UI_TEST_API_URL;
const isTestPcUrl = (url?: string): url is string =>
  !!url && /^http:\/\/(10\.0\.2\.2|127\.0\.0\.1|localhost)(:\d+)?\/v1$/.test(url);
export const API_BASE_URL = isTestPcUrl(UI_TEST_URL) ? UI_TEST_URL : AWS_URL;

// Where someone gets the Dodorez Pro app — in invites sent from a phone.
// Update when the app is published (and its package id is final).
export const PRO_APP_DOWNLOAD_URL = 'https://play.google.com/store/apps/details?id=com.anonymous.skofyserviceproviderapp';
