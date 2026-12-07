import { useForm } from "react-hook-form";
import "./Login.css";
import { backendUrl } from "../../config/config";

const Login = () => {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm();

  const onSubmit = async (data: { email: string; password: string }) => {
    console.log(data);
    const r = await fetch(`${backendUrl}/auth/login`, {
      method: "POST",
      body: JSON.stringify(data),
      headers: {
        "Content-Type": "application/json",
      },
    });
    const res = await r.json();
    console.log("Data Received: ", res);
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
          <p>{errors.email?.message}</p>

          <label>Password</label>
          <input
            {...register("password", {
              required: "password is required",
            })}
            type="password"
          />
          <p>{errors.password?.message}</p>

          <button type="submit">Submit</button>
        </form>
      </div>
    </div>
  );
};

export default Login;
