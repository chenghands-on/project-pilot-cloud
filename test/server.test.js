import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { createApp } from "../server.js";

async function serve(app) {
  const server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      server.close();
      await once(server, "close");
    }
  };
}

test("health exposes no AI details when no provider is available", async t => {
  const server = await serve(createApp());
  t.after(server.close);

  const response = await fetch(`${server.baseUrl}/api/health`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    ok: true,
    aiAvailable: false,
    provider: null,
    providerId: null,
    authMode: "unavailable",
    reason: "ai_unavailable",
    location: null,
    model: null
  });
});

test("assistant is gated before payload processing when AI is unavailable", async t => {
  let called = false;
  const server = await serve(createApp({
    assistant: async () => {
      called = true;
      return { reply: "unexpected", operations: [] };
    }
  }));
  t.after(server.close);

  const response = await fetch(`${server.baseUrl}/api/assistant`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "hello", projects: [], today: "2026-08-01" })
  });
  assert.equal(response.status, 503);
  assert.equal(called, false);
});

test("assistant validates input and forwards Google provider configuration", async t => {
  const calls = [];
  const server = await serve(createApp({
    aiCapability: {
      available: true,
      provider: "google",
      providerLabel: "Google Cloud Vertex AI",
      authMode: "adc",
      projectId: "test-project",
      location: "us-central1",
      model: "test-model",
      reason: "adc_detected"
    },
    assistant: async input => {
      calls.push(input);
      return { reply: "ok", operations: [] };
    }
  }));
  t.after(server.close);

  const invalid = await fetch(`${server.baseUrl}/api/assistant`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "", projects: [] })
  });
  assert.equal(invalid.status, 400);
  assert.equal(calls.length, 0);

  const valid = await fetch(`${server.baseUrl}/api/assistant`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "hello", projects: [{ id: "p1" }], today: "2026-08-01" })
  });
  assert.equal(valid.status, 200);
  assert.deepEqual(await valid.json(), { reply: "ok", operations: [] });
  assert.deepEqual(calls[0], {
    message: "hello",
    projects: [{ id: "p1" }],
    today: "2026-08-01",
    provider: "google",
    model: "test-model",
    projectId: "test-project",
    location: "us-central1"
  });
});

test("OpenRouter health never exposes the API key and requests receive it only server-side", async t => {
  const calls = [];
  const server = await serve(createApp({
    aiCapability: {
      available: true,
      provider: "openrouter",
      providerLabel: "OpenRouter",
      authMode: "api_key",
      apiKey: "test-openrouter-key",
      model: "example/model",
      location: null,
      projectId: "",
      siteUrl: "https://example.test",
      appName: "Project Pilot Test",
      reason: "openrouter_key_detected"
    },
    assistant: async input => {
      calls.push(input);
      return { reply: "ok", operations: [] };
    }
  }));
  t.after(server.close);

  const healthResponse = await fetch(`${server.baseUrl}/api/health`);
  const healthText = await healthResponse.text();
  assert.equal(healthText.includes("test-openrouter-key"), false);
  assert.deepEqual(JSON.parse(healthText), {
    ok: true,
    aiAvailable: true,
    provider: "OpenRouter",
    providerId: "openrouter",
    authMode: "api_key",
    reason: "openrouter_key_detected",
    location: null,
    model: "example/model"
  });

  const response = await fetch(`${server.baseUrl}/api/assistant`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "hello", projects: [], today: "2026-08-01" })
  });
  assert.equal(response.status, 200);
  assert.deepEqual(calls[0], {
    message: "hello",
    projects: [],
    today: "2026-08-01",
    provider: "openrouter",
    model: "example/model",
    apiKey: "test-openrouter-key",
    siteUrl: "https://example.test",
    appName: "Project Pilot Test"
  });
});

test("local API rejects cross-origin browser requests", async t => {
  const server = await serve(createApp());
  t.after(server.close);

  const response = await fetch(`${server.baseUrl}/api/health`, {
    headers: { Origin: "https://example.com" }
  });
  assert.equal(response.status, 403);
});

test("server has no project state persistence API", async t => {
  const server = await serve(createApp());
  t.after(server.close);

  const getResponse = await fetch(`${server.baseUrl}/api/state`);
  assert.equal(getResponse.status, 404);
  const putResponse = await fetch(`${server.baseUrl}/api/state`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projects: [{ name: "must stay local" }] })
  });
  assert.equal(putResponse.status, 404);
});

test("server returns JSON errors for malformed and oversized requests", async t => {
  const server = await serve(createApp());
  t.after(server.close);

  const malformed = await fetch(`${server.baseUrl}/api/assistant`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{"
  });
  assert.equal(malformed.status, 400);
  assert.match((await malformed.json()).error, /JSON/);

  const oversized = await fetch(`${server.baseUrl}/api/assistant`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "x".repeat(800_000), projects: [] })
  });
  assert.equal(oversized.status, 413);
});

test("server serves the static app and browser storage modules", async t => {
  const server = await serve(createApp());
  t.after(server.close);

  const page = await fetch(`${server.baseUrl}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Project Pilot/);
  const stateModule = await fetch(`${server.baseUrl}/state.js`);
  assert.equal(stateModule.status, 200);
  assert.match(await stateModule.text(), /export const STORAGE_KEY/);
  const backupModule = await fetch(`${server.baseUrl}/backup-store.js`);
  assert.equal(backupModule.status, 200);
  assert.match(await backupModule.text(), /export const BACKUP_FILE_NAME/);
});
