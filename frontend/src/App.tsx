import { useEffect } from "react";
import "./App.css";
import { registerLogoutHandler } from "./lib/api";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { router } from "./routes/Router";
import { RouterProvider } from "react-router";

function App() {
  useEffect(() => {
    // When Axios refresh fails with 401, wipe all cached user data immediately
    registerLogoutHandler(() => {
      queryClient.clear();
      router.navigate("/login", { replace: true });
    });
  }, []);
  return (
    <>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </>
  );
}

export default App;
