export const STORAGE_KEY = "project-pilot-research-v2";
export const BACKUP_FORMAT = "project-pilot";
export const BACKUP_VERSION = 1;
export const MAX_BACKUP_BYTES = 10_000_000;

const LIMITS = Object.freeze({
  projects: 200,
  tasks: 500,
  comments: 500,
  updates: 1_000,
  inbox: 1_000,
  messages: 100
});

export class StateValidationError extends Error {
  constructor(message, code = "INVALID_STATE") {
    super(message);
    this.name = "StateValidationError";
    this.code = code;
  }
}

export class StateTransitionError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "StateTransitionError";
    this.code = code;
  }
}

function text(value, maxLength = 5_000) {
  return typeof value === "string" ? value.slice(0, maxLength) : "";
}

function id(value, prefix) {
  const safe = text(value, 120).replace(/[^a-zA-Z0-9_.:-]/g, "");
  return safe || createId(prefix);
}

function createId(prefix) {
  if (globalThis.crypto?.randomUUID) return `${prefix}${globalThis.crypto.randomUUID()}`;
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function date(value) {
  const candidate = text(value, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(candidate) ? candidate : "";
}

function timestamp(value) {
  const candidate = text(value, 40);
  return Number.isNaN(Date.parse(candidate)) ? "" : candidate;
}

function priority(value) {
  return ["high", "medium", "low"].includes(value) ? value : "medium";
}

function projectStatus(value) {
  return ["active", "paused", "completed"].includes(value) ? value : "active";
}

function taskStatus(value) {
  return ["todo", "done", "closed"].includes(value) ? value : "todo";
}

function color(value) {
  return /^#[0-9a-fA-F]{6}$/.test(value || "") ? value : "#7658d7";
}

function normalizeComment(comment) {
  return {
    id: id(comment?.id, "c"),
    text: text(comment?.text, 10_000),
    at: timestamp(comment?.at),
    type: ["completion", "followup", "closure", "creation"].includes(comment?.type)
      ? comment.type
      : "creation"
  };
}

function normalizeTask(task) {
  const normalized = {
    id: id(task?.id, "t"),
    title: text(task?.title, 2_000),
    due: date(task?.due),
    status: taskStatus(task?.status),
    priority: priority(task?.priority),
    notes: text(task?.notes, 10_000),
    comments: Array.isArray(task?.comments)
      ? task.comments.slice(0, LIMITS.comments).map(normalizeComment)
      : []
  };
  const completedDate = date(task?.completedDate)
    || timestamp(task?.completedAt).slice(0, 10);
  if (normalized.status === "done" && completedDate) normalized.completedDate = completedDate;
  const closedAt = timestamp(task?.closedAt);
  if (normalized.status === "closed" && closedAt) normalized.closedAt = closedAt;
  return normalized;
}

function normalizeUpdate(update) {
  return {
    id: id(update?.id, "u"),
    text: text(update?.text, 20_000),
    at: timestamp(update?.at)
  };
}

function normalizeProject(project) {
  const goal = text(project?.goal || project?.description, 10_000);
  const progress = project?.progress === null || project?.progress === undefined
    ? null
    : Math.max(0, Math.min(100, Number(project.progress) || 0));
  return {
    id: id(project?.id, "p"),
    name: text(project?.name, 1_000),
    description: text(project?.description || project?.goal, 10_000),
    goal,
    status: projectStatus(project?.status),
    priority: priority(project?.priority),
    deadline: date(project?.deadline),
    startDate: date(project?.startDate),
    area: text(project?.area, 1_000),
    progress,
    color: color(project?.color),
    nextStep: text(project?.nextStep, 2_000),
    lastUpdated: timestamp(project?.lastUpdated),
    tasks: Array.isArray(project?.tasks)
      ? project.tasks.slice(0, LIMITS.tasks).map(normalizeTask)
      : [],
    updates: Array.isArray(project?.updates)
      ? project.updates.slice(0, LIMITS.updates).map(normalizeUpdate)
      : []
  };
}

export function createEmptyState() {
  return {
    view: "today",
    projectFilter: "active",
    selectedProjectId: null,
    projects: [],
    inbox: [],
    messages: []
  };
}

export function normalizeState(candidate) {
  if (!candidate || typeof candidate !== "object" || !Array.isArray(candidate.projects)) {
    throw new StateValidationError("备份中缺少有效的 projects 数组。");
  }

  const projects = candidate.projects.slice(0, LIMITS.projects).map(normalizeProject);
  const selectedProjectId = text(candidate.selectedProjectId, 120);
  return {
    view: ["today", "projects", "inbox"].includes(candidate.view) ? candidate.view : "today",
    projectFilter: ["active", "paused", "completed", "all"].includes(candidate.projectFilter)
      ? candidate.projectFilter
      : "active",
    selectedProjectId: projects.some(project => project.id === selectedProjectId)
      ? selectedProjectId
      : null,
    projects,
    inbox: Array.isArray(candidate.inbox)
      ? candidate.inbox.slice(0, LIMITS.inbox).map(item => ({
          id: id(item?.id, "i"),
          text: text(item?.text, 20_000),
          at: timestamp(item?.at)
        }))
      : [],
    messages: Array.isArray(candidate.messages)
      ? candidate.messages.slice(-LIMITS.messages).map(message => ({
          id: id(message?.id, "m"),
          role: message?.role === "user" ? "user" : "assistant",
          text: text(message?.text, 20_000),
          at: timestamp(message?.at)
        }))
      : []
  };
}

export function serializeBackup(state, exportedAt = new Date().toISOString()) {
  const serialized = JSON.stringify({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt,
    state: normalizeState(state)
  }, null, 2);
  if (new TextEncoder().encode(serialized).byteLength > MAX_BACKUP_BYTES) {
    throw new StateValidationError("备份文件超过 10 MB 限制。", "BACKUP_TOO_LARGE");
  }
  return serialized;
}

export function parseBackup(serialized) {
  if (typeof serialized !== "string") {
    throw new StateValidationError("备份必须是 JSON 文本。", "INVALID_JSON");
  }
  if (new TextEncoder().encode(serialized).byteLength > MAX_BACKUP_BYTES) {
    throw new StateValidationError("备份文件超过 10 MB 限制。", "BACKUP_TOO_LARGE");
  }

  let parsed;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new StateValidationError("无法解析备份 JSON。", "INVALID_JSON");
  }

  if (parsed?.format !== undefined) {
    if (parsed.format !== BACKUP_FORMAT || parsed.version !== BACKUP_VERSION) {
      throw new StateValidationError("备份格式或版本不受支持。", "UNSUPPORTED_BACKUP");
    }
    return normalizeState(parsed.state);
  }

  // 兼容产品化之前导出的原始 state JSON。
  return normalizeState(parsed);
}

export function isTaskOpen(task) {
  return task?.status !== "done" && task?.status !== "closed";
}

function findOpenTask(state, projectId, taskId) {
  const project = state.projects.find(item => item.id === projectId);
  const task = project?.tasks.find(item => item.id === taskId);
  if (!project || !task) {
    throw new StateTransitionError("找不到指定待办。", "TASK_NOT_FOUND");
  }
  if (!isTaskOpen(task)) {
    throw new StateTransitionError("该待办已经结束。", "TASK_NOT_OPEN");
  }
  project.updates ||= [];
  task.comments ||= [];
  return { project, task };
}

export function completeTask(state, projectId, taskId, options = {}) {
  const { project, task } = findOpenTask(state, projectId, taskId);
  const now = options.now || new Date().toISOString();
  const comment = text(options.comment, 10_000).trim();
  const nextTitle = text(options.nextTitle, 2_000).trim();
  const completedDate = date(options.completedDate)
    || date(text(now, 40).slice(0, 10))
    || new Date().toISOString().slice(0, 10);

  task.status = "done";
  task.completedDate = completedDate;
  if (comment) task.comments.unshift({ id: createId("c"), text: comment, at: now, type: "completion" });

  let nextTask = null;
  if (nextTitle) {
    nextTask = {
      id: createId("t"),
      title: nextTitle,
      due: date(options.nextDue),
      status: "todo",
      priority: priority(options.nextPriority),
      notes: "",
      comments: []
    };
    project.tasks.unshift(nextTask);
    project.nextStep = nextTask.title;
  } else if (project.nextStep === task.title) {
    project.nextStep = project.tasks.find(isTaskOpen)?.title || "";
  }

  const updateParts = [`完成待办：${task.title}（完成日期：${completedDate}）`];
  if (comment) updateParts.push(`Comment：${comment}`);
  if (nextTask) updateParts.push(`下一待办：${nextTask.title}（DDL：${nextTask.due || "未设置"}）`);
  project.updates.unshift({ id: createId("u"), text: updateParts.join("\n"), at: now });
  project.lastUpdated = now;
  project.progress = Math.min(100, (Number(project.progress) || 0) + 5);
  return { project, task, nextTask };
}

export function updateTaskDates(state, projectId, taskId, options = {}) {
  const project = state.projects.find(item => item.id === projectId);
  const task = project?.tasks.find(item => item.id === taskId);
  if (!project || !task) {
    throw new StateTransitionError("找不到指定待办。", "TASK_NOT_FOUND");
  }

  const hasDue = Object.prototype.hasOwnProperty.call(options, "due");
  const hasCompletedDate = Object.prototype.hasOwnProperty.call(options, "completedDate");
  const nextDue = hasDue ? date(options.due) : date(task.due);
  const nextCompletedDate = hasCompletedDate ? date(options.completedDate) : date(task.completedDate);
  if (hasDue && !nextDue) {
    throw new StateTransitionError("请选择有效的待办 DDL。", "TASK_DUE_DATE_REQUIRED");
  }
  if (hasCompletedDate && task.status !== "done") {
    throw new StateTransitionError("只有已完成待办可以修改完成日期。", "TASK_NOT_COMPLETED");
  }
  if (hasCompletedDate && !nextCompletedDate) {
    throw new StateTransitionError("请选择有效的完成日期。", "COMPLETION_DATE_REQUIRED");
  }

  const previousDue = date(task.due);
  const previousDate = date(task.completedDate);
  const dueChanged = hasDue && previousDue !== nextDue;
  const completedDateChanged = hasCompletedDate && previousDate !== nextCompletedDate;
  const changedFields = [
    ...(dueChanged ? ["due"] : []),
    ...(completedDateChanged ? ["completedDate"] : [])
  ];
  if (!changedFields.length) {
    return { project, task, changed: false, changedFields };
  }

  const now = options.now || new Date().toISOString();
  if (dueChanged) task.due = nextDue;
  if (completedDateChanged) task.completedDate = nextCompletedDate;
  project.lastUpdated = now;
  project.updates ||= [];
  const changes = [];
  if (dueChanged) changes.push(`DDL：${previousDue || "未设置"} → ${nextDue}`);
  if (completedDateChanged) changes.push(`完成日期：${previousDate || "未记录"} → ${nextCompletedDate}`);
  project.updates.unshift({
    id: createId("u"),
    text: `待办日期修改：${task.title}\n${changes.join("\n")}`,
    at: now
  });
  return { project, task, changed: true, changedFields };
}

export function updateTaskCompletionDate(state, projectId, taskId, options = {}) {
  return updateTaskDates(state, projectId, taskId, {
    completedDate: options.completedDate,
    ...(options.now ? { now: options.now } : {})
  });
}

export function followUpTask(state, projectId, taskId, options = {}) {
  const { project, task } = findOpenTask(state, projectId, taskId);
  const comment = text(options.comment, 10_000).trim();
  const nextTitle = text(options.nextTitle, 2_000).trim();
  const nextDue = date(options.nextDue);
  if (!comment || !nextTitle || !nextDue) {
    throw new StateTransitionError(
      "未完成时必须填写 Comment、下一待办和 DDL。",
      "FOLLOWUP_FIELDS_REQUIRED"
    );
  }

  const now = options.now || new Date().toISOString();
  task.comments.unshift({ id: createId("c"), text: comment, at: now, type: "followup" });
  const nextTask = {
    id: createId("t"),
    title: nextTitle,
    due: nextDue,
    status: "todo",
    priority: priority(options.nextPriority),
    notes: "",
    comments: []
  };
  project.tasks.unshift(nextTask);
  project.nextStep = nextTask.title;
  project.updates.unshift({
    id: createId("u"),
    text: `待办未完成：${task.title}\nComment：${comment}\n下一待办：${nextTask.title}（DDL：${nextDue}）`,
    at: now
  });
  project.lastUpdated = now;
  return { project, task, nextTask };
}

export function closeTask(state, projectId, taskId, options = {}) {
  const { project, task } = findOpenTask(state, projectId, taskId);
  const reason = text(options.reason, 10_000).trim();
  if (!reason) {
    throw new StateTransitionError("未完成但结束时必须填写原因。", "CLOSURE_REASON_REQUIRED");
  }

  const now = options.now || new Date().toISOString();
  task.status = "closed";
  task.closedAt = now;
  task.comments.unshift({ id: createId("c"), text: reason, at: now, type: "closure" });
  if (project.nextStep === task.title) {
    project.nextStep = project.tasks.find(isTaskOpen)?.title || "";
  }
  project.updates.unshift({
    id: createId("u"),
    text: `待办未完成但结束：${task.title}\n原因：${reason}`,
    at: now
  });
  project.lastUpdated = now;
  return { project, task };
}

export function reopenTask(state, projectId, taskId, now = new Date().toISOString()) {
  const project = state.projects.find(item => item.id === projectId);
  const task = project?.tasks.find(item => item.id === taskId);
  if (!project || !task) {
    throw new StateTransitionError("找不到指定待办。", "TASK_NOT_FOUND");
  }
  if (isTaskOpen(task)) return { project, task };

  const previousStatus = task.status;
  task.status = "todo";
  delete task.closedAt;
  delete task.completedDate;
  project.lastUpdated = now;
  project.nextStep ||= task.title;
  if (previousStatus === "done") project.progress = Math.max(0, (project.progress || 0) - 5);
  project.updates ||= [];
  project.updates.unshift({ id: createId("u"), text: `重新打开待办：${task.title}`, at: now });
  return { project, task };
}
