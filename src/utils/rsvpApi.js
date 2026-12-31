export const API_BASE_URL = import.meta.env.DEV
  ? "http://localhost:3000"
  : "https://api.awense.com";
export const VISIT_ENDPOINT = `${API_BASE_URL}/wedding/visit`;
export const RSVP_ENDPOINT = `${API_BASE_URL}/wedding/rsvp`;
export const RSVP_STATUS_ENDPOINT = `${RSVP_ENDPOINT}/status`;
export const RSVP_PREFLIGHT_ENDPOINT = `${RSVP_ENDPOINT}/preflight`;

/** The server's reference for a request that failed on its side (5xx), else "". */
export const errorReference = (response) =>
  (response.status >= 500 && response.headers.get("X-Request-Id")) || "";
