type OriginEnvironment = {
  [key: string]: string | undefined;
  APP_ORIGIN?: string;
  VERCEL?: string;
  VERCEL_ENV?: string;
  VERCEL_URL?: string;
  VERCEL_BRANCH_URL?: string;
};

function configuredOrigin(value: string | undefined): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.origin;
  } catch { /* Invalid configuration must fail closed, rather than throw a 500. */ }
}

function previewOrigin(host: string | undefined): string | undefined {
  if (!host || !/^[a-z\d.-]+$/i.test(host)) return;
  if (host.split('.').some(label => label.length > 63 || !/^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(label))) return;
  return configuredOrigin('https://' + host);
}

// Trust explicit server configuration only. Never infer an allowlist from Host,
// X-Forwarded-Host, the request URL, or a wildcard *.vercel.app rule.
export function isAllowedRequestOrigin(origin: string | null, env: OriginEnvironment): boolean {
  if (!origin || origin === 'null') return false;
  const allowed = [configuredOrigin(env.APP_ORIGIN)];
  if (env.VERCEL === '1' && env.VERCEL_ENV === 'preview') {
    allowed.push(previewOrigin(env.VERCEL_URL), previewOrigin(env.VERCEL_BRANCH_URL));
  }
  return allowed.some(value => value !== undefined && origin === value);
}
