# DevTest AI

**Universal Application Testing Studio** — a local dashboard that discovers, tests, monitors, and helps fix web applications using Playwright, Axe, Lighthouse, and Express/SQLite.

## Features

- **Playwright Sense**: Watches approved project directories, auto-discovers apps, queues test runs, and supports re-testing failed suites.
- **Project Manager**: Browse local directories, detect project stacks, and inspect dev server logs.
- **Automated Testing**: Generates and runs Playwright test suites with live streaming output via Socket.IO, automatic `.webm` video recording, and exports videos, screenshots, traces, HTML reports, and `summary.json` into `<your-project>/test-data/<runId>/`.
- **Live Browser**: Manage and inspect interactive Playwright browser sessions.
- **Quality Suites**:
  - API Testing
  - Responsive Testing
  - Performance Testing (Lighthouse)
  - Security Testing
  - Accessibility Testing (`axe-core`)
  - Load Testing
- **Bug Detection & AI Bug Fixer**: Track console, HTTP, and test failures, apply suggested fixes with automatic backups, and roll back when needed.
- **Test History & Reports**: Compare test runs side-by-side and browse saved screenshots, videos, traces, and reports.

## Prerequisites

- **Node.js 22+** (required for built-in `node:sqlite`)
- **npm**

## Installation

```bash
git clone https://github.com/joelnewbegint/devtest-ai.git
cd devtest-ai
npm install
npx playwright install chromium
```

## Running Locally

### Production mode (single server on port `4173`)

```bash
npm run build
npm start
```

Then open: `http://127.0.0.1:4173`

### Development mode (API + Vite UI with hot reload)

```bash
npm run dev
```

- UI: `http://127.0.0.1:5173`
- API: `http://127.0.0.1:4173`

### Optional environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `DEVTEST_PORT` | `4173` | Port for the backend server |
| `DEVTEST_PROJECTS_DIR` | `~/Projects` (if it exists) | Initial approved directory seeded into SQLite on first run |

### Launcher script (Linux)

```bash
./launch-devtest.sh
```

## Security Note

DevTest AI binds to `127.0.0.1` (localhost only) and has no built-in authentication. It can browse your local filesystem and apply code edits to your projects — **do not expose it directly to the public internet**.

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Astryx Design System, Tailwind CSS, Recharts, Lucide Icons
- **Backend**: Express 5, Socket.IO, Node built-in SQLite (`node:sqlite`)
- **Testing & Audits**: Playwright, `@axe-core/playwright`, Lighthouse, Chrome Launcher
