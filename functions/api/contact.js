/**
 * Cloudflare Pages Function: POST /api/contact
 * Thin wrapper: all logic is in server/contact.js (unit-tested in Node).
 * Secrets come from Pages → Settings → Variables and Secrets; never from the browser.
 */
import { connect } from "cloudflare:sockets";
import { handleContact } from "../../server/contact.js";

export function onRequest(context) {
  return handleContact(context.request, context.env, { connect, fetch: (...a) => fetch(...a) });
}
