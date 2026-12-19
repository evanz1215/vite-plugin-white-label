import { brand } from "@shared/brand";

const parts = [
  ["Logo", "assets/logo.svg, imported via @brand-assets"],
  ["Colours, fonts, corners", "tailwind.css, Tailwind v4 @theme tokens"],
  ["Page layout and footer", "components/, imported via @brand-components"],
  ["Name, email and feature flags", "brand.json, imported via @brand"],
  ["Extra pages", "extra-router/, imported via @brand-router"],
  ["Tab title", "title in config.jsonc"],
  ["Favicon", "public/, only when the brand has its own"],
];

export default function Home() {
  return (
    <>
      <h2 className="font-display text-3xl font-bold">
        Welcome to {brand.name}
      </h2>
      <p className="mt-2 text-slate-600">
        This page is shared by every brand. Switch brands to see what changes:
      </p>
      <ul className="mt-6 divide-y divide-slate-200 rounded-card border border-slate-200 bg-white">
        {parts.map(([what, where]) => (
          <li key={what} className="flex justify-between gap-4 px-4 py-3">
            <span className="font-medium">{what}</span>
            <code className="rounded bg-brand-soft px-2 text-sm text-brand">
              {where}
            </code>
          </li>
        ))}
      </ul>
    </>
  );
}
