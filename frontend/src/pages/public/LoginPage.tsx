import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useSearchParams } from "react-router";
import { Eye, EyeOff, Lock, Shield } from "lucide-react";
import { useLogin } from "../../auth/auth.api";
import { safeRedirect } from "../../auth/guard";
import { ErrorBanner } from "../../components/ui/Primitives";
import { router } from "../../routes/Router";
import { ThemeToggle } from "../../theme/ThemeProvider";

interface LoginFormValues {
  email: string;
  password: string;
}

const LoginPage = () => {
  const [showPassword, setShowPassword] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormValues>();

  const [searchParams] = useSearchParams();
  const login = useLogin();

  const onSubmit = (data: LoginFormValues) => {
    login.mutate(
      { email: data.email.trim(), password: data.password },
      {
        onSuccess: () => {
          const target = safeRedirect(
            searchParams.get("redirectTo"),
            "/dashboard",
          );
          router.navigate(target, { replace: true });
        },
      },
    );
  };

  return (
    <div className="grid min-h-screen grid-cols-1 bg-[#F9FAFB] text-gray-900 lg:grid-cols-2 dark:bg-[#0A0F1A] dark:text-gray-100">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-[#0A0F1A] p-10 text-white lg:flex">
        <img
          src="/background.png"
          alt=""
          className="absolute inset-0 h-full w-full object-cover opacity-35"
        />
        <div className="absolute inset-0 bg-gradient-to-br from-[#0A0F1A]/90 via-[#0A0F1A]/75 to-emerald-950/60" />

        <Link to="/" className="relative z-10 flex items-center gap-3">
          <img src="/logo.svg" alt="IMS" className="h-10 w-10 rounded-xl" />
          <div>
            <span className="block text-base font-bold tracking-tight">
              IMS
            </span>
            <span className="block text-xs text-emerald-400">
              Incident Management System
            </span>
          </div>
        </Link>

        <div className="relative z-10 max-w-md space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/35 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-300">
            <Shield className="h-3.5 w-3.5" />
            Role-Gated &amp; Team-Isolated Access
          </div>
          <h2 className="text-3xl font-bold leading-tight">
            Zero-noise incident response with verified evidence.
          </h2>
          <p className="text-sm leading-relaxed text-gray-300">
            Authenticate with your IMS responder credentials. Access tokens
            rotate silently via HttpOnly refresh cookies.
          </p>
        </div>

        <p className="relative z-10 text-xs text-gray-400">
          Rate-limited (10 req/min per IP + email) · Fail-closed Redis session
          protection
        </p>
      </div>

      <div className="flex flex-col justify-between p-6 sm:p-10">
        <div className="flex items-center justify-between">
          <Link
            to="/"
            className="text-xs font-medium text-gray-500 hover:text-emerald-600 dark:text-gray-400 dark:hover:text-emerald-400"
          >
            ← Back to Overview
          </Link>
          <ThemeToggle compact />
        </div>

        <div className="mx-auto w-full max-w-sm space-y-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5 lg:hidden">
              <img src="/logo.svg" alt="IMS" className="h-9 w-9 rounded-lg" />
              <span className="text-base font-bold">IMS</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
              Responder Sign In
            </h1>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Enter your organization email and password to access your team
              console.
            </p>
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <label
                htmlFor="login-email"
                className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300"
              >
                Email Address
              </label>
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                placeholder="responder@company.com"
                {...register("email", {
                  required: "Email is required",
                  maxLength: { value: 72, message: "Max 72 characters" },
                  pattern: {
                    value: /^\S+@\S+\.\S+$/,
                    message: "Enter a valid email address",
                  },
                })}
                className="w-full rounded-xl border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-gray-900 transition-colors focus:border-emerald-500 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
              />
              {errors.email && (
                <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                  {errors.email.message}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  {...register("password", {
                    required: "Password is required",
                    minLength: { value: 8, message: "Minimum 8 characters" },
                    maxLength: { value: 24, message: "Maximum 24 characters" },
                  })}
                  className="w-full rounded-xl border border-gray-300 bg-white py-2.5 pl-3.5 pr-10 text-sm text-gray-900 transition-colors focus:border-emerald-500 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
              {errors.password && (
                <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                  {errors.password.message}
                </p>
              )}
            </div>

            {login.isError && (
              <ErrorBanner error={login.error} title="Authentication failed" />
            )}

            <button
              type="submit"
              disabled={login.isPending}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950 dark:hover:bg-emerald-400"
            >
              <Lock className="h-4 w-4" />
              {login.isPending ? "Signing in…" : "Sign In"}
            </button>
          </form>
        </div>

        <p className="text-center text-[11px] text-gray-400">
          Need an account? Contact an IMS Admin to provision your user and team.
        </p>
      </div>
    </div>
  );
};

export default LoginPage;
