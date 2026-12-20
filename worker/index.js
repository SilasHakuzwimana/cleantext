/**
 * Cloudflare Workers entry point (Workers + Static Assets deployment).
 * Static files in public/ are served by Cloudflare directly (free, unlimited);
 * this script runs only for /api/* (see "run_worker_first" in wrangler.jsonc).
 * All contact-form logic is in server/contact.js, shared with the Pages Function.
 */
import { connect } from "cloudflare:sockets";
import { handleContact } from "../server/contact.js";

const notFound = () => new Response(JSON.stringify({ ok: false, error: "Not found." }), {
  status: 404,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/contact") {
      return handleContact(request, env, { connect, fetch: (...a) => fetch(...a) });
    }
    if (pathname.startsWith("/api/")) return notFound();
    return env.ASSETS.fetch(request);
  },
};
