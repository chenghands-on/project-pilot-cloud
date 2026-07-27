import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAssistantPrompt,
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
