import { Outlet } from "react-router";
import Navbar from "./Navbar";
import Footer from "./Footer";

const PublicLayout = () => {
  return (
    <div className="flex min-h-screen flex-col bg-[#F9FAFB] text-gray-900 dark:bg-[#0A0F1A] dark:text-gray-100">
      <Navbar />
      <main className="flex-1">
        <Outlet />
      </main>
      <Footer/>
    </div>
  );
};

export default PublicLayout;
