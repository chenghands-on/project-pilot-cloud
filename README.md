# Project Pilot Cloud

Project Pilot 是一个“对话 + 仪表盘”的研究项目助手。页面更新会自动保存到
浏览器 `localStorage`，同时写入 Cloud Shell 持久化目录中的
`~/.project-pilot/state.json`。对话时，当前项目摘要会通过服务端发送到
Google Cloud Vertex AI；认证只使用 ADC。

## 待办交互

- 勾选完成：打开确认窗口；Comment 和下一待办均可选。
- 未完成/需要跟进：原待办保持未完成；Comment、下一待办及其 DDL 必填。
- 未完成但结束：必须填写结束原因；任务不再计入未完成、逾期或 Next Step，
  但原因会保留在 Comment 和项目时间线中。
- 直接添加待办：创建并行的未完成待办，不关闭已有待办。
- AI 识别“完成”“未完成跟进”或“未完成但结束”时只打开对应窗口，不会绕过
  确认规则。

## 本地运行

要求 Node.js 20 或更高版本。

```bash
npm install
npm start
```

打开 `http://localhost:8080`。未配置 GCP 时，页面自动使用内置本地规则作为
对话回退；仪表盘和所有待办交互仍可用。

## Cloud Shell 日常启动

第一次下载代码后运行：

```bash
cd ~/project-pilot-cloud
bash start-pilot.sh
```

看到 `Project Pilot listening on port 8080` 后，点击 Cloud Shell 工具栏中的
**Web preview → Preview on port 8080**。以后每次启动仍然只需要执行同一条
`bash start-pilot.sh` 命令。

脚本会固定使用项目 `soe-mathoragent`、区域 `global` 和模型
`gemini-2.5-flash`，并且只在缺少依赖时运行 `npm ci`。Cloud Shell 重启后，
页面会从 `~/.project-pilot/state.json` 自动恢复数据。

若要在本机测试 Vertex AI，请先使用 Google Cloud CLI 建立 ADC：

```bash
gcloud auth application-default login
gcloud config set project YOUR_PROJECT_ID
export GOOGLE_CLOUD_PROJECT=YOUR_PROJECT_ID
export GOOGLE_CLOUD_LOCATION=global
export GOOGLE_GENAI_MODEL=gemini-2.5-flash
npm start
```

## 部署到 Cloud Run（推荐：IAP 登录保护）

以下命令需要拥有相应权限的 GCP 账号。请替换大写占位符。

```bash
gcloud config set project YOUR_PROJECT_ID
gcloud services enable run.googleapis.com aiplatform.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com iap.googleapis.com

gcloud iam service-accounts create project-pilot-ai \
  --display-name="Project Pilot Vertex AI"

gcloud projects add-iam-policy-binding YOUR_PROJECT_ID \
  --member="serviceAccount:project-pilot-ai@YOUR_PROJECT_ID.iam.gserviceaccount.com" \
  --role="roles/aiplatform.user"

gcloud run deploy project-pilot \
  --source . \
  --region=us-central1 \
  --service-account="project-pilot-ai@YOUR_PROJECT_ID.iam.gserviceaccount.com" \
  --set-env-vars="GOOGLE_CLOUD_PROJECT=YOUR_PROJECT_ID,GOOGLE_CLOUD_LOCATION=global,GOOGLE_GENAI_MODEL=gemini-2.5-flash" \
  --no-allow-unauthenticated \
  --iap

PROJECT_NUMBER="$(gcloud projects describe YOUR_PROJECT_ID --format='value(projectNumber)')"
gcloud run services add-iam-policy-binding project-pilot \
  --region=us-central1 \
  --member="serviceAccount:service-${PROJECT_NUMBER}@gcp-sa-iap.iam.gserviceaccount.com" \
  --role="roles/run.invoker"

gcloud iap web add-iam-policy-binding \
  --member="user:YOUR_GOOGLE_EMAIL" \
  --role="roles/iap.httpsResourceAccessor" \
  --region=us-central1 \
  --resource-type=cloud-run \
  --service=project-pilot
```

部署命令不设置 `GOOGLE_APPLICATION_CREDENTIALS`。Cloud Run 会使用分配给
服务的用户管理服务账号，通过 Application Default Credentials 调用
Vertex AI。IAP 会在浏览器访问应用时显示 Google 登录，并只允许已授权账号。
如果 GCP 项目不属于 Google Cloud Organization，第一次启用 IAP 可能需要在
Cloud Run 控制台完成一次 OAuth 配置。

## 隐私边界

当前版本会把示例 Research Hub 项目编译进前端，并把浏览器中的当前项目
摘要发送给 Vertex AI 来理解对话。因此建议：

1. GitHub 仓库使用 **Private**；
2. Cloud Run 使用 **Require authentication**；
3. 不要在前端或 GitHub 中提交 API key、服务账号 JSON 或 `.env`；
4. 若要让多人或多设备共享数据，再增加登录与 Firestore，而不是公开
   `localStorage` 版本。

## 配置

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `GOOGLE_CLOUD_PROJECT` | 无 | 使用 ADC 时的 GCP 项目 ID |
| `GOOGLE_CLOUD_LOCATION` | `global` | Vertex AI 区域 |
| `GOOGLE_GENAI_MODEL` | `gemini-2.5-flash` | Gemini 模型 |
| `PROJECT_PILOT_DATA_FILE` | `~/.project-pilot/state.json` | 持久化数据文件，可选 |
| `PORT` | `8080` | HTTP 端口 |

健康检查：`GET /api/health`
