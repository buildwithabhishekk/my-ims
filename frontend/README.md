# IMS Operations Console (Frontend)

React 19 + TypeScript + Vite operations console for the Incident Management System (**@buildwithabhishekK**).

## Key capabilities

- **Authentication & RBAC:** In-memory JWT access tokens with single-flight HttpOnly cookie refresh, role-aware navigation, and `404` route masking on Admin system pages for non-Admins.
- **Live Incident Operations:** Cursor-paginated team incident feed, live SLA countdown clocks, lifecycle action modals, immutable activity timelines, alert payload inspector, and automatic polling pause once an incident is `CLOSED`.
- **AI Investigations & Postmortems:** Request idempotent RAG investigation briefs, inspect server-verified evidence provenance across runbooks/SOPs/postmortems/alert history, edit or approve AI postmortem drafts, and trigger manual closure fallback.
- **Admin Consoles (`/system/*`):** Manage teams, users, services, 4-tier escalation policies, and inspect/redrive dead-lettered incident and notification outbox jobs live via `/api/v1/system/dead-letters/*`.
- **Theme System:** Carbon (`#0A0F1A`), Emerald (`#059669` / `#10B981`), and Ops Amber (`#F59E0B`) light/dark/system theme switcher.

## Local development

```powershell
cd frontend
npm ci
npm run dev
```

Vite runs strictly on `http://localhost:5173` (configured in `vite.config.ts`) and connects to the backend API configured via `VITE_BACKEND_URL` (default `http://localhost:3001/api/v1`).

## Scripts

- `npm run dev` — Start Vite development server (`:5173`)
- `npm run build` — Type-check (`tsc -b`) and produce production bundle
- `npm run lint` — Run ESLint across `src/`
- `npm run preview` — Preview the production build locally
