import test from "node:test";
import assert from "node:assert/strict";
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  MAX_BACKUP_BYTES,
  StateTransitionError,
  StateValidationError,
  closeTask,
  completeTask,
  createEmptyState,
  followUpTask,
  normalizeState,
  parseBackup,
  reopenTask,
  serializeBackup,
  updateTaskCompletionDate,
  updateTaskDates
} from "../public/state.js";

const NOW = "2026-08-01T12:00:00.000Z";

function stateWithTasks() {
  return normalizeState({
    view: "projects",
    projectFilter: "all",
    selectedProjectId: "p1",
    projects: [{
      id: "p1",
      name: "Test project",
      status: "active",
      priority: "high",
      progress: 20,
      nextStep: "First task",
      tasks: [
        { id: "t1", title: "First task", due: "2026-08-02", status: "todo", priority: "high" },
        { id: "t2", title: "Second task", due: "2026-08-03", status: "todo", priority: "medium" }
      ],
      updates: []
    }],
    inbox: [],
    messages: []
  });
}

test("new users receive an empty local-first workspace", () => {
  assert.deepEqual(createEmptyState(), {
    view: "today",
    projectFilter: "active",
    selectedProjectId: null,
    projects: [],
    inbox: [],
    messages: []
  });
});

test("normalizeState keeps supported data and strips unsafe IDs and unknown fields", () => {
  const normalized = normalizeState({
    view: "invalid",
    projectFilter: "invalid",
    selectedProjectId: "bad id",
    projects: [{
      id: "bad id",
      name: "Project",
      color: "javascript:alert(1)",
      secretExtra: "not part of the state schema",
      tasks: [
        { id: "task id", title: "Do work", status: "unexpected", completedDate: "2026-07-31" },
        { id: "done-task", title: "Finished work", status: "done", completedAt: "2026-07-30T20:00:00.000Z" }
      ]
    }]
  });

  assert.equal(normalized.view, "today");
  assert.equal(normalized.projectFilter, "active");
  assert.equal(normalized.projects[0].id, "badid");
  assert.equal(normalized.projects[0].color, "#7658d7");
  assert.equal(normalized.projects[0].tasks[0].status, "todo");
  assert.equal("completedDate" in normalized.projects[0].tasks[0], false);
  assert.equal(normalized.projects[0].tasks[1].completedDate, "2026-07-30");
  assert.equal("secretExtra" in normalized.projects[0], false);
});

test("versioned backups round-trip and legacy raw-state backups remain importable", () => {
  const original = stateWithTasks();
  const serialized = serializeBackup(original, NOW);
  const envelope = JSON.parse(serialized);

  assert.equal(envelope.format, BACKUP_FORMAT);
  assert.equal(envelope.version, BACKUP_VERSION);
  assert.equal(envelope.exportedAt, NOW);
  assert.deepEqual(parseBackup(serialized), original);
  assert.deepEqual(parseBackup(JSON.stringify(original)), original);
});

test("backup round-trip preserves every user-owned workspace collection", () => {
  const original = normalizeState({
    view: "inbox",
    projectFilter: "all",
    selectedProjectId: "p1",
    projects: [{
      id: "p1",
      name: "Backed-up project",
      description: "Private planning context",
      status: "active",
      priority: "high",
      deadline: "2026-09-01",
      nextStep: "Verify restore",
      tasks: [
        {
          id: "t1",
          title: "Verify restore",
          due: "2026-08-02",
          status: "closed",
          priority: "medium",
          closedAt: NOW,
          comments: [{ id: "c1", text: "No longer needed", at: NOW, type: "closure" }]
        },
        {
          id: "t2",
          title: "Ship result",
          due: "2026-07-31",
          status: "done",
          priority: "high",
          completedDate: "2026-07-30"
        }
      ],
      updates: [{ id: "u1", text: "Recorded timeline entry", at: NOW }]
    }],
    inbox: [{ id: "i1", text: "Unsorted thought", at: NOW }],
    messages: [
      { id: "m1", role: "user", text: "What should I do?", at: NOW },
      { id: "m2", role: "assistant", text: "Verify restore.", at: NOW }
    ]
  });

  assert.deepEqual(parseBackup(serializeBackup(original, NOW)), original);
  assert.equal(original.projects[0].tasks[1].completedDate, "2026-07-30");
});

