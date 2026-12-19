import test from "node:test";
import assert from "node:assert/strict";
import { deleteBlueprintMarkup, blueprintMarkupDeletionMessage } from "./markups.ts";

const identity = { markupId: "markup-test", companyId: "company-test", projectId: "project-test", versionId: "version-test" };

function mockClient(response) {
  const calls = [];
  const chain = {
    from(table) { calls.push(["from", table]); return chain; },
    delete() { calls.push(["delete"]); return chain; },
    eq(key, value) { calls.push(["eq", key, value]); return chain; },
    select(fields) { calls.push(["select", fields]); return chain; },
    async maybeSingle() { calls.push(["maybeSingle"]); return response; },
  };
  return { chain, calls };
}

test("ordinary deletion requires acknowledgement of the exact tenant-scoped markup", async () => {
  const { chain, calls } = mockClient({ data: { id: identity.markupId }, error: null });
  await deleteBlueprintMarkup(chain, identity);
  assert.deepEqual(calls, [
    ["from", "blueprint_annotations"], ["delete"], ["eq", "id", identity.markupId],
    ["eq", "company_id", identity.companyId], ["eq", "project_id", identity.projectId],
    ["eq", "blueprint_version_id", identity.versionId], ["select", "id"], ["maybeSingle"],
  ]);
});

test("RLS-filtered zero-row deletion is not reported as success", async () => {
  const { chain } = mockClient({ data: null, error: null });
  await assert.rejects(deleteBlueprintMarkup(chain, identity), /Markup not deleted/);
});

test("unexpected acknowledgement is not reported as success", async () => {
  const { chain } = mockClient({ data: { id: "wrong" }, error: null });
  await assert.rejects(deleteBlueprintMarkup(chain, identity), /Markup not deleted/);
});

test("database source retention error uses localized actionable text", async () => {
  const error = { code: "23503", message: "Keep the source of the linked estimate line." };
  const { chain } = mockClient({ data: null, error });
  await assert.rejects(deleteBlueprintMarkup(chain, identity), (actual) => actual === error);
  assert.match(blueprintMarkupDeletionMessage(error, "en"), /linked to an estimate line/);
  assert.match(blueprintMarkupDeletionMessage(error, "es"), /vinculada a una partida/);
  assert.equal(blueprintMarkupDeletionMessage(null, "es", true), blueprintMarkupDeletionMessage(error, "es"));
});

test("unrelated foreign key or database failures receive safe localized generic feedback", () => {
  const error = { code: "23503", message: "private table details" };
  assert.match(blueprintMarkupDeletionMessage(error, "en"), /Refresh the blueprint/);
  assert.match(blueprintMarkupDeletionMessage(error, "es"), /Actualiza el plano/);
  assert.doesNotMatch(blueprintMarkupDeletionMessage(error, "en"), /private table/);
});
