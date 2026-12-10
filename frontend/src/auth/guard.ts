import {
    redirect,
    type LoaderFunctionArgs,
    type ActionFunctionArgs,
} from "react-router";


export type Auth = {
    isAuthenticated: boolean;
    isAdmin: boolean;
};

// Replace with a real session check
export const auth: Auth = {
    isAuthenticated: true,
    isAdmin: false,
};



// Auth Guard: runs BEFORE the dashboard (and any child) renders
export function requireAuth({ request }: LoaderFunctionArgs) {
    if (!auth.isAuthenticated) {
        const url = new URL(request.url);
        const from = encodeURIComponent(url.pathname + url.search);
        throw redirect(`/login?redirectTo=${from}`);
    }
    return null;
}

// Admin check
export function requireAdmin(args: LoaderFunctionArgs) {
    requireAuth(args);
    if (!auth.isAdmin) {
        throw new Response("Not found", { status: 400 }); // 404 hides that /system exists
    }
    return null;
}

// Prevent open redirects: only allow same-site relative paths
export function safeRedirect(to: string | null, fallback = "/users") {
    return to && to.startsWith("/") && !to.startsWith("//") ? to : fallback;
}

// Already loggedIn? Skip the login page
export function redirectIfAuthed() {
    return auth.isAuthenticated ? redirect(`/dashboard`) : null;
}

export async function loginAction({ request }: ActionFunctionArgs) {
    const form = await request.formData();
    try {
        console.log(form);
    } catch {
        return {
            error: "Invalid email or password",
        };
    }

    const to = new URL(request.url).searchParams.get("redirectTo");
    return redirect(safeRedirect(to));
}

export const logoutAction = () => {
    // Always call queryClient.clear() inside your logout handler.
    return redirect("/login");
};