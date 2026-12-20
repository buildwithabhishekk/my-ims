import { useEffect } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router";
import { registerLogoutHandler } from "./lib/api";
import { queryClient } from "./lib/queryClient";
import { router } from "./routes/Router";
import { ThemeProvider } from "./theme/ThemeProvider";

function App() {
  useEffect(() => {
    // When Axios refresh fails with 401, wipe all cached user data immediately
    registerLogoutHandler(() => {
      queryClient.clear();
      router.navigate("/login", { replace: true });
    });
  }, []);

  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  );
}

export default App;
