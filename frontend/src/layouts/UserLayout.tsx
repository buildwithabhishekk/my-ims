
import { Outlet } from "react-router";
import Sidebar from "../components/dashboard/Sidebar";

const UserLayout = () => {
  return (
    <>
      <div className={`flex min-h-screen w-full`}>
        <div className={`flex w-full bg-gray-50 text-gray-900`}>
          <Sidebar isAdmin={true} />
          <Outlet />
        </div>
      </div>
    </>
  );
};

export default UserLayout;
