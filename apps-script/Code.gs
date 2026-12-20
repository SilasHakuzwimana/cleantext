/**
 * CleanText contact form: OPTIONAL fallback transport (CONTACT_TRANSPORT=apps-script).
 *
 * This uses Google's MailApp service from your own Google account. It is not
 * SMTP and needs no App Password. Use it only if direct Gmail SMTP from
 * Cloudflare does not work for you. Setup steps: DEPLOYMENT.md, section 6B.
 *
 * Script properties (Project Settings → Script properties):
 *   SHARED_SECRET  the same long random value as APPS_SCRIPT_SECRET in Cloudflare
 *   RECIPIENT      optional; defaults to the Google account that owns the script
 */
function doPost(e) {
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty('SHARED_SECRET');
  var data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return reply_({ ok: false, error: 'bad request' });
  }
  if (!secret || secret.length < 24 || !safeEquals_(String(data.secret || ''), secret)) {
    return reply_({ ok: false, error: 'unauthorized' });
  }
  var replyTo = String(data.replyTo || '');
  if (!/^[^\s@<>()\[\]\\,;:"]+@[^\s@<>()\[\]\\,;:"]+\.[^\s@<>()\[\]\\,;:"]{2,}$/.test(replyTo) || replyTo.length > 254) {
    return reply_({ ok: false, error: 'invalid reply address' });
  }
  var oneLine = function (s, max) { return String(s || '').replace(/[\u0000-\u001F\u007F]+/g, ' ').slice(0, max); };
  var recipient = props.getProperty('RECIPIENT') || Session.getEffectiveUser().getEmail();
  MailApp.sendEmail({
    to: recipient,
    replyTo: replyTo,
    subject: oneLine(data.subject, 200),
    body: String(data.body || '').slice(0, 12000),
    name: 'CleanText contact form'
  });
  return reply_({ ok: true });
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Comparison whose duration does not depend on where the strings differ.
function safeEquals_(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
