import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

let env = {};
let handler;
globalThis.Deno = { env: { get: (name) => env[name] }, serve: (fn) => { handler = fn; } };
await import("../supabase/functions/notify-telemetry/index.ts");

let sent;
beforeEach(() => {
  env = { DISCORD_WEBHOOK_URL: "https://discord.test/hook", NTFY_TOPIC: "topic" };
  sent = [];
  globalThis.fetch = async (url, opts) => {
    sent.push({ url, opts });
    return new Response(null, { status: 204 });
  };
});

const post = (body) => handler(new Request("http://localhost/notify-telemetry", { method: "POST", body: JSON.stringify(body) }));

test("an idea is announced as an idea, with its text and without room or browser fields", async () => {
  const res = await post({ record: { event_type: "feature_idea", error_message: "Send whole folders", error_details: { wantsReply: true } } });
  assert.equal(res.status, 200);
  const discord = JSON.parse(sent.find((s) => s.url.includes("discord")).opts.body).embeds[0];
  assert.equal(discord.title, "💡 New idea for Handoff");
  assert.equal(discord.description, "Send whole folders");
  assert.equal(discord.fields, undefined);
  assert.match(discord.footer.text, /email/);
  const ntfy = sent.find((s) => s.url.includes("ntfy"));
  assert.equal(ntfy.opts.headers.Title, "New idea for Handoff");
  assert.equal(ntfy.opts.body, "Send whole folders");
});

test("error reports keep their usual alert", async () => {
  await post({ record: { event_type: "upload_file_failed", error_message: "Storage upload failed (502)", room_id: "abc" } });
  const discord = JSON.parse(sent.find((s) => s.url.includes("discord")).opts.body).embeds[0];
  assert.match(discord.title, /Handoff Error: upload_file_failed/);
});
