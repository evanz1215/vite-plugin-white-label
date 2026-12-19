// Classic layout: one top bar with the logo and the navigation
import logo from "@brand-assets/logo.svg";
import Footer from "@brand-components/Footer";
import { brand } from "@shared/brand";
import type { NavItem } from "@shared/nav";
import { NavLink, Outlet } from "react-router";

export default function Layout({ links }: { links: NavItem[] }) {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-800">
      <header className="bg-brand text-brand-ink">
        <div className="mx-auto flex max-w-5xl items-center gap-4 px-6 py-4">
          <img src={logo} alt="" className="size-9" />
          <div className="mr-auto">
            <p className="font-display text-lg leading-tight font-bold">
              {brand.name}
            </p>
            <p className="text-xs opacity-80">{brand.tagline}</p>
          </div>
          <nav className="flex gap-1">
            {links.map((link) => (
              <NavLink
                key={link.path}
                to={link.path}
                end
                className={({ isActive }) =>
                  `rounded px-3 py-1.5 text-sm hover:bg-white/15 ${isActive ? "bg-white/25 font-semibold" : ""}`
                }
              >
                {link.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-10">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}
