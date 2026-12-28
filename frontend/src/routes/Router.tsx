import type { ComponentType } from "react";
import { createBrowserRouter, redirect } from "react-router";
import { redirectIfAuthed, requireAdmin, requireAuth } from "../auth/guard";
import PublicLayout from "../layouts/PublicLayout";
import UserLayout from "../layouts/UserLayout";
import HomePage from "../pages/public/HomePage";
import LoginPage from "../pages/public/LoginPage";
import NotFoundPage from "../pages/public/NotFoundPage";
import RootErrorPage from "../pages/public/RootErrorPage";
import SupportPage from "../pages/public/SupportPage";

// Map a default-exported page to React Router's lazy()
export const lazyPage = (load: () => Promise<{ default: ComponentType }>) => ({
  lazy: () =>
    load().then((m) => ({
      Component: m.default,
    })),
});

export const router = createBrowserRouter([
  {
    ErrorBoundary: RootErrorPage,
    children: [
      {
        Component: PublicLayout,
        children: [
          {
            path: "/",
            Component: HomePage,
          },
          {
            path: "/support",
            Component: SupportPage,
          },
        ],
      },
      {
        path: "/login",
        Component: LoginPage,
        loader: redirectIfAuthed,
      },
      {
        path: "/dashboard",
        Component: UserLayout,
        loader: requireAuth,
        children: [
          {
            index: true,
            ...lazyPage(
              () => import("../pages/dashboard/DashboardOverviewPage"),
            ),
          },
          {
            path: "team",
            ...lazyPage(() => import("../pages/dashboard/TeamWorkspacePage")),
          },
          {
            path: "incidents",
            ...lazyPage(
              () => import("../pages/dashboard/incidents/IncidentsPage"),
            ),
          },
          {
            path: "incidents/:incidentId",
            children: [
              {
                index: true,
                ...lazyPage(
                  () =>
                    import("../pages/dashboard/incidents/IncidentDetailsPage"),
                ),
              },
              {
                path: "postmortem",
                ...lazyPage(
                  () => import("../pages/dashboard/incidents/PostmortemPage"),
                ),
              },
              {
                path: "investigations",
                ...lazyPage(
                  () =>
                    import(
                      "../pages/dashboard/investigations/InvestigationPage"
                    ),
                ),
              },
              {
                path: "investigations/:investigationId/evidences",
                ...lazyPage(
                  () =>
                    import("../pages/dashboard/investigations/EvidencePage"),
                ),
              },
            ],
          },
          {
            path: "account",
            ...lazyPage(() => import("../pages/dashboard/SettingsPage")),
          },
          {
            path: "investigations",
            children: [
              {
                index: true,
                ...lazyPage(
                  () =>
                    import(
                      "../pages/dashboard/investigations/InvestigationPage"
                    ),
                ),
              },
              {
                path: ":id/evidences",
                ...lazyPage(
                  () =>
                    import("../pages/dashboard/investigations/EvidencePage"),
                ),
              },
            ],
          },
        ],
      },
      {
        path: "/system",
        Component: UserLayout,
        loader: requireAdmin,
        children: [
          { index: true, loader: () => redirect("/system/teams") },
          {
            path: "teams",
            ...lazyPage(() => import("../pages/system/TeamsPage")),
          },
          {
            path: "users",
            ...lazyPage(() => import("../pages/system/UsersPage")),
          },
          {
            path: "services",
            ...lazyPage(() => import("../pages/system/ServicesPage")),
          },
          {
            path: "policies",
            ...lazyPage(() => import("../pages/system/PoliciesPage")),
          },
          {
            path: "notifications",
            ...lazyPage(() => import("../pages/system/DeadNotificationsPage")),
          },
          {
            path: "incidents",
            ...lazyPage(() => import("../pages/system/DeadIncidentsPage")),
          },
          {
            path: "knowledge",
            ...lazyPage(() => import("../pages/system/KnowledgeBasePage")),
          },
        ],
      },
      { path: "*", Component: NotFoundPage },
    ],
  },
]);
