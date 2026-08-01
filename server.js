import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { detectAiCapability } from "./lib/ai-capability.js";
import { generateAssistantReply } from "./lib/assistant.js";

const fileName = fileURLToPath(import.meta.url);
const directory = path.dirname(fileName);
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 8080;

function createRateLimiter({ limit = 30, windowMs = 60_000 } = {}) {
  const buckets = new Map();
  return ip => {
    const now = Date.now();
    const windowStart = now - windowMs;
    const recent = (buckets.get(ip) || []).filter(timestamp => timestamp > windowStart);
    if (recent.length >= limit) {
      buckets.set(ip, recent);
      return false;
    }
    recent.push(now);
    buckets.set(ip, recent);
    if (buckets.size > 2_000) {
      for (const [key, timestamps] of buckets) {
        if (!timestamps.some(timestamp => timestamp > windowStart)) buckets.delete(key);
      }
    }
    return true;
  };
}

function isLoopbackOrigin(origin) {
  if (!origin) return true;
  try {
    const url = new URL(origin);
    return url.protocol === "http:"
      && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

export function createApp({
  aiCapability = {
    available: false,
    provider: null,
    providerLabel: null,
    authMode: "unavailable",
    reason: "ai_unavailable",
    model: null,
    location: null,
    projectId: "",
    apiKey: ""
  },
  assistant = generateAssistantReply,
  publicDirectory = path.join(directory, "public"),
  rateLimiter = createRateLimiter()
} = {}) {
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "750kb", strict: true, type: "application/json" }));
  app.use("/api", (request, response, next) => {
    if (!isLoopbackOrigin(request.get("origin"))) {
      response.status(403).json({ error: "本地 AI 服务拒绝了非本机来源。" });
      return;
    }
    response.setHeader("Cache-Control", "no-store");
    next();
  });

  app.get("/api/health", (_request, response) => {
    response.json({
      ok: true,
      aiAvailable: aiCapability.available === true,
      provider: aiCapability.available ? aiCapability.providerLabel : null,
      providerId: aiCapability.available ? aiCapability.provider : null,
      authMode: aiCapability.available ? aiCapability.authMode : "unavailable",
      reason: aiCapability.reason,
      location: aiCapability.available ? aiCapability.location : null,
      model: aiCapability.available ? aiCapability.model : null
    });
  });

  app.post("/api/assistant", async (request, response) => {
    if (!aiCapability.available) {
      response.status(503).json({ error: "未检测到可用的本地 AI provider 配置。" });
      return;
    }
    if (!rateLimiter(request.ip || "unknown")) {
      response.status(429).json({ error: "请求过于频繁，请稍后再试。" });
      return;
    }

    const message = typeof request.body?.message === "string" ? request.body.message.trim() : "";
    const projects = request.body?.projects;
    const suppliedToday = typeof request.body?.today === "string" ? request.body.today : "";
    const today = /^\d{4}-\d{2}-\d{2}$/.test(suppliedToday)
      ? suppliedToday
      : new Date().toISOString().slice(0, 10);

    if (!message || message.length > 8_000 || !Array.isArray(projects)) {
      response.status(400).json({ error: "消息或项目数据格式无效。" });
      return;
    }

    try {
      const assistantInput = {
        message,
        projects,
        today,
        provider: aiCapability.provider,
        model: aiCapability.model
      };
      if (aiCapability.provider === "google") {
        assistantInput.projectId = aiCapability.projectId;
        assistantInput.location = aiCapability.location;
      } else if (aiCapability.provider === "openrouter") {
        assistantInput.apiKey = aiCapability.apiKey;
        assistantInput.siteUrl = aiCapability.siteUrl;
        assistantInput.appName = aiCapability.appName;
      }
      const result = await assistant(assistantInput);
      response.json(result);
    } catch (error) {
      console.error("Assistant request failed", {
        name: error?.name,
        code: error?.code,
        status: error?.status,
        providerErrorType: error?.providerErrorType
      });
      response.status(502).json({ error: "AI provider 暂时不可用，请稍后重试。" });
    }
  });

  app.use("/api", (_request, response) => {
    response.status(404).json({ error: "API 不存在。" });
  });

  app.use(express.static(publicDirectory, {
    extensions: ["html"],
    maxAge: process.env.NODE_ENV === "production" ? "1h" : 0,
    setHeaders(response, requestedPath) {
      if (requestedPath.endsWith("index.html")) response.setHeader("Cache-Control", "no-store");
    }
  }));

  app.use((_request, response) => {
    response.sendFile(path.join(publicDirectory, "index.html"));
  });

  app.use((error, _request, response, _next) => {
    if (error?.type === "entity.too.large") {
      response.status(413).json({ error: "项目数据过大，无法处理。" });
      return;
    }
    if (error instanceof SyntaxError && "body" in error) {
      response.status(400).json({ error: "请求 JSON 无效。" });
      return;
    }
    console.error("Unhandled request error", { name: error?.name });
    response.status(500).json({ error: "服务器暂时无法处理请求。" });
  });

  return app;
}

export async function startServer({ env = process.env } = {}) {
  const host = DEFAULT_HOST;
  const port = Number(env.PORT || DEFAULT_PORT);
  const aiCapability = await detectAiCapability({ env });
  const app = createApp({ aiCapability });

  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, () => {
      console.log(`Project Pilot listening at http://${host}:${port}`);
      console.log(aiCapability.available
        ? `AI available through ${aiCapability.providerLabel} (${aiCapability.model}${aiCapability.location ? `, ${aiCapability.location}` : ""}).`
        : `AI disabled (${aiCapability.reason}).`);
      resolve(server);
    });
    server.once("error", reject);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileName) {
  startServer().catch(error => {
    console.error("Unable to start Project Pilot", { name: error?.name, message: error?.message });
    process.exitCode = 1;
  });
}
