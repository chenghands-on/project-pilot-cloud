import test from "node:test";
import assert from "node:assert/strict";
import { detectGoogleAdc } from "../lib/adc.js";

test("ADC detection requires both credentials and a project ID", async () => {
  const noProject = await detectGoogleAdc({
    auth: {
      async getClient() { return {}; },
      async getProjectId() { return ""; }
    }
  });
  assert.deepEqual(noProject, {
    available: false,
    projectId: "",
    reason: "project_id_missing"
  });

  const ready = await detectGoogleAdc({
    configuredProjectId: "test-project",
    auth: {
      async getClient() { return {}; },
      async getProjectId() { throw new Error("configured ID should be used"); }
    }
  });
  assert.deepEqual(ready, {
    available: true,
    projectId: "test-project",
    reason: "adc_detected"
  });
});

test("ADC detection stays disabled when credential discovery fails", async () => {
  const result = await detectGoogleAdc({
    configuredProjectId: "test-project",
    auth: {
      async getClient() { throw new Error("ADC unavailable"); }
    }
  });
  assert.equal(result.available, false);
  assert.equal(result.projectId, "");
  assert.equal(result.reason, "adc_unavailable");
  assert.equal(result.error.message, "ADC unavailable");
});
