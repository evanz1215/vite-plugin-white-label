// Overrides base's layout: a large hero with a floating pill navigation.
// Footer.tsx is not in client-a, so this imports base's.
import logo from "@brand-assets/logo.svg";
import Footer from "@brand-components/Footer";
import { brand } from "@shared/brand";
import type { NavItem } from "@shared/nav";
import { Link, NavLink, Outlet } from "react-router";

export default function Layout({ links }: { links: NavItem[] }) {
  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-800">
      <header className="bg-linear-to-br from-brand to-rose-900 px-6 pt-14 pb-20 text-center text-brand-ink">
        <img src={logo} alt="" className="mx-auto size-16" />
        <h1 className="mt-4 font-display text-5xl font-bold">{brand.name}</h1>
        <p className="mt-3 text-lg opacity-90">{brand.tagline}</p>
        <Link
          to="/promo"
          className="mt-8 inline-block rounded-full bg-white px-6 py-2.5 font-semibold text-brand shadow-lg"
        >
          Spring sale: 30% off →
        </Link>
      </header>
      <nav className="sticky top-4 z-10 -mt-6 flex justify-center">
        <div className="flex gap-1 rounded-full bg-white p-1.5 shadow-lg ring-1 ring-slate-200">
          {links.map((link) => (
            <NavLink
              key={link.path}
              to={link.path}
              end
              className={({ isActive }) =>
                `rounded-full px-5 py-1.5 text-sm ${isActive ? "bg-brand text-brand-ink" : "text-slate-600 hover:text-brand"}`
              }
            >
              {link.label}
            </NavLink>
          ))}
        </div>
      </nav>
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-14">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}
