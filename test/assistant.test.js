import test from "node:test";
import assert from "node:assert/strict";
import {
  OPENROUTER_RESPONSE_SCHEMA,
  buildAssistantPrompt,
  generateOpenRouterAssistantReply,
  normalizeOperations,
  sanitizeProjects
} from "../lib/assistant.js";

test("sanitizeProjects keeps only the state the assistant needs", () => {
  const projects = sanitizeProjects([{
    id: "p1",
    name: "Bubble Paper",
    secretExtra: "drop me",
    priority: "unexpected",
    tasks: [{
      id: "t1",
      title: "Run experiment",
      due: "2026-08-01",
      status: "todo",
      comments: [{ text: "GPU queue" }]
    }, {
      id: "t2",
      title: "Abandoned direction",
      due: "2026-08-02",
      status: "closed",
      comments: [{ text: "No longer relevant" }]
    }]
  }]);

  assert.equal(projects[0].name, "Bubble Paper");
  assert.equal(projects[0].priority, "medium");
  assert.equal(projects[0].tasks[0].latestComment, "GPU queue");
  assert.equal(projects[0].tasks[1].status, "closed");
  assert.equal("secretExtra" in projects[0], false);
});

test("normalizeOperations rejects incomplete mutations", () => {
  const operations = normalizeOperations([
    { type: "create_task", projectId: "p1", title: "Read paper" },
    {
      type: "create_task",
      projectId: "p1",
      title: "Read paper",
      due: "2026-08-02",
      priority: "high",
      setAsNext: true
    },
    { type: "delete_project", projectId: "p1" }
  ]);

  assert.deepEqual(operations, [{
    type: "create_task",
    projectId: "p1",
    projectName: "",
    taskId: "",
    taskTitle: "",
    title: "Read paper",
    goal: "",
    comment: "",
    nextStep: "",
    due: "2026-08-02",
    deadline: "",
    priority: "high",
    setAsNext: true
  }]);
});

test("buildAssistantPrompt serializes the message and project state", () => {
  const prompt = JSON.parse(buildAssistantPrompt({
    message: "今天做什么？",
    projects: [{ id: "p1", name: "Bubble Paper", tasks: [] }],
    today: "2026-07-26"
  }));

  assert.equal(prompt.today, "2026-07-26");
  assert.equal(prompt.userMessage, "今天做什么？");
  assert.equal(prompt.projectState[0].name, "Bubble Paper");
});

test("normalizeOperations accepts incomplete-but-ended confirmation", () => {
  const operations = normalizeOperations([{
    type: "open_close_task",
    projectId: "p1",
    taskId: "t1"
  }]);

  assert.equal(operations.length, 1);
  assert.equal(operations[0].type, "open_close_task");
  assert.equal(operations[0].projectId, "p1");
  assert.equal(operations[0].taskId, "t1");
});

test("OpenRouter requests stay server-side and require structured output", async () => {
  let captured;
  const result = await generateOpenRouterAssistantReply({
    message: "What should I do?",
    projects: [{ id: "p1", name: "Test project", tasks: [] }],
    today: "2026-08-01",
    apiKey: "test-openrouter-key",
    model: "example/model",
    siteUrl: "https://example.test/project-pilot",
    appName: "Project Pilot Test",
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [{
              message: {
                content: JSON.stringify({
                  reply: "Start with the next step.",
                  operations: []
                })
              }
            }]
          };
        }
      };
    }
  });

  assert.deepEqual(result, { reply: "Start with the next step.", operations: [] });
  assert.equal(captured.url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(captured.options.headers.Authorization, "Bearer test-openrouter-key");
  assert.equal(captured.options.headers["HTTP-Referer"], "https://example.test/project-pilot");
  assert.equal(captured.options.headers["X-OpenRouter-Title"], "Project Pilot Test");
  const body = JSON.parse(captured.options.body);
  assert.equal(body.model, "example/model");
  assert.equal(body.response_format.type, "json_schema");
  assert.equal(body.response_format.json_schema.strict, true);
  assert.deepEqual(body.response_format.json_schema.schema, OPENROUTER_RESPONSE_SCHEMA);
  assert.equal(body.provider.require_parameters, true);
  assert.equal(JSON.parse(body.messages[1].content).projectState[0].name, "Test project");
});

test("OpenRouter errors expose status without echoing the API key", async () => {
  await assert.rejects(() => generateOpenRouterAssistantReply({
    message: "hello",
    projects: [],
    today: "2026-08-01",
    apiKey: "test-openrouter-key",
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      async json() {
        return { error: { code: 401, message: "invalid key", metadata: { error_type: "authentication" } } };
      }
    })
  }), error => (
    error.code === "OPENROUTER_REQUEST_FAILED"
    && error.status === 401
    && error.providerErrorType === "authentication"
    && !error.message.includes("test-openrouter-key")
  ));
});
