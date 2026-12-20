/**
 * CleanText contact form. Sends the form to /api/contact (a Cloudflare Pages
 * Function on this same site), which emails it to the site owner.
 * Browser checks are only for convenience: the server validates everything again.
 * No email address or credential is present in this file.
 */
const form = document.getElementById("contactForm");

const LIMITS = { name: 100, email: 254, subject: 150, message: 5000 };
const MIN_MESSAGE = 10;
// Practical check, the same as the server's: something@something.tld, no spaces.
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;

export function validate(values) {
  const errors = {};
  const name = values.name.trim();
  const email = values.email.trim();
  const subject = values.subject.trim();
  const message = values.message.trim();
  if (!name) errors.name = "Please enter your name.";
  else if (name.length > LIMITS.name) errors.name = `Please keep your name under ${LIMITS.name} characters.`;
  if (!email) errors.email = "Please enter your email address, so we can reply.";
  else if (email.length > LIMITS.email || !EMAIL_RE.test(email)) errors.email = "Please enter a valid email address, for example name@example.com.";
  if (!subject) errors.subject = "Please enter a subject.";
  else if (subject.length > LIMITS.subject) errors.subject = `Please keep the subject under ${LIMITS.subject} characters.`;
  if (!message) errors.message = "Please write a message.";
  else if (message.length < MIN_MESSAGE) errors.message = `Please write at least ${MIN_MESSAGE} characters.`;
  else if (message.length > LIMITS.message) errors.message = `Your message is too long (${message.length.toLocaleString()} characters). The limit is ${LIMITS.message.toLocaleString()}.`;
  return errors;
}

function init() {
  const $ = (id) => document.getElementById(id);
  const fields = ["name", "email", "subject", "message"];
  const submit = $("cf-submit");
  const status = $("cf-status");
  const count = $("cf-count");
  let sending = false;
  let lastSent = "";

  $("cf-started").value = String(Date.now());

  function setStatus(msg, kind) {
    status.textContent = msg;
    status.className = msg ? `form-status form-status-${kind}` : "form-status";
  }

  function showErrors(errors) {
    let first = null;
    for (const f of fields) {
      const input = $(`cf-${f}`);
      const box = $(`cf-${f}-err`);
      if (errors[f]) {
        box.textContent = errors[f];
        box.hidden = false;
        input.setAttribute("aria-invalid", "true");
        first ||= input;
      } else {
        box.textContent = "";
        box.hidden = true;
        input.removeAttribute("aria-invalid");
      }
    }
    return first;
  }

  const values = () => Object.fromEntries(fields.map((f) => [f, $(`cf-${f}`).value]));

  $("cf-message").addEventListener("input", () => { count.textContent = $("cf-message").value.length.toLocaleString(); });
  for (const f of fields) {
    $(`cf-${f}`).addEventListener("blur", () => {
      // Re-check a field once it has been marked invalid, so the error clears as soon as it is fixed.
      if ($(`cf-${f}`).getAttribute("aria-invalid") === "true") showErrors(validate(values()));
    });
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (sending) return; // protects against double clicks while a request is running
    const v = values();
    const first = showErrors(validate(v));
    if (first) {
      setStatus("Please correct the highlighted fields.", "error");
      first.focus();
      return;
    }
    const fingerprint = JSON.stringify(v);
    if (fingerprint === lastSent) {
      setStatus("This message has already been sent. Change it if you want to send another.", "info");
      return;
    }

    sending = true;
    submit.disabled = true;
    submit.setAttribute("aria-busy", "true");
    submit.textContent = "Sending…";
    setStatus("Sending your message…", "info");
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ ...v, website: $("cf-website").value, started: Number($("cf-started").value) }),
        credentials: "same-origin",
      });
      let data = {};
      try { data = await res.json(); } catch { /* non-JSON error page */ }
      if (res.ok && data.ok) {
        lastSent = fingerprint;
        form.reset();
        count.textContent = "0";
        $("cf-started").value = String(Date.now());
        setStatus("Thank you! Your message has been sent. We usually reply within a few days.", "ok");
      } else {
        if (data.fields) showErrors(data.fields);
        setStatus(data.error || "Sorry, your message could not be sent. Please try again later.", "error");
      }
    } catch {
      setStatus("Your message could not be sent. Check your internet connection and try again.", "error");
    } finally {
      sending = false;
      submit.disabled = false;
      submit.removeAttribute("aria-busy");
      submit.textContent = "Send message";
      status.focus();
    }
  });
}

if (form) init();
