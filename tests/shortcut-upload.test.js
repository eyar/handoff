import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { supabaseStub } from "./stubs/supabase.js";
import { s3Stub } from "./stubs/s3.js";

let env = {};
let handler;
globalThis.Deno = {
  env: { get: (name) => env[name] },
  serve: (fn) => { handler = fn; }
};

await import("../supabase/functions/shortcut-upload/index.ts");

const ROOM = "abc123def4";
const MB = 1024 * 1024;
const realFetch = globalThis.fetch;
let r2Uploads;
let broadcasts;

async function upload({ size, room, withLength = true, uploadStatus = 200, fileName = "clip.mov", mimeType = "video/quicktime" } = {}) {
  globalThis.fetch = async (url, init) => {
    if (url.includes(".r2.cloudflarestorage.com")) {
      r2Uploads.push({ url, method: init?.method, headers: init?.headers });
      return new Response("{}", { status: uploadStatus });
    }
    if (url.includes("/realtime/v1/api/broadcast")) {
      broadcasts.push({ ...JSON.parse(init.body).messages[0], url, key: init.headers.apikey });
      return new Response("{}");
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  const headers = { "Content-Type": mimeType };
  if (fileName !== null) headers["x-file-name"] = fileName;
  if (withLength) headers["Content-Length"] = String(size);
  if (room) headers["x-room-id"] = room;
  const res = await handler(new Request("http://localhost/shortcut-upload", {
    method: "POST",
    headers,
    body: withLength ? "" : "x"
  }));
  return { status: res.status, json: await res.json() };
}

beforeEach(() => {
  env = {
    SUPABASE_URL: "https://test-project.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role",
    R2_ACCOUNT_ID: "mock-account-id",
    R2_ACCESS_KEY_ID: "mock-access-key",
    R2_SECRET_ACCESS_KEY: "mock-secret-key",
    R2_BUCKET_NAME: "handoff-files"
  };
  supabaseStub.reset();
  s3Stub.reset();
  r2Uploads = [];
  broadcasts = [];
  for (const level of ["log", "info", "warn", "error"]) console[level] = () => {};
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

test("a staged upload streams directly to R2 and returns a download URL", async () => {
  const res = await upload({ size: 50 * MB });
  assert.equal(res.json.success, true);
  assert.equal(res.json.staged, true);
  assert.equal(r2Uploads.length, 1);
  assert.equal(r2Uploads[0].method, "PUT");
  assert.match(r2Uploads[0].url, /r2\.cloudflarestorage\.com/);
  assert.match(res.json.downloadUrl, /r2\.cloudflarestorage\.com/);
});

test("a large file (500 MB) uploads directly to R2 without being held", async () => {
  const res = await upload({ size: 500 * MB, room: ROOM });
  assert.equal(res.json.success, true);
  assert.equal(res.json.held, undefined);
  assert.equal(broadcasts[0].event, "file:ready");
  assert.match(broadcasts[0].payload.downloadUrl, /r2\.cloudflarestorage\.com/);
  assert.equal(broadcasts[0].payload.size, 500 * MB);
});

test("uploads over 1.5 GB are rejected before touching storage", async () => {
  const res = await upload({ size: 1600 * MB });
  assert.equal(res.status, 400);
  assert.equal(res.json.success, false);
  assert.equal(r2Uploads.length, 0);
});

test("a failed R2 upload returns an error response", async () => {
  const res = await upload({ size: 50 * MB, uploadStatus: 500 });
  assert.equal(res.status, 500);
  assert.match(res.json.error, /Storage upload failed/);
});

test("an unnamed QuickTime video gets a .mov name, not .quicktime", async () => {
  const res = await upload({ size: 50 * MB, fileName: null });
  assert.match(res.json.fileName, /^shared-file-\d+\.mov$/);
  assert.match(r2Uploads[0].url, /\.mov/);
});

test("unnamed uploads get the usual extension for their MIME type", async () => {
  const cases = {
    "image/jpeg": "jpg",
    "image/heic": "heic",
    "audio/x-m4a": "m4a",
    "application/pdf": "pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/octet-stream": "bin",
    "application/vnd.some-unknown-long-type": "bin"
  };
  for (const [mimeType, ext] of Object.entries(cases)) {
    const res = await upload({ size: MB, fileName: null, mimeType });
    assert.match(res.json.fileName, new RegExp(`\\.${ext}$`), mimeType);
  }
});

test("a name without an extension gets one from the MIME type; a name with one is kept", async () => {
  assert.equal((await upload({ size: MB, fileName: "IMG_1234" })).json.fileName, "IMG_1234.mov");
  assert.equal((await upload({ size: MB, fileName: "IMG_1234.MOV" })).json.fileName, "IMG_1234.MOV");
  assert.equal((await upload({ size: MB, fileName: "report.pdf", mimeType: "application/pdf" })).json.fileName, "report.pdf");
});

test("announces uploads on the project named by REALTIME_PROJECT_URL when it is set", async () => {
  await upload({ size: 5 * MB, room: ROOM });
  assert.match(broadcasts[0].url, /^https:\/\/test-project\.supabase\.co\/realtime/);
  assert.equal(broadcasts[0].key, "service-role");

  env.REALTIME_PROJECT_URL = "https://new-project.supabase.co";
  env.REALTIME_PROJECT_SERVICE_KEY = "new-service-role";
  broadcasts = [];
  await upload({ size: 5 * MB, room: ROOM });
  assert.match(broadcasts[0].url, /^https:\/\/new-project\.supabase\.co\/realtime/);
  assert.equal(broadcasts[0].key, "new-service-role");
  assert.equal(broadcasts[0].topic, `handoff:${ROOM}`);
});

async function step(query, headers = {}) {
  globalThis.fetch = async (url) => { throw new Error(`unexpected fetch ${url}`); };
  const res = await handler(new Request(`http://localhost/shortcut-upload?${query}`, { method: "POST", headers }));
  return { status: res.status, json: await res.json() };
}

test("three-step upload: start hands out an R2 upload link and a signed finish link on handoffdrop.app", async () => {
  const start = await step("step=start", { "x-public-endpoint": "https://handoffdrop.app/api/shortcut" });
  assert.equal(start.status, 200);
  assert.match(start.json.uploadUrl, /r2\.cloudflarestorage\.com\/[a-z0-9]{10}\/[a-z0-9-]{10}-shortcut-upload\?/);
  const finish = new URL(start.json.finishUrl);
  assert.equal(`${finish.origin}${finish.pathname}`, "https://handoffdrop.app/api/shortcut");
  assert.equal(finish.searchParams.get("step"), "finish");
  assert.match(finish.searchParams.get("token"), /^[0-9a-f]{64}$/);

  // The phone PUTs the file to R2, then calls the finish link
  s3Stub.objects[finish.searchParams.get("path")] = { ContentLength: 700 * MB, ContentType: "video/quicktime" };
  const done = await step(finish.search.slice(1));
  assert.equal(done.status, 200);
  assert.equal(done.json.staged, true);
  assert.equal(done.json.size, 700 * MB);
  assert.match(done.json.fileName, /^shared-file-\d+\.mov$/);
  const redirect = new URL(done.json.redirectUrl);
  assert.equal(redirect.origin, "https://handoffdrop.app");
  assert.equal(redirect.searchParams.get("path"), finish.searchParams.get("path"));
  assert.match(redirect.searchParams.get("fileUrl"), /r2\.cloudflarestorage\.com/);
});

test("the finish link only works for the upload that was started, and only once the file is there", async () => {
  const finish = new URL((await step("step=start")).json.finishUrl);
  assert.match(finish.href, /^https:\/\/test-project\.supabase\.co\/functions\/v1\/shortcut-upload\?/);

  const tampered = new URL(finish);
  tampered.searchParams.set("path", "aaaaaaaaaa/bbbbbbbbbb-shortcut-upload");
  assert.equal((await step(tampered.search.slice(1))).status, 400);

  const missing = await step(finish.search.slice(1));
  assert.equal(missing.status, 404);
  assert.match(missing.json.redirectUrl, /error=upload_failed/);
});

test("a finished upload over 1.5 GB is deleted and reported as too large", async () => {
  const finish = new URL((await step("step=start")).json.finishUrl);
  const path = finish.searchParams.get("path");
  s3Stub.objects[path] = { ContentLength: 1600 * MB, ContentType: "video/quicktime" };
  const res = await step(finish.search.slice(1));
  assert.equal(res.status, 400);
  assert.match(res.json.redirectUrl, /error=oversized/);
  assert.ok(s3Stub.commands.some((c) => c.type === "DeleteObject" && c.input.Key === path));
});

test("a finish address the forwarder didn't vouch for is not used", async () => {
  const start = await step("step=start", { "x-public-endpoint": "https://evil.example/api/shortcut" });
  assert.match(start.json.finishUrl, /^https:\/\/test-project\.supabase\.co\//);
});

test("only the old relay project counts calls from old Shortcuts", async () => {
  await upload({ size: MB, room: ROOM });
  assert.equal((supabaseStub.tables.usage_events || []).length, 0);

  env.REALTIME_PROJECT_URL = "https://new-project.supabase.co";
  env.REALTIME_PROJECT_SERVICE_KEY = "new-service-role";
  await upload({ size: MB, room: ROOM });
  assert.deepEqual(supabaseStub.tables.usage_events, [{ event: "transfer", props: { legacy_shortcut: true } }]);
});