test("backup parser rejects malformed, oversized, and unsupported backups", () => {
  assert.throws(() => parseBackup("not json"), error => (
    error instanceof StateValidationError && error.code === "INVALID_JSON"
  ));
  assert.throws(() => parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 999, state: {} })), error => (
    error instanceof StateValidationError && error.code === "UNSUPPORTED_BACKUP"
  ));
  assert.throws(() => parseBackup(" ".repeat(MAX_BACKUP_BYTES + 1)), error => (
    error instanceof StateValidationError && error.code === "BACKUP_TOO_LARGE"
  ));
});

test("backup serializer refuses to create a file that the importer cannot read", () => {
  const oversizedState = {
    ...createEmptyState(),
    inbox: Array.from({ length: 600 }, (_, index) => ({
      id: `i${index}`,
      text: "x".repeat(20_000),
      at: NOW
    }))
  };
  assert.throws(() => serializeBackup(oversizedState, NOW), error => (
    error instanceof StateValidationError && error.code === "BACKUP_TOO_LARGE"
  ));
});

test("completing a task preserves an optional comment and creates an optional next task", () => {
  const state = stateWithTasks();
  const result = completeTask(state, "p1", "t1", {
    comment: "Result recorded",
    nextTitle: "Write report",
    nextDue: "2026-08-05",
    nextPriority: "low",
    completedDate: "2026-07-31",
    now: NOW
  });

  assert.equal(result.task.status, "done");
  assert.equal(result.task.completedDate, "2026-07-31");
  assert.equal(result.task.comments[0].text, "Result recorded");
  assert.equal(result.nextTask.title, "Write report");
  assert.equal(result.project.nextStep, "Write report");
  assert.equal(result.project.progress, 25);
  assert.match(result.project.updates[0].text, /完成待办/);
  assert.match(result.project.updates[0].text, /完成日期：2026-07-31/);
});

test("completing without a next task selects another open task", () => {
  const state = stateWithTasks();
  completeTask(state, "p1", "t1", { now: NOW });

  assert.equal(state.projects[0].nextStep, "Second task");
  const completed = state.projects[0].tasks.find(task => task.id === "t1");
  assert.equal(completed.status, "done");
  assert.equal(completed.completedDate, "2026-08-01");
});

test("completion dates can be added or edited only for completed tasks", () => {
  const state = stateWithTasks();
  completeTask(state, "p1", "t1", { completedDate: "2026-07-30", now: NOW });

  const changed = updateTaskCompletionDate(state, "p1", "t1", {
    completedDate: "2026-07-31",
    now: "2026-08-02T12:00:00.000Z"
  });
  assert.equal(changed.changed, true);
  assert.equal(changed.task.completedDate, "2026-07-31");
  assert.match(changed.project.updates[0].text, /2026-07-30 → 2026-07-31/);

  const unchanged = updateTaskCompletionDate(state, "p1", "t1", {
    completedDate: "2026-07-31"
  });
  assert.equal(unchanged.changed, false);

  assert.throws(
    () => updateTaskCompletionDate(state, "p1", "t1", { completedDate: "" }),
    error => error instanceof StateTransitionError && error.code === "COMPLETION_DATE_REQUIRED"
  );
  assert.throws(
    () => updateTaskCompletionDate(state, "p1", "t2", { completedDate: "2026-07-31" }),
    error => error instanceof StateTransitionError && error.code === "TASK_NOT_COMPLETED"
  );
});

