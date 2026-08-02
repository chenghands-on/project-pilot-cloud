# Project Pilot

Project Pilot is a public, local-first project dashboard with optional AI. It manages projects, next steps, deadlines, progress notes, an inbox, and explicit task-closing workflows without requiring an account.

## Two modes, one codebase

| Mode | How to run | AI | Where project data lives |
| --- | --- | --- | --- |
| Public | [GitHub Pages](https://chenghands-on.github.io/project-pilot-cloud/) | None | The visitor's browser only |
| Local | `./start-pilot.sh` | Optional Google Vertex AI or OpenRouter | The user's browser only |

Both modes serve the same files from [`public/`](public/). The local Node server only adds loopback-only AI endpoints; it has no project-state persistence API. This prevents the public and private interfaces from drifting apart.

## Privacy model

- Projects, tasks, comments, timeline entries, inbox items, and chat history are saved to `localStorage` under the stable key `project-pilot-research-v2`.
- Project data is not written to this Git repository, GitHub, or the local Node server.
- The GitHub Pages build has no AI backend and sends no project data anywhere.
- AI is off after every page load. It appears only when the loopback Node server detects a supported local provider configuration, and the user must explicitly enable it.
- Only an AI message sends the current project summary and that message through the local server to the selected provider.
- Google ADC, OpenRouter keys, service-account files, and other credentials must never be copied into `public/` or committed.

`localStorage` is scoped to a browser profile and origin. For example, Chrome at `http://127.0.0.1:8080` and GitHub Pages have separate workspaces. Use JSON backup and restore to move data between them.

## Public version (no AI)

Use the hosted app without installing anything:

<https://chenghands-on.github.io/project-pilot-cloud/>

To run the same static build locally:

```bash
npx serve public
```

Do not open `public/index.html` directly with `file://`; browsers may block its ES modules.

## Local JSON backup and restore

All edits are automatically saved in the current browser. For a durable copy outside browser storage:

1. On first launch, choose a private backup directory outside the Git repository.
2. In desktop Chrome or Edge, **One-click backup** updates `project-pilot-backup.json` in that directory.
3. If the selected directory already contains a backup, Project Pilot offers to restore it before writing anything. An empty browser can never silently overwrite an existing backup.
4. **Backup settings and restore** can change or forget the directory, restore from the bound directory, download a timestamped JSON file, or import a JSON file.

Directory handles are remembered in IndexedDB. If all browser site data is cleared, the external JSON file remains on disk: reopen Project Pilot, select the same directory, and confirm restore. Safari and Firefox retain the portable download/upload flow because persistent directory selection is not consistently available there.

The one-click button shows whether the current site is bound to a directory and reloads the saved handle before every write. Directory authorization is scoped to the exact browser profile and origin, so the local URL and GitHub Pages must each be bound once. A successful one-click backup updates the fixed file without opening settings; permission and write failures remain visible in backup settings.

Backups are versioned, validated, limited to 10 MB, and include projects, tasks, comments, timeline entries, inbox items, and chat history. Legacy raw-state JSON exports remain importable.

## Local AI version

Requirements:

- Node.js 20.6 or newer
- `npm ci`
- either Google Application Default Credentials (ADC) or a local OpenRouter API key

Install dependencies once:

```bash
npm ci
cp .env.example .env.local
```

`.env.local` is ignored by Git. Start the app with:

```bash
./start-pilot.sh
```

Then open <http://127.0.0.1:8080>. The server listens only on the loopback interface.

### Option A: Google Cloud Vertex AI with ADC

Install the Google Cloud CLI, then run:

```bash
gcloud init
gcloud auth application-default login
```

Configure `.env.local`:

```dotenv
PROJECT_PILOT_AI_PROVIDER=google
GOOGLE_CLOUD_PROJECT=your-project-id
GOOGLE_CLOUD_LOCATION=global
GOOGLE_GENAI_MODEL=gemini-2.5-flash
```

No Google API key is used. ADC remains in the Google Cloud CLI's local configuration directory, outside this repository.

### Option B: OpenRouter

Create an OpenRouter key and keep it only in `.env.local`:

```dotenv
PROJECT_PILOT_AI_PROVIDER=openrouter
OPENROUTER_API_KEY=your-local-key
OPENROUTER_MODEL=openai/gpt-oss-20b
OPENROUTER_SITE_URL=
OPENROUTER_APP_NAME=Project Pilot
```

OpenRouter requests use the server-side Chat Completions endpoint with structured JSON output. The key is never returned by `/api/health`, sent to the browser, or included in a backup. See the official [OpenRouter quickstart](https://openrouter.ai/docs/quickstart) and [structured outputs guide](https://openrouter.ai/docs/guides/features/structured-outputs).

### Provider selection

`PROJECT_PILOT_AI_PROVIDER` accepts:

| Value | Behavior |
| --- | --- |
| `auto` | Prefer valid Google ADC; otherwise use OpenRouter when a key exists |
| `google` | Require Google ADC and a Cloud project ID |
| `openrouter` | Require `OPENROUTER_API_KEY` |
| `off` | Disable AI even when credentials exist |

AI remains opt-in in the browser regardless of this server setting.

## Updating code without losing local memory

The code and user data have separate lifecycles. Pulling a code update does not change browser `localStorage`, the external JSON backup, or the stable storage key.

Recommended update flow:

```bash
# 1. Click One-click backup in the existing app.
# 2. Stop the local server, then update code.
git pull
npm ci
./start-pilot.sh
```

Continue using the same browser profile and `http://127.0.0.1:8080`. If the browser workspace is unavailable, restore `project-pilot-backup.json`. When changing between local mode and GitHub Pages, export/import JSON because the origins intentionally have separate browser storage.

Contributors should preserve [`public/state.js`](public/state.js) migration compatibility and the `project-pilot-research-v2` storage key. A future schema change should add an explicit migration instead of silently resetting data.

## Task workflow

- **Edit dates:** every task—open, completed, or ended—has a **Date** action for changing its task DDL. Completed tasks can edit their separate actual-completion date in the same dialog. Neither action changes the project DDL.
- **Complete:** opens a confirmation dialog with an editable actual-completion date; a comment and next task are optional.
- **Follow up without completing:** keeps the original task open and requires a comment, next task, and deadline.
- **End without completing:** requires a reason, marks the task `closed`, removes it from open/overdue/next-step calculations, and preserves the reason in comments and the timeline.
- Completed and closed tasks can be reopened.
- Adding a task directly creates a parallel open task without closing another one.

## Configuration

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `PROJECT_PILOT_AI_PROVIDER` | `auto` | `auto`, `google`, `openrouter`, or `off` |
| `GOOGLE_CLOUD_PROJECT` | ADC discovery | Vertex AI project ID |
| `GOOGLE_CLOUD_LOCATION` | `global` | Vertex AI location |
| `GOOGLE_GENAI_MODEL` | `gemini-2.5-flash` | Vertex AI model |
| `OPENROUTER_API_KEY` | none | Local server-side OpenRouter credential |
| `OPENROUTER_MODEL` | `openai/gpt-oss-20b` | OpenRouter model slug |
| `OPENROUTER_SITE_URL` | none | Optional app-attribution URL |
| `OPENROUTER_APP_NAME` | `Project Pilot` | Optional app-attribution title |
| `PORT` | `8080` | Local HTTP port |

`GET /api/health` exposes only provider availability and non-secret metadata. `POST /api/assistant` accepts project context only when a local provider is available. There is intentionally no `/api/state` endpoint.

## GitHub Pages deployment

The workflow in [`.github/workflows/pages.yml`](.github/workflows/pages.yml) runs syntax checks and tests, then deploys only `public/`. Fork owners should select **Settings → Pages → Build and deployment → Source → GitHub Actions**.

Because only `public/` is deployed, Node code, `.env.local`, ADC, and OpenRouter configuration are not part of the hosted site.

## Development and tests

```bash
npm ci
npm run check
npm test
npm run test:coverage
```

The suite covers state normalization, versioned backup round trips, directory-handle persistence, task transitions, provider detection, AI gating, OpenRouter request shaping, static deployment, and the absence of server-side project persistence.

## Credential and personal-data safety

`.gitignore` covers `.env*` (except `.env.example`), `.npmrc`, Google ADC filenames, service-account files, private keys, certificates, and Project Pilot backup JSON files. Before publishing, inspect staged content and run a credential scan:

```bash
git diff --cached
git grep -nE 'GOOGLE_API_KEY|GEMINI_API_KEY|OPENROUTER_API_KEY|BEGIN .*PRIVATE KEY|private_key|client_secret'
```

If a real credential ever enters Git history, deleting the file is insufficient: revoke or rotate the credential and remove it from history.

## License

[MIT](LICENSE)
