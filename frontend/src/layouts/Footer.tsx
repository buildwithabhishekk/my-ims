import { Link } from "react-router";
import { Globe, Mail } from "lucide-react";

function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
    </svg>
  );
}

function LinkedInIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77Z" />
    </svg>
  );
}

const SOCIAL_LINKS = [
  {
    label: "GitHub",
    href: "https://github.com/buildwithabhishekk",
    external: true,
    icon: <GitHubIcon className="h-4 w-4" />,
  },
  {
    label: "Portfolio",
    href: "https://buildwithabhishekk.vercel.app/",
    external: true,
    icon: <Globe className="h-4 w-4" />,
  },
  {
    label: "LinkedIn",
    href: "https://www.linkedin.com/in/abhishekkumar878/",
    external: true,
    icon: <LinkedInIcon className="h-4 w-4" />,
  },
  {
    label: "Email buildwithabhishek.k@gmail.com",
    href: "mailto:buildwithabhishek.k@gmail.com",
    external: false,
    icon: <Mail className="h-4 w-4" />,
  },
] as const;

const Footer = ({ compact = false }: { compact?: boolean }) => {
  const year = new Date().getFullYear();

  return (
    <footer className="w-full border-t border-gray-200 bg-white text-gray-500 dark:border-gray-800 dark:bg-[#0A0F1A] dark:text-gray-400">
      <div
        className={`mx-auto flex max-w-5xl flex-col items-center justify-center px-4 text-center sm:px-6 ${
          compact ? "gap-3 py-4" : "gap-3.5 py-6"
        }`}
      >
        {/* Mobile: 2 separate rows (Branding, then Copyright) | Tablet+ (md:): 1st row */}
        <div className="flex flex-col items-center justify-center gap-2 md:flex-row md:gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-sm font-semibold text-gray-900 transition-opacity hover:opacity-85 dark:text-gray-100"
          >
            <img
              src="/logo.svg"
              alt="IMS Logo"
              className="h-5 w-5 rounded-md"
            />
            <span>IMS</span>
            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
              · buildwithabhishekK
            </span>
          </Link>

          <span
            aria-hidden="true"
            className="hidden text-gray-300 md:inline dark:text-gray-700"
          >
            |
          </span>

          <p className="text-xs text-gray-500 dark:text-gray-400">
            © {year}{" "}
            <a
              href="https://buildwithabhishekk.vercel.app/"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-emerald-700 transition-colors hover:underline dark:text-emerald-400"
            >
              @buildwithabhishekK
            </a>
            . All rights reserved.
          </p>
        </div>

        {/* Mobile: 3rd row | Tablet+ (md:): 2nd row */}
        <div
          className="flex items-center justify-center gap-3"
          aria-label="Social and contact links"
        >
          {SOCIAL_LINKS.map((item) => (
            <a
              key={item.label}
              href={item.href}
              target={item.external ? "_blank" : undefined}
              rel={item.external ? "noopener noreferrer" : undefined}
              title={item.label}
              aria-label={item.label}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 bg-gray-50 text-gray-600 transition-colors hover:border-emerald-500/50 hover:bg-emerald-50 hover:text-emerald-700 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-400 dark:hover:border-emerald-500/40 dark:hover:bg-emerald-500/15 dark:hover:text-emerald-300"
            >
              {item.icon}
            </a>
          ))}
        </div>
      </div>
    </footer>
  );
};

export default Footer;
