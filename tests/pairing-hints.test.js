import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

// Just enough DOM for pairingHints.js: elements found by id, each with a classList.
function fakeElement(hidden = true) {
  const classes = new Set(hidden ? ["hidden"] : []);
  return {
    textContent: "",
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c)
    }
  };
}

let elements = {};
globalThis.document = { querySelector: (sel) => elements[sel] || null };

const { state } = await import("../public/modules/state.js");
const { armComputerPairingHint, hideComputerPairingHint, sendSiteLink, SITE_URL } =
  await import("../public/modules/pairingHints.js");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hint = () => elements["#computer-pair-hint"];

beforeEach(() => {
  hideComputerPairingHint();
  elements = { "#computer-pair-hint": fakeElement(), "#qr": fakeElement(false) };
  state.currentRole = "computer";
  state.roomId = "room1";
});

test("shows the hint on a computer still unpaired after the delay", async () => {
  armComputerPairingHint(5);
  assert.equal(hint().classList.contains("hidden"), true);
  await wait(20);
  assert.equal(hint().classList.contains("hidden"), false);
});

test("pairing before the delay keeps the hint hidden", async () => {
  armComputerPairingHint(10);
  hideComputerPairingHint();
  await wait(25);
  assert.equal(hint().classList.contains("hidden"), true);
});

test("no hint once the QR is gone or the computer moved to another room", async () => {
  armComputerPairingHint(5);
  elements["#qr"].classList.add("hidden");
  await wait(20);
  assert.equal(hint().classList.contains("hidden"), true);

  elements["#qr"].classList.remove("hidden");
  armComputerPairingHint(5);
  state.roomId = "room2";
  await wait(20);
  assert.equal(hint().classList.contains("hidden"), true);
});

test("sendSiteLink uses the share sheet with only the site's address", async () => {
  let shared;
  const result = await sendSiteLink({ share: async (data) => { shared = data; } });
  assert.equal(result, "shared");
  assert.deepEqual(shared, { title: "Handoff", url: SITE_URL });
  assert.equal(SITE_URL, "https://handoffdrop.app/");
});

test("sendSiteLink treats a dismissed share sheet as cancelled, not as a reason to copy", async () => {
  let copied = false;
  const nav = {
    share: async () => { throw Object.assign(new Error("dismissed"), { name: "AbortError" }); },
    clipboard: { writeText: async () => { copied = true; } }
  };
  assert.equal(await sendSiteLink(nav), "cancelled");
  assert.equal(copied, false);
});

test("sendSiteLink copies the link where sharing isn't available", async () => {
  let copied;
  const viaClipboard = await sendSiteLink({ clipboard: { writeText: async (t) => { copied = t; } } });
  assert.equal(viaClipboard, "copied");
  assert.equal(copied, SITE_URL);

  const shareFails = {
    share: async () => { throw Object.assign(new Error("no"), { name: "NotAllowedError" }); },
    clipboard: { writeText: async () => {} }
  };
  assert.equal(await sendSiteLink(shareFails), "copied");

  assert.equal(await sendSiteLink({ clipboard: { writeText: async () => { throw new Error("denied"); } } }), "failed");
});
