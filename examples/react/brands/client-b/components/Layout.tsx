// client-b is a full copy of base (no "extends"), so it can drop files too:
// this sidebar layout has no Footer, and client-b ships none.
import logo from "@brand-assets/logo.svg";
import { brand } from "@shared/brand";
import type { NavItem } from "@shared/nav";
import { NavLink, Outlet } from "react-router";

export default function Layout({ links }: { links: NavItem[] }) {
  return (
    <div className="flex min-h-screen bg-stone-100 text-stone-800">
      <aside className="sticky top-0 flex h-screen w-60 shrink-0 flex-col bg-stone-900 px-4 py-6 text-stone-300">
        <div className="flex items-center gap-3 px-2">
          <img src={logo} alt="" className="size-9" />
          <span className="font-display text-lg font-bold text-white">
            {brand.name}
          </span>
        </div>
        <nav className="mt-10 flex flex-col gap-1">
          {links.map((link) => (
            <NavLink
              key={link.path}
              to={link.path}
              end
              className={({ isActive }) =>
                `border-l-4 px-3 py-2 text-sm hover:bg-stone-800 hover:text-white ${isActive ? "border-brand bg-stone-800 text-white" : "border-transparent"}`
              }
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto px-2 text-xs text-stone-500">
          <p>{brand.tagline}</p>
          <a
            href={`mailto:${brand.supportEmail}`}
            className="mt-2 block text-brand"
          >
            {brand.supportEmail}
          </a>
        </div>
      </aside>
      <main className="flex-1 px-10 py-10">
        <div className="max-w-3xl">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
