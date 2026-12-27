// The contract between the elf (decides, holds connectors) and the scout (reads the web, holds nothing).

export const KINDS = ['price_below', 'new_release', 'text_appears'];
export const METHODS = ['api', 'json_ld', 'text_rule', 'model'];
export const SCOUT_ERRORS = [
  'invalid_url', 'dns_failed', 'timeout', 'too_large', 'http_error',
  'blocked_by_site', 'not_html', 'policy_denied', 'internal',
];

export const LIMITS = {
  maxBytes: 2_000_000,
  timeoutS: 20,
  maxRedirects: 3,
  excerptChars: 8_000,
  quoteChars: 200,
  labelChars: 120,
  candidates: 20,
  responseBytes: 64 * 1024,
};

export const JOB_PATH = '/job';
export const HEALTH_PATH = '/health';
export const RESET_PATH = '/reset';