test("task deadlines can be edited in every status without changing the project deadline", () => {
  const state = stateWithTasks();
  const project = state.projects[0];
  project.deadline = "2026-09-01";

  const openResult = updateTaskDates(state, "p1", "t1", {
    due: "2026-08-10",
    now: "2026-08-02T12:00:00.000Z"
  });
  assert.equal(openResult.changed, true);
  assert.deepEqual(openResult.changedFields, ["due"]);
  assert.equal(openResult.task.due, "2026-08-10");
  assert.equal(project.deadline, "2026-09-01");
  assert.match(project.updates[0].text, /DDL：2026-08-02 → 2026-08-10/);

  completeTask(state, "p1", "t1", { completedDate: "2026-08-01", now: NOW });
  const updateCount = project.updates.length;
  const doneResult = updateTaskDates(state, "p1", "t1", {
    due: "2026-08-12",
    completedDate: "2026-07-31",
    now: "2026-08-03T12:00:00.000Z"
  });
  assert.deepEqual(doneResult.changedFields, ["due", "completedDate"]);
  assert.equal(doneResult.task.due, "2026-08-12");
  assert.equal(doneResult.task.completedDate, "2026-07-31");
  assert.equal(project.updates.length, updateCount + 1);
  assert.match(project.updates[0].text, /DDL：2026-08-10 → 2026-08-12/);
  assert.match(project.updates[0].text, /完成日期：2026-08-01 → 2026-07-31/);

  closeTask(state, "p1", "t2", { reason: "No longer needed", now: NOW });
  const closedResult = updateTaskDates(state, "p1", "t2", { due: "2026-08-15" });
  assert.equal(closedResult.changed, true);
  assert.equal(closedResult.task.due, "2026-08-15");

  const unchanged = updateTaskDates(state, "p1", "t2", { due: "2026-08-15" });
  assert.equal(unchanged.changed, false);
  assert.deepEqual(unchanged.changedFields, []);
});

test("task date edits validate deadlines and completion status before mutating state", () => {
  const state = stateWithTasks();
  assert.throws(
    () => updateTaskDates(state, "p1", "t1", { due: "" }),
    error => error instanceof StateTransitionError && error.code === "TASK_DUE_DATE_REQUIRED"
  );
  assert.throws(
    () => updateTaskDates(state, "p1", "t1", {
      due: "2026-08-10",
      completedDate: "2026-08-01"
    }),
    error => error instanceof StateTransitionError && error.code === "TASK_NOT_COMPLETED"
  );
  assert.equal(state.projects[0].tasks[0].due, "2026-08-02");
});

test("following up keeps the original open and requires comment, next task, and deadline", () => {
  const state = stateWithTasks();
  assert.throws(() => followUpTask(state, "p1", "t1", { comment: "Blocked" }), error => (
    error instanceof StateTransitionError && error.code === "FOLLOWUP_FIELDS_REQUIRED"
  ));

  const result = followUpTask(state, "p1", "t1", {
    comment: "Waiting for review",
    nextTitle: "Ping reviewer",
    nextDue: "2026-08-04",
    nextPriority: "high",
    now: NOW
  });
  assert.equal(result.task.status, "todo");
  assert.equal(result.task.comments[0].type, "followup");
  assert.equal(result.nextTask.title, "Ping reviewer");
  assert.equal(result.project.nextStep, "Ping reviewer");
});

test("closing an incomplete task requires and preserves a reason", () => {
  const state = stateWithTasks();
  assert.throws(() => closeTask(state, "p1", "t1", { reason: "  " }), error => (
    error instanceof StateTransitionError && error.code === "CLOSURE_REASON_REQUIRED"
  ));

  const result = closeTask(state, "p1", "t1", { reason: "Direction is obsolete", now: NOW });
  assert.equal(result.task.status, "closed");
  assert.equal(result.task.closedAt, NOW);
  assert.equal(result.task.comments[0].type, "closure");
  assert.equal(result.task.comments[0].text, "Direction is obsolete");
  assert.equal(result.project.nextStep, "Second task");
  assert.match(result.project.updates[0].text, /原因：Direction is obsolete/);
});

test("done and closed tasks can be reopened", () => {
  const completed = stateWithTasks();
  completeTask(completed, "p1", "t1", { now: NOW });
  reopenTask(completed, "p1", "t1", "2026-08-02T12:00:00.000Z");
  const reopenedCompleted = completed.projects[0].tasks.find(task => task.id === "t1");
  assert.equal(reopenedCompleted.status, "todo");
  assert.equal("completedDate" in reopenedCompleted, false);
  assert.equal(completed.projects[0].progress, 20);

  const closed = stateWithTasks();
  closeTask(closed, "p1", "t1", { reason: "Paused", now: NOW });
  reopenTask(closed, "p1", "t1", "2026-08-02T12:00:00.000Z");
  const reopened = closed.projects[0].tasks.find(task => task.id === "t1");
  assert.equal(reopened.status, "todo");
  assert.equal("closedAt" in reopened, false);
});
