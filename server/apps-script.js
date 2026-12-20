/**
 * Alternative transport: Google Apps Script (MailApp) instead of direct SMTP.
 * The Pages Function POSTs the message to your own Apps Script web app, which
 * sends it with Google's MailApp service from your Google account. This is NOT
 * SMTP; it is offered as a fallback if SMTP from Cloudflare is not reliable.
 * Setup: apps-script/Code.gs and DEPLOYMENT.md.
 */
export class AppsScriptError extends Error {
  constructor(detail) {
    super(`Apps Script delivery failed: ${detail}`);
    this.name = "AppsScriptError";
    this.stage = "apps-script";
  }
}

export async function sendViaAppsScript({ fetch, url, secret, replyTo, replyName, subject, body, timeoutMs = 20000 }) {
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url || "")) throw new AppsScriptError("APPS_SCRIPT_URL is not a valid web-app URL");
  if (!secret || secret.length < 24) throw new AppsScriptError("APPS_SCRIPT_SECRET must be at least 24 characters");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ secret, replyTo, replyName, subject, body }),
      redirect: "follow",
      signal: ctrl.signal,
    });
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    if (!res.ok || !data || data.ok !== true) throw new AppsScriptError(`HTTP ${res.status}${data && data.error ? ` (${String(data.error).slice(0, 80)})` : ""}`);
    return { accepted: true };
  } catch (e) {
    if (e instanceof AppsScriptError) throw e;
    throw new AppsScriptError(e && e.name === "AbortError" ? "timeout" : "network error");
  } finally {
    clearTimeout(timer);
  }
}
