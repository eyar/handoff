import { test } from "node:test";
import assert from "node:assert/strict";
import { validateIdea, submitIdea, IDEA_MAX_LENGTH } from "../public/modules/ideas.js";

function fakeClient({ error = null, throws = false } = {}) {
  const inserted = [];
  return {
    inserted,
    from(table) {
      return {
        insert: async (row) => {
          if (throws) throw new Error("offline");
          inserted.push({ table, row });
          return { error };
        }
      };
    }
  };
}

test("an idea needs a few words and fits in 500 characters", () => {
  assert.equal(validateIdea({ idea: "  hi " }).ok, false);
  assert.equal(validateIdea({ idea: "x".repeat(IDEA_MAX_LENGTH + 1) }).ok, false);
  assert.deepEqual(validateIdea({ idea: "  Send folders  ", email: "  " }), { ok: true, idea: "Send folders", email: null });
});

test("the email is optional but must look like an address when given", () => {
  assert.match(validateIdea({ idea: "Send folders", email: "not-an-email" }).error, /email/);
  assert.equal(validateIdea({ idea: "Send folders", email: "a@b.co" }).email, "a@b.co");
});

test("sends only the trimmed idea and email, nothing else", async () => {
  const client = fakeClient();
  const res = await submitIdea({ idea: " Dark mode please ", email: "me@example.com", website: "" }, client);
  assert.equal(res.result, "sent");
  assert.deepEqual(client.inserted, [{ table: "feature_ideas", row: { idea: "Dark mode please", email: "me@example.com" } }]);
});

test("a filled-in hidden field (a bot) looks sent but stores nothing", async () => {
  const client = fakeClient();
  assert.equal((await submitIdea({ idea: "Buy cheap pills", website: "spam.example" }, client)).result, "sent");
  assert.equal(client.inserted.length, 0);
});

test("invalid input is never sent, and a failed insert is reported", async () => {
  const client = fakeClient();
  assert.equal((await submitIdea({ idea: "" }, client)).result, "invalid");
  assert.equal(client.inserted.length, 0);
  assert.equal((await submitIdea({ idea: "Send folders" }, fakeClient({ error: { message: "Too many ideas this hour" } }))).result, "failed");
  assert.equal((await submitIdea({ idea: "Send folders" }, fakeClient({ throws: true }))).result, "failed");
});
