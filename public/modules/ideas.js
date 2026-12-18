// "Share an idea": a short form that sends a feature idea or complaint, plus an optional email for a reply.
// Unlike usage counts this is something the visitor chooses to send, so it isn't affected by the opt-out.
import { $ } from "./dom.js";
import { supabase } from "./supabaseClient.js";

export const IDEA_MAX_LENGTH = 500;
const NUDGE_DONE_KEY = "handoff_idea_nudge_done";
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Checks the form. Returns { ok: true, idea, email } or { ok: false, error } with a message to show. */
export function validateIdea({ idea = "", email = "" }) {
  const text = idea.trim();
  const address = email.trim();
  if (text.length < 3) return { ok: false, error: "Write a few words about your idea first." };
  if (text.length > IDEA_MAX_LENGTH) return { ok: false, error: `Please keep it under ${IDEA_MAX_LENGTH} characters.` };
  if (address && (address.length > 254 || !EMAIL_PATTERN.test(address))) {
    return { ok: false, error: "That email address doesn't look right. You can also leave it empty." };
  }
  return { ok: true, idea: text, email: address || null };
}

/**
 * Sends the idea. `website` is a field people never see: bots fill it in, and get a "sent" answer with
 * nothing stored. Returns "sent", "invalid" (with error) or "failed".
 */
export async function submitIdea(fields, client = supabase) {
  const checked = validateIdea(fields);
  if (!checked.ok) return { result: "invalid", error: checked.error };
  if (fields.website) return { result: "sent" };
  try {
    const { error } = await client.from("feature_ideas").insert({ idea: checked.idea, email: checked.email });
    return error ? { result: "failed" } : { result: "sent" };
  } catch (_) {
    return { result: "failed" };
  }
}

function nudgeDone() {
  try {
    return localStorage.getItem(NUDGE_DONE_KEY) === "1";
  } catch (_) {
    return false;
  }
}

function markNudgeDone() {
  try {
    localStorage.setItem(NUDGE_DONE_KEY, "1");
  } catch (_) {}
  document.querySelectorAll(".idea-nudge").forEach((el) => el.classList.add("hidden"));
}

/** After files are sent, asks once for an idea, unless this browser dismissed the ask or already sent one. */
export function showIdeaNudge(nudgeEl) {
  if (!nudgeEl || nudgeDone()) return;
  nudgeEl.classList.remove("hidden");
}

let lastFocus = null;

export function openIdeaForm() {
  const modal = $("#idea-modal");
  if (!modal) return;
  lastFocus = document.activeElement;
  $("#idea-form").classList.remove("hidden");
  $("#idea-thanks").classList.add("hidden");
  $("#idea-error").textContent = "";
  modal.classList.remove("hidden");
  $("#idea-text").focus();
}

function closeIdeaForm() {
  $("#idea-modal")?.classList.add("hidden");
  lastFocus?.focus?.();
}

export function initIdeas() {
  const modal = $("#idea-modal");
  const form = $("#idea-form");
  if (!modal || !form) return;
  const text = $("#idea-text");
  const count = $("#idea-count");
  const errorEl = $("#idea-error");
  const sendBtn = $("#idea-send");

  document.querySelectorAll("[data-open-idea]").forEach((el) => el.addEventListener("click", openIdeaForm));
  document.querySelectorAll(".idea-nudge-dismiss").forEach((el) => el.addEventListener("click", markNudgeDone));
  modal.querySelectorAll("[data-close-idea]").forEach((el) => el.addEventListener("click", closeIdeaForm));
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeIdeaForm();
  });
  modal.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeIdeaForm();
  });

  const updateCount = () => {
    const left = IDEA_MAX_LENGTH - text.value.length;
    count.textContent = left < 100 ? `${left} left` : "";
  };
  text.addEventListener("input", updateCount);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.textContent = "";
    sendBtn.disabled = true;
    sendBtn.textContent = "Sending…";
    const { result, error } = await submitIdea({
      idea: text.value,
      email: $("#idea-email").value,
      website: $("#idea-website").value
    });
    sendBtn.disabled = false;
    sendBtn.textContent = "Send idea";
    if (result === "invalid") {
      errorEl.textContent = error;
      return;
    }
    if (result === "failed") {
      errorEl.textContent = "Couldn't send it just now. Please try again in a minute.";
      return;
    }
    form.reset();
    updateCount();
    markNudgeDone();
    form.classList.add("hidden");
    $("#idea-thanks").classList.remove("hidden");
    $("#idea-thanks-close").focus();
  });
}
