import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";

const env = {
  SUPABASE_FUNCTIONS_URL: "https://backend.supabase.co/functions/v1",
  STATIC_ASSETS: { fetch: async (req) => new Response(`asset ${new URL(req.url).pathname}`) }
};

test("/api/shortcut is forwarded to the Shortcut function with its query, body and public address", async () => {
  let forwarded;
  globalThis.fetch = async (url, init) => {
    forwarded = { url, method: init.method, headers: init.headers, body: init.body ? await new Response(init.body).text() : null };
    return new Response(JSON.stringify({ success: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const res = await worker.fetch(new Request("https://handoffdrop.app/api/shortcut?step=start&host=tunnel.handoffdrop.app", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: "secret=1", "x-app-host": "tunnel.handoffdrop.app" },
    body: JSON.stringify({ text: "hi" })
  }), env);

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true });
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(forwarded.url, "https://backend.supabase.co/functions/v1/shortcut-upload?step=start&host=tunnel.handoffdrop.app");
  assert.equal(forwarded.method, "POST");
  assert.equal(forwarded.body, '{"text":"hi"}');
  assert.equal(forwarded.headers.get("x-public-endpoint"), "https://handoffdrop.app/api/shortcut");
  assert.equal(forwarded.headers.get("x-app-host"), "tunnel.handoffdrop.app");
  assert.equal(forwarded.headers.get("cookie"), null);
});

test("the function's error status comes back to the Shortcut unchanged", async () => {
  globalThis.fetch = async () => new Response('{"error":"Unknown upload"}', { status: 400 });
  const res = await worker.fetch(new Request("https://handoffdrop.app/api/shortcut?step=finish", { method: "POST" }), env);
  assert.equal(res.status, 400);
});

test("everything else is served from the static site", async () => {
  globalThis.fetch = async () => { throw new Error("should not reach the backend"); };
  const res = await worker.fetch(new Request("https://handoffdrop.app/privacy"), env);
  assert.equal(await res.text(), "asset /privacy");
});
