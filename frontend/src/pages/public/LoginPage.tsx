import { useForm } from "react-hook-form";
import "./LoginPage.css";
import { useSearchParams } from "react-router";
import { useLogin } from "../../auth/auth.api";
import { safeRedirect } from "../../auth/guard";
import { router } from "../../routes/Router";

interface LoginFormValues {
  email: string;
  password: string;
}

const LoginPage = () => {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormValues>();

  const [searchParams] = useSearchParams();
  const login = useLogin();

  const onSubmit = (data: LoginFormValues) => {
    login.mutate(data, {
      onSuccess: () => {
        const target = safeRedirect(
          searchParams.get("redirectTo"),
          "/dashboard",
        );
        router.navigate(target, { replace: true });
      },
    });
  };

  return (
    <div className="container">
      <div className="left">
        <img src="background.png" width="100%" />
      </div>
      <div className="right">
        <form className="form" onSubmit={handleSubmit(onSubmit)}>
          <label>Email Id</label>
          <input
            {...register("email", {
              required: "Email is required",
              pattern: { value: /^\S+@\S+\.\S+$/, message: "Invalid email" },
            })}
          />
          {errors.email && <p>{errors.email.message}</p>}

          <label>Password</label>
          <input
            {...register("password", {
              required: "password is required",
            })}
            type="password"
          />
          {errors.password && <p>{errors.password.message}</p>}

          {login.isError && <p className="error">{login.error.message}</p>}

          <button type="submit" disabled={login.isPending}>
            {login.isPending ? "Signing in..." : "Submit"}
          </button>
        </form>
      </div>
    </div>
  );
};

export default LoginPage;
