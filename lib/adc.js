import { GoogleAuth } from "google-auth-library";

const CLOUD_PLATFORM_SCOPE = "https://www.googleapis.com/auth/cloud-platform";

export async function detectGoogleAdc({
  auth = new GoogleAuth({ scopes: [CLOUD_PLATFORM_SCOPE] }),
  configuredProjectId = ""
} = {}) {
  try {
    await auth.getClient();
    const projectId = String(configuredProjectId || await auth.getProjectId() || "").trim();
    if (!projectId) {
      return {
        available: false,
        projectId: "",
        reason: "project_id_missing"
      };
    }
    return {
      available: true,
      projectId,
      reason: "adc_detected"
    };
  } catch (error) {
    return {
      available: false,
      projectId: "",
      reason: "adc_unavailable",
      error
    };
  }
}
