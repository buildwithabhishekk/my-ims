import { NavLink } from "react-router";
import "./Navbar.css"

const Navbar = () => {

  return (
      <nav className="navbar">
        <div className="first">
          <img height={36} className="logo" src="logo.png" />
          <ul className="items">
            <li>Home</li>
            <li>About</li>
            <li>Contact</li>
          </ul>
        </div>
        <div className="second">
          <NavLink to="/login"><li>Login</li></NavLink>
        </div>
      </nav>
  );
}

export default Navbar
