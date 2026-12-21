/**
 * Deep-link handling.
 *
 * Security rules enforced here:
 *  - only the registered custom scheme or an allow-listed https host is
 *    accepted;
 *  - tokens are never read from the URL: authentication exchanges a short-lived
 *    code through the API instead;
 *  - the path must start with an allow-listed prefix.
 */
export interface DeepLinkPolicy {
  scheme: string;
  universalHosts: string[];
  allowedPathPrefixes: string[];
}

export interface DeepLinkService {
  policy: DeepLinkPolicy;
  /** Returns the normalized in-app path, or null when the link is rejected. */
  parse(url: string): string | null;
  onOpen(handler: (path: string) => void): () => void;
}

export const defaultDeepLinkPolicy: DeepLinkPolicy = {
  scheme: "myhrms",
  universalHosts: [],
  allowedPathPrefixes: ["/", "/sso/callback", "/accept-invite"],
};

/** Query keys that would smuggle credentials through a URL. `code` is the
 *  allowed OAuth-style exchange parameter. */
const FORBIDDEN_PARAM = /^(access_?token|refresh_?token|id_?token|token|secret|password)$/i;

/**
 * Validates a deep link and returns the in-app path, or null.
 *
 * For custom schemes the first segment is the URL host
 * (`myhrms://sso/callback` → `/sso/callback`), so it is folded back into the
 * path before matching.
 */
export function validateDeepLink(url: string, policy: DeepLinkPolicy = defaultDeepLinkPolicy): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;

  const schemeOk = parsed.protocol === `${policy.scheme}:`;
  const hostOk = parsed.protocol === "https:" && policy.universalHosts.includes(parsed.host);
  if (!schemeOk && !hostOk) return null;

  const path = schemeOk && parsed.host ? `/${parsed.host}${parsed.pathname}` : parsed.pathname || "/";
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  if (path.includes("..")) return null;

  const allowed = policy.allowedPathPrefixes.some((prefix) =>
    prefix === "/" ? true : path === prefix || path.startsWith(`${prefix}/`),
  );
  if (!allowed) return null;

  for (const key of parsed.searchParams.keys()) {
    if (FORBIDDEN_PARAM.test(key)) return null;
  }
  return `${path}${parsed.search}${parsed.hash}`;
}
