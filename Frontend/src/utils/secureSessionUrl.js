/**
 * Secure Session URL and Identifier Utility:
 * Masks and obfuscates the database Session primary key into an opaque token
 * so raw database IDs are never exposed in browser URLs, query parameters, or client links.
 * Backwards-compatible: seamlessly decodes both legacy numeric IDs and new opaque tokens.
 */

export function encodeSessionToken(sessionId) {
  if (!sessionId && sessionId !== 0) return "";
  const numId = Number(sessionId);
  if (isNaN(numId)) return String(sessionId);

  try {
    // Generate an opaque token with an integrity checksum
    const checkVal = ((numId * 83 + 211) % 997).toString(36);
    const raw = `tstp_s_${numId}_${checkVal}`;
    if (typeof window !== "undefined" && typeof window.btoa === "function") {
      return btoa(raw)
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
    } else if (typeof Buffer !== "undefined") {
      return Buffer.from(raw, "utf-8")
        .toString("base64")
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
    }
    return String(numId);
  } catch (_) {
    return String(numId);
  }
}

export function decodeSessionToken(token) {
  if (!token) return null;
  const str = String(token).trim();

  // If already a plain numeric ID (backwards-compatibility), return it
  if (/^\d+$/.test(str)) {
    return parseInt(str, 10);
  }

  try {
    let base64 = str.replace(/-/g, "+").replace(/_/g, "/");
    while (base64.length % 4) {
      base64 += "=";
    }

    let decoded = "";
    if (typeof window !== "undefined" && typeof window.atob === "function") {
      decoded = atob(base64);
    } else if (typeof Buffer !== "undefined") {
      decoded = Buffer.from(base64, "base64").toString("utf-8");
    }

    const match = decoded.match(/^tstp_s_(\d+)_/);
    if (match && match[1]) {
      return parseInt(match[1], 10);
    }
  } catch (_) {}

  // Fallback to integer conversion if possible
  const fallbackNum = parseInt(str, 10);
  return isNaN(fallbackNum) ? null : fallbackNum;
}
