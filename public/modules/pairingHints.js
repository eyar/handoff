// Nudges for visits that open on a QR code and get stuck there, which usage counts show is common:
// a computer showing its QR for a while with nobody scanning, and a phone that opened the site directly
// with no computer showing a code yet.
import { $ } from "./dom.js";
import { state } from "./state.js";
import { logSiteLink } from "./usage.js";

// Most pairings happen within 30 s, so 20 s without one means the visitor is likely stuck
export const COMPUTER_HINT_DELAY_MS = 20_000;

// The page a phone visitor needs to open on their computer. Just the site, never this room's link or key.
export const SITE_URL = "https://handoffdrop.app/";

let computerHintTimer = null;

/** Shows the "point your phone's camera at it" hint if this computer is still unpaired after a while. */
export function armComputerPairingHint(delayMs = COMPUTER_HINT_DELAY_MS) {
  hideComputerPairingHint();
  const roomId = state.roomId;
  computerHintTimer = setTimeout(() => {
    computerHintTimer = null;
    if (state.currentRole !== "computer" || state.roomId !== roomId) return;
    if ($("#qr")?.classList.contains("hidden")) return;
    $("#computer-pair-hint")?.classList.remove("hidden");
  }, delayMs);
}

export function hideComputerPairingHint() {
  clearTimeout(computerHintTimer);
  computerHintTimer = null;
  $("#computer-pair-hint")?.classList.add("hidden");
}

/**
 * Gets the site's address to the visitor's computer: the share sheet where there is one (AirDrop, Messages,
 * email to yourself), otherwise the clipboard. Returns "shared", "copied", "cancelled" or "failed".
 */
export async function sendSiteLink(nav = navigator) {
  if (typeof nav?.share === "function") {
    try {
      await nav.share({ title: "Handoff", url: SITE_URL });
      return "shared";
    } catch (err) {
      if (err?.name === "AbortError") return "cancelled";
      // Share sheet unavailable here (e.g. not allowed in this context): fall back to copying
    }
  }
  try {
    await nav.clipboard.writeText(SITE_URL);
    return "copied";
  } catch (_) {
    return "failed";
  }
}

const LINK_BUTTON_FEEDBACK = {
  copied: "✓ Link copied",
  failed: "Go to handoffdrop.app on your computer"
};

export function initPhoneSiteLinkButton() {
  const btn = $("#phone-send-site-link");
  if (!btn) return;
  const label = btn.textContent;
  btn.addEventListener("click", async () => {
    const result = await sendSiteLink();
    logSiteLink(result);
    const feedback = LINK_BUTTON_FEEDBACK[result];
    if (!feedback) return;
    btn.textContent = feedback;
    setTimeout(() => {
      btn.textContent = label;
    }, 2500);
  });
}
