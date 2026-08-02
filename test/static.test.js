import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";

const root = new URL("../", import.meta.url);

test("public page is empty-by-default, local-only, and AI opt-in", async () => {
  const html = await readFile(new URL("public/index.html", root), "utf8");
  assert.doesNotMatch(html, /\/api\/state|loadServerState|serverStorageReady/);
  assert.doesNotMatch(html, /ICML diffusion|AI information paradox|Equilibrium Simulation|Research Hub/);
  assert.match(html, /id="enableAiButton"/);
  assert.match(html, /aiEnabled = false/);
  assert.match(html, /localHosts\.has\(window\.location\.hostname\)/);
  assert.doesNotMatch(html, /handleAssistantInputLocal\(text\);/);
  assert.doesNotMatch(html, /OPENROUTER_API_KEY|Bearer test-|application_default_credentials/);
  assert.match(html, /health\.provider \|\| "AI provider"/);
  assert.match(html, /serializeBackup\(state,/);
  assert.match(html, /id="exportBackupButton"/);
  assert.match(html, /id="restoreBackupButton"/);
  assert.match(html, /id="quickBackupButton"/);
  assert.match(html, /id="backupBindingStatus"/);
  assert.match(html, /id="changeDirectoryButton"/);
  assert.match(html, /id="forgetDirectoryButton"/);
  assert.match(html, /chooseBackupDirectory\(\)/);
  assert.match(html, /resolveBackupDirectoryHandle/);
  assert.match(html, /未绑定 · 此网址需单独设置/);
  assert.match(html, /备份失败 · 打开设置查看/);
  assert.match(html, /clearBackupDirectoryHandle\(\)/);
  assert.match(html, /writeBackupToDirectory/);
  assert.match(html, /readBackupFromDirectory/);
  assert.match(html, /file\.size > MAX_BACKUP_BYTES/);
  assert.match(html, /restoreSerializedBackup\(await file\.text\(\), file\.name\)/);
  assert.match(html, /if \(!saveState\(\)\)/);
  assert.match(html, /window\.confirm/);
  assert.match(html, /project-pilot-backup-\$\{isoDate\(now\)\}-\$\{time\}\.json/);
  assert.match(html, /name: "completedDate"/);
  assert.match(html, /data-edit-task-dates/);
  assert.match(html, /updateTaskDates/);
  assert.match(html, /name: "due"/);
  assert.match(html, /项目 DDL 不会改变/);
  assert.match(html, /完成日期未记录/);
});

test("browser module embedded in index.html is syntactically valid", async () => {
  const html = await readFile(new URL("public/index.html", root), "utf8");
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, "module script should exist");
  const checked = spawnSync(process.execPath, ["--input-type=module", "--check"], {
    input: script,
    encoding: "utf8"
  });
  assert.equal(checked.status, 0, checked.stderr);
});

test("Pages workflow tests before deploying only the public directory", async () => {
  const workflow = await readFile(new URL(".github/workflows/pages.yml", root), "utf8");
  assert.match(workflow, /needs: test/);
  assert.match(workflow, /run: npm test/);
  assert.match(workflow, /path: public/);
  assert.match(workflow, /actions\/deploy-pages@v4/);
});

test("tracked configuration contains no hard-coded credential or user project fixture", async () => {
  const startScript = await readFile(new URL("start-pilot.sh", root), "utf8");
  const envExample = await readFile(new URL(".env.example", root), "utf8");
  const gitignore = await readFile(new URL(".gitignore", root), "utf8");
  const readme = await readFile(new URL("README.md", root), "utf8");
  assert.doesNotMatch(startScript, /soe-mathoragent|AIza|BEGIN .*PRIVATE KEY/);
  assert.doesNotMatch(envExample, /AIza|BEGIN .*PRIVATE KEY|private_key|client_secret/);
  assert.match(envExample, /OPENROUTER_API_KEY=\n/);
  assert.match(startScript, /--env-file=\.env\.local/);
  assert.match(gitignore, /project-pilot-backup\*\.json/);
  assert.match(gitignore, /^\.env\*/m);
  assert.match(readme, /Two modes, one codebase/);
  assert.match(readme, /Updating code without losing local memory/);
});
