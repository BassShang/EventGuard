export function isFileUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    return new URL(rawUrl).protocol === 'file:';
  } catch {
    return false;
  }
}

export function isGuardableUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'file:'
    );
  } catch {
    return false;
  }
}

export function normalizeUrl(rawUrl) {
  if (!isGuardableUrl(rawUrl)) return null;
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = '';
    return parsed.href;
  } catch {
    return null;
  }
}

export function isLanUrl(rawUrl) {
  if (!isGuardableUrl(rawUrl)) return false;
  try {
    const { hostname } = new URL(rawUrl);
    const host = hostname.toLowerCase();
    if (host === 'localhost' || host === '::1' || host === '[::1]') return true;
    if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    const m172 = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
    if (m172) {
      const second = Number(m172[1]);
      if (second >= 16 && second <= 31) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function parseUrlParts(rawUrl) {
  if (!isGuardableUrl(rawUrl)) return null;
  try {
    const parsed = new URL(rawUrl);
    return {
      protocol: parsed.protocol,
      host: parsed.hostname,
      port: parsed.port,
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
      isLan: isLanUrl(rawUrl),
      isFile: parsed.protocol === 'file:',
    };
  } catch {
    return null;
  }
}

export function parseGateTarget(search, hash = '') {
  if (typeof search !== 'string' || !search.startsWith('?target=')) {
    return null;
  }
  const rawTarget = search.slice('?target='.length);
  if (!isGuardableUrl(rawTarget)) return null;
  const suffix = typeof hash === 'string' && hash.startsWith('#') ? hash : '';
  return rawTarget + suffix;
}
