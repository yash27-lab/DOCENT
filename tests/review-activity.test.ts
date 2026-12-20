import assert from "node:assert/strict";
import { test } from "node:test";
import { activityLabel, restoreActivity } from "../shared/review-activity";

test("history only restores known metadata and produces distinct review labels", () => {
  const data = [
    {kind:"field",fieldKey:"amountDue",action:"edited",at:"2026-12-20T00:00:00Z",sourceSha256:"a".repeat(64),value:"secret"},
    {kind:"unknown",at:"2026-12-20T00:01:00Z"},
    {kind:"decision",from:"Pending",to:"Approved",at:"2026-12-20T00:01:00Z",sourceSha256:null}
  ];
  const items = restoreActivity(data);
  assert.equal(items.length,2);
  assert.equal(activityLabel(items[0],new Map([["amountDue","Amount due"]])),"Edited Amount due");
  assert.equal(activityLabel(items[1]),"Pending → Approved");
  assert.ok(!JSON.stringify(items).includes("secret"));
});
