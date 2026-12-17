import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { putWithRetry } from "../public/modules/storagePut.js";
import { batchResultMessage } from "../public/modules/upload.js";

// Each PUT takes the next outcome: a status code, "network", or "hang" (never answers)
let outcomes;
let sent;
globalThis.XMLHttpRequest = class {
  upload = {};
  open(method, url) { this.method = method; this.url = url; }
  setRequestHeader(name, value) { this.header = [name, value]; }
  abort() { this.aborted = true; }
  send(body) {
    sent.push(this);
    this.body = body;
    const outcome = outcomes.shift();
    if (outcome === "hang") return;
    queueMicrotask(() => {
      if (outcome === "network") return this.onerror();
      this.status = outcome;
      this.onload();
    });
  }
};

const put = (extra = {}) =>
  putWithRetry({ url: "https://storage.test/f", body: "data", contentType: "image/jpeg", retryDelaysMs: [1, 1, 1], ...extra });

beforeEach(() => {
  outcomes = [];
  sent = [];
});

test("a brief 502 and a dropped connection are retried until the file is stored", async () => {
  outcomes = [502, "network", 200];
  const retries = [];
  await put({ onRetry: (err, attempt) => retries.push([attempt, err.message]) });
  assert.equal(sent.length, 3);
  assert.ok(sent.every((x) => x.method === "PUT" && x.body === "data" && x.header[1] === "image/jpeg"));
  assert.deepEqual(retries, [
    [1, "Storage upload failed (502)"],
    [2, "Network error during file upload to storage"]
  ]);
});

test("gives up with the last error once the retries run out", async () => {
  outcomes = [502, 502, 502, 503];
  await assert.rejects(put(), /Storage upload failed \(503\)/);
  assert.equal(sent.length, 4);
});

test("a rejected request (403) is not retried", async () => {
  outcomes = [403, 200];
  await assert.rejects(put(), /Storage upload failed \(403\)/);
  assert.equal(sent.length, 1);
});

test("cancelling stops the request in flight", async () => {
  outcomes = ["hang"];
  const controller = new AbortController();
  const result = put({ abortSignal: controller.signal });
  controller.abort();
  await assert.rejects(result, { name: "AbortError" });
  assert.equal(sent[0].aborted, true);
  assert.equal(sent.length, 1);
});

test("cancelling while waiting to retry sends nothing more", async () => {
  outcomes = [502, 200];
  const controller = new AbortController();
  const result = put({
    abortSignal: controller.signal,
    retryDelaysMs: [60_000],
    onRetry: () => setTimeout(() => controller.abort(), 5)
  });
  await assert.rejects(result, { name: "AbortError" });
  assert.equal(sent.length, 1);
});

test("the batch result mentions failed files even when others were sent", () => {
  const message = (counts) => batchResultMessage({ sent: 0, failed: 0, cancelled: 0, deviceName: "Computer", ...counts });
  assert.equal(message({ sent: 1 }), "Sent 1 file to Computer.");
  assert.equal(message({ sent: 3, failed: 1 }), "Sent 3 files to Computer. 1 file failed.");
  assert.equal(message({ sent: 2, cancelled: 1 }), "Sent 2 files to Computer. Cancelled remaining.");
  assert.equal(message({ failed: 2, cancelled: 1 }), "File transfer failed.");
  assert.equal(message({ cancelled: 1 }), "Upload cancelled.");
});
