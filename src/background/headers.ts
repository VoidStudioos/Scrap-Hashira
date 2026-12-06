import { parseDnrRequestHeaders } from '../utils/headers';

const HEADER_RULE_ID = 1001;

function extractApprovedHostnames(origins: string[] = []): string[] {
  const domains = new Set<string>();
  for (const pattern of origins) {
    if (!pattern || pattern.includes('*://') || pattern.includes('://*')) continue;
    try {
      const cleaned = pattern.replace(/\/\*$/, '');
      const u = new URL(cleaned);
      if (u.hostname && !u.hostname.includes('*')) {
        domains.add(u.hostname);
      }
    } catch {
      /* skip invalid origin pattern */
    }
  }
  return [...domains].slice(0, 50);
}

/**
 * Synchronizes Chrome MV3 declarativeNetRequest dynamic header rules using
 * `declarativeNetRequestWithHostAccess`, scoped strictly to hostnames already
 * granted by the user. Clears rules when no custom headers/UA are active.
 */
export async function syncDynamicHeaderRules(): Promise<void> {
  if (
    typeof chrome === 'undefined' ||
    !chrome.declarativeNetRequest?.updateDynamicRules ||
    !chrome.storage?.local ||
    !chrome.permissions?.getAll
  ) {
    return;
  }

  try {
    const saved = (await chrome.storage.local.get('settings')) as {
      settings?: { userAgent?: string; customHeaders?: string };
    };
    const headers = parseDnrRequestHeaders(
      saved?.settings?.customHeaders,
      saved?.settings?.userAgent,
    );
    const headerEntries = Object.entries(headers);
    const perms = await chrome.permissions.getAll();
    const requestDomains = extractApprovedHostnames(perms.origins || []);

    if (!headerEntries.length || !requestDomains.length) {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: [HEADER_RULE_ID],
      });
      return;
    }

    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [HEADER_RULE_ID],
      addRules: [
        {
          id: HEADER_RULE_ID,
          priority: 1,
          action: {
            type: 'modifyHeaders' as chrome.declarativeNetRequest.RuleActionType,
            requestHeaders: headerEntries.map(([header, value]) => ({
              header,
              operation: 'set' as chrome.declarativeNetRequest.HeaderOperation,
              value,
            })),
          },
          condition: {
            requestDomains,
            resourceTypes: [
              'main_frame' as chrome.declarativeNetRequest.ResourceType,
              'sub_frame' as chrome.declarativeNetRequest.ResourceType,
              'xmlhttprequest' as chrome.declarativeNetRequest.ResourceType,
            ],
          },
        },
      ],
    });
  } catch {
    /* non-fatal if browser environment does not support DNR */
  }
}
