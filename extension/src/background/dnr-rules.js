export const GATE_CATCH_ALL_RULE_ID = 1;
export const DYNAMIC_ALLOW_BASE_ID = 1000;
export const SESSION_ALLOW_BASE_ID = 100000;

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildExactUrlCondition(normalizedUrl, extra = {}) {
  const base = {
    resourceTypes: ['main_frame'],
    requestMethods: ['get'],
    ...extra,
  };

  if (/[*^|]/.test(normalizedUrl)) {
    base.regexFilter = `^${escapeRegex(normalizedUrl)}$`;
    base.isUrlFilterCaseSensitive = true;
  } else {
    base.urlFilter = `|${normalizedUrl}|`;
    base.isUrlFilterCaseSensitive = true;
  }

  return base;
}

export function buildDynamicRules({ masterEnabled, gatePageUrl, urlPolicies = {} }) {
  if (!masterEnabled) return [];

  const rules = [
    {
      id: GATE_CATCH_ALL_RULE_ID,
      priority: 1,
      action: {
        type: 'redirect',
        redirect: {
          regexSubstitution: `${gatePageUrl}?target=\\0`,
        },
      },
      condition: {
        regexFilter: '^https?://.*',
        resourceTypes: ['main_frame'],
        requestMethods: ['get'],
      },
    },
  ];

  const urls = Object.keys(urlPolicies).filter(
    (u) => u.startsWith('http://') || u.startsWith('https://')
  );
  urls.forEach((normalizedUrl, idx) => {
    rules.push({
      id: DYNAMIC_ALLOW_BASE_ID + idx,
      priority: 2,
      action: { type: 'allow' },
      condition: buildExactUrlCondition(normalizedUrl),
    });
  });

  return rules;
}

export function buildSessionAllowRule({ ruleId, tabId, normalizedUrl }) {
  return {
    id: ruleId,
    priority: 2,
    action: { type: 'allow' },
    condition: buildExactUrlCondition(normalizedUrl, { tabIds: [tabId] }),
  };
}
