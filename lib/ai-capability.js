import { detectGoogleAdc } from "./adc.js";

export const DEFAULT_GOOGLE_MODEL = "gemini-2.5-flash";
export const DEFAULT_OPENROUTER_MODEL = "openai/gpt-oss-20b";

const PROVIDER_MODES = new Set(["auto", "google", "openrouter", "off"]);

function value(input) {
  return typeof input === "string" ? input.trim() : "";
}

function unavailable(reason) {
  return {
    available: false,
    provider: null,
    providerLabel: null,
    authMode: "unavailable",
    reason,
    model: null,
    location: null,
    projectId: "",
    apiKey: "",
    siteUrl: "",
    appName: ""
  };
}

function openRouterCapability(env) {
  const apiKey = value(env.OPENROUTER_API_KEY);
  if (!apiKey) return unavailable("openrouter_key_missing");
  return {
    available: true,
    provider: "openrouter",
    providerLabel: "OpenRouter",
    authMode: "api_key",
    reason: "openrouter_key_detected",
    model: value(env.OPENROUTER_MODEL) || DEFAULT_OPENROUTER_MODEL,
    location: null,
    projectId: "",
    apiKey,
    siteUrl: value(env.OPENROUTER_SITE_URL),
    appName: value(env.OPENROUTER_APP_NAME) || "Project Pilot"
  };
}

async function googleCapability(env, detectAdc) {
  const adc = await detectAdc({
    configuredProjectId: value(env.GOOGLE_CLOUD_PROJECT || env.GCLOUD_PROJECT)
  });
  if (!adc.available) return unavailable(adc.reason || "adc_unavailable");
  return {
    available: true,
    provider: "google",
    providerLabel: "Google Cloud Vertex AI",
    authMode: "adc",
    reason: "adc_detected",
    model: value(env.GOOGLE_GENAI_MODEL) || DEFAULT_GOOGLE_MODEL,
    location: value(env.GOOGLE_CLOUD_LOCATION) || "global",
    projectId: adc.projectId,
    apiKey: "",
    siteUrl: "",
    appName: "Project Pilot"
  };
}

export async function detectAiCapability({
  env = process.env,
  detectAdc = detectGoogleAdc
} = {}) {
  const mode = value(env.PROJECT_PILOT_AI_PROVIDER || "auto").toLowerCase();
  if (!PROVIDER_MODES.has(mode)) return unavailable("invalid_provider_mode");
  if (mode === "off") return unavailable("ai_disabled_by_config");
  if (mode === "openrouter") return openRouterCapability(env);
  if (mode === "google") return googleCapability(env, detectAdc);

  const google = await googleCapability(env, detectAdc);
  if (google.available) return google;
  const openrouter = openRouterCapability(env);
  if (openrouter.available) return openrouter;
  return unavailable(google.reason || openrouter.reason || "ai_unavailable");
}
