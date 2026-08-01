import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_GOOGLE_MODEL,
  DEFAULT_OPENROUTER_MODEL,
  detectAiCapability
} from "../lib/ai-capability.js";

const adcAvailable = async ({ configuredProjectId }) => ({
  available: true,
  projectId: configuredProjectId || "detected-project",
  reason: "adc_detected"
});

const adcUnavailable = async () => ({
  available: false,
  projectId: "",
  reason: "adc_unavailable"
});

test("auto mode prefers Google ADC when both providers are configured", async () => {
  const capability = await detectAiCapability({
    env: {
      PROJECT_PILOT_AI_PROVIDER: "auto",
      GOOGLE_CLOUD_PROJECT: "google-project",
      OPENROUTER_API_KEY: "test-openrouter-key"
    },
    detectAdc: adcAvailable
  });

  assert.equal(capability.available, true);
  assert.equal(capability.provider, "google");
  assert.equal(capability.authMode, "adc");
  assert.equal(capability.projectId, "google-project");
  assert.equal(capability.model, DEFAULT_GOOGLE_MODEL);
  assert.equal(capability.apiKey, "");
});

test("auto mode falls back to OpenRouter when ADC is unavailable", async () => {
  const capability = await detectAiCapability({
    env: { OPENROUTER_API_KEY: "test-openrouter-key" },
    detectAdc: adcUnavailable
  });

  assert.equal(capability.available, true);
  assert.equal(capability.provider, "openrouter");
  assert.equal(capability.authMode, "api_key");
  assert.equal(capability.model, DEFAULT_OPENROUTER_MODEL);
  assert.equal(capability.apiKey, "test-openrouter-key");
  assert.equal(capability.projectId, "");
});

test("explicit OpenRouter mode does not inspect Google ADC", async () => {
  const capability = await detectAiCapability({
    env: {
      PROJECT_PILOT_AI_PROVIDER: "openrouter",
      OPENROUTER_API_KEY: "test-openrouter-key",
      OPENROUTER_MODEL: "example/model"
    },
    detectAdc: async () => {
      throw new Error("ADC should not be called");
    }
  });

  assert.equal(capability.provider, "openrouter");
  assert.equal(capability.model, "example/model");
});

test("off, invalid, and missing-key configurations stay disabled", async () => {
  const off = await detectAiCapability({
    env: { PROJECT_PILOT_AI_PROVIDER: "off", OPENROUTER_API_KEY: "test-openrouter-key" },
    detectAdc: adcAvailable
  });
  assert.equal(off.available, false);
  assert.equal(off.reason, "ai_disabled_by_config");

  const invalid = await detectAiCapability({
    env: { PROJECT_PILOT_AI_PROVIDER: "unknown" },
    detectAdc: adcAvailable
  });
  assert.equal(invalid.reason, "invalid_provider_mode");

  const missing = await detectAiCapability({
    env: { PROJECT_PILOT_AI_PROVIDER: "openrouter" },
    detectAdc: adcAvailable
  });
  assert.equal(missing.available, false);
  assert.equal(missing.reason, "openrouter_key_missing");
});
