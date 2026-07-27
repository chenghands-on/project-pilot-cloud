import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { generateAssistantReply } from "./lib/assistant.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = Number(process.env.PORT || 8080);
const projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || "";
const location = process.env.GOOGLE_CLOUD_LOCATION || "global";
const model = process.env.GOOGLE_GENAI_MODEL || "gemini-2.5-flash";
const stateFile = process.env.PROJECT_PILOT_DATA_FILE
  || path.join(os.homedir(), ".project-pilot", "state.json");

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "750kb", strict: true }));

const requestBuckets = new Map();
function allowAssistantRequest(ip) {
  const now = Date.now();
  const windowStart = now - 60_000;
  const recent = (requestBuckets.get(ip) || []).filter(timestamp => timestamp > windowStart);
  if (recent.length >= 30) {
    requestBuckets.set(ip, recent);
    return false;
  }
  recent.push(now);
  requestBuckets.set(ip, recent);
  if (requestBuckets.size > 2000) {
    for (const [key, timestamps] of requestBuckets) {
      if (!timestamps.some(timestamp => timestamp > windowStart)) requestBuckets.delete(key);
    }
  }
  return true;
}

app.get("/api/health", (_request, response) => {
  response.json({
    ok: true,
    aiConfigured: Boolean(projectId),
    provider: "Google Cloud Vertex AI",
    authMode: projectId ? "adc" : "unconfigured",
    location,
    model
  });
});

app.get("/api/state", async (_request, response, next) => {
  try {
    const saved = JSON.parse(await readFile(stateFile, "utf8"));
    if (!saved || !Array.isArray(saved.projects)) {
      response.status(500).json({ error: "保存的数据格式无效。" });
      return;
    }
    response.json({ state: saved });
  } catch (error) {
    if (error?.code === "ENOENT") {
      response.status(404).json({ error: "尚无服务器备份。" });
      return;
    }
    next(error);
  }
});

app.put("/api/state", async (request, response, next) => {
  try {
    const candidate = request.body;
    if (!candidate || !Array.isArray(candidate.projects)) {
      response.status(400).json({ error: "项目数据格式无效。" });
      return;
    }

    const serialized = JSON.stringify(candidate, null, 2);
    if (Buffer.byteLength(serialized, "utf8") > 700_000) {
      response.status(413).json({ error: "项目数据过大，无法保存。" });
      return;
    }

    await mkdir(path.dirname(stateFile), { recursive: true });
    const temporaryFile = `${stateFile}.${process.pid}.tmp`;
    await writeFile(temporaryFile, serialized, { encoding: "utf8", mode: 0o600 });
    await rename(temporaryFile, stateFile);
    response.json({ ok: true, savedAt: new Date().toISOString() });
  } catch (error) {
    next(error);
  }
});

app.post("/api/assistant", async (request, response) => {
  if (!allowAssistantRequest(request.ip || "unknown")) {
    response.status(429).json({ error: "请求过于频繁，请稍后再试。" });
    return;
  }

  const message = typeof request.body?.message === "string" ? request.body.message.trim() : "";
  const projects = request.body?.projects;
  const suppliedToday = typeof request.body?.today === "string" ? request.body.today : "";
  const today = /^\d{4}-\d{2}-\d{2}$/.test(suppliedToday)
    ? suppliedToday
    : new Date().toISOString().slice(0, 10);

  if (!message || message.length > 8000 || !Array.isArray(projects)) {
    response.status(400).json({ error: "消息或项目数据格式无效。" });
    return;
  }

  try {
    const result = await generateAssistantReply({
      message,
      projects,
      today,
      projectId,
      location,
      model
    });
    response.json(result);
  } catch (error) {
    if (error?.code === "GCP_NOT_CONFIGURED") {
      response.status(503).json({ error: "Google Cloud AI 尚未配置。" });
      return;
    }
    console.error("Assistant request failed", {
      name: error?.name,
      message: error?.message,
      status: error?.status
    });
    response.status(502).json({ error: "Google Cloud AI 暂时不可用，请稍后重试。" });
  }
});

app.use(express.static(path.join(__dirname, "public"), {
  extensions: ["html"],
  maxAge: process.env.NODE_ENV === "production" ? "1h" : 0,
  setHeaders(response, filePath) {
    if (filePath.endsWith("index.html")) response.setHeader("Cache-Control", "no-store");
  }
}));

app.use((_request, response) => {
  response.sendFile(path.join(__dirname, "public", "index.html"));
});

app.use((error, _request, response, _next) => {
  if (error?.type === "entity.too.large") {
    response.status(413).json({ error: "项目数据过大，无法处理。" });
    return;
  }
  console.error("Unhandled request error", error);
  response.status(500).json({ error: "服务器暂时无法处理请求。" });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`Project Pilot listening on port ${port}`);
  console.log(`Project data file: ${stateFile}`);
});
