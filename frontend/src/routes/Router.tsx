import { createBrowserRouter, redirect } from "react-router";
import Chat from "../pages/dashboard/ChatPage";
import RootError from "../pages/public/RootErrorPage";
import NotFound from "../pages/public/NotFoundPage";
import { redirectIfAuthed, requireAdmin, requireAuth } from "../auth/guard";
import type { ComponentType } from "react";
import HomePage from "../pages/public/HomePage";
import SupportPage from "../pages/public/SupportPage";
import LoginPage from "../pages/public/LoginPage";
import UserLayout from "../layouts/UserLayout";

// Map a default-exported page to lazy()
export const lazyPage = (load: () => Promise<{ default: ComponentType }>) => ({
  lazy: () =>
    load().then((m) => ({
      Component: m.default,
    })),
});

export const router = createBrowserRouter([
  {
    ErrorBoundary: RootError,
    children: [
      {
        path: "/",
        Component: HomePage,
      },
      {
        path: "/support",
        Component: SupportPage,
      },
      {
        path: "/chat",
        Component: Chat,
        loader: requireAuth,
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
            path: "incidents",
            ...lazyPage(() => import("../pages/dashboard/incidents/IncidentsPage")),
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
                ...lazyPage(() => import("../pages/dashboard/incidents/PostmortemPage")),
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
                  () => import("../pages/dashboard/investigations/InvestigationPage"),
                ),
              },
              {
                path: ":id/evidences",
                ...lazyPage(() => import("../pages/dashboard/investigations/EvidencePage")),
              },
            ],
          },
        ],
      },
      {
        path: "/system",
        loader: requireAdmin, // guards every child
        children: [
          { index: true, loader: () => redirect("/system/users") },
          {
            path: "users",
            ...lazyPage(() => import("../pages/system/UsersPage")),
          },
          {
            path: "teams",
            ...lazyPage(() => import("../pages/system/TeamsPage")),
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
        ],
      },

      { path: "*", Component: NotFound },
    ],
  },
]);
