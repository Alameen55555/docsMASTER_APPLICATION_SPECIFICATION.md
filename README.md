# LIPMP – Lumen Integrated Project Management Platform

Phase 1 scaffold (framework and navigation). Full specification: `docs/MASTER_APPLICATION_SPECIFICATION.md`.

## Structure
- `frontend/` – React + TypeScript (Vite), React Router, DOMPurify
- `backend/` – Node.js/TypeScript (Express) API with synthetic in-memory data
- `docs/` – specification

## Setup
```
npm install
npm run dev:backend    # http://localhost:4000
npm run dev:frontend   # http://localhost:5173 (proxies /api)
npm test
npm run build
```
On Windows PowerShell with script execution disabled, use `npm.cmd`.

## Phase 1 limitations
- No database, authentication or authorization (Phase 2); project data is synthetic and in memory.
- Only About, Project Home, project selector and the rich-text editor are functional; other modules are labeled page shells.
- About image upload/restore/remove is a local preview only; no server persistence or admin role check yet.
- Rich-text editor uses `contentEditable`/`execCommand` (deprecated) plus DOMPurify; evaluate a maintained editor library (e.g., Tiptap/Lexical) before Phase 3. No autosave yet.
- The default About image is a labeled placeholder, not a generated photograph.
