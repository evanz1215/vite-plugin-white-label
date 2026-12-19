import { brand } from "@shared/brand";

const plans = [
  { name: "Starter", price: "$0" },
  { name: "Team", price: "$12" },
  { name: "Business", price: "$40" },
];

export default function Pricing() {
  return (
    <>
      <h2 className="font-display text-3xl font-bold">{brand.name} pricing</h2>
      <p className="mt-2 text-slate-600">
        Only brands with <code>features.pricing</code> set in brand.json have
        this page.
      </p>
      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        {plans.map((plan) => (
          <div
            key={plan.name}
            className="rounded-card border border-slate-200 bg-white p-6"
          >
            <h3 className="font-display font-semibold">{plan.name}</h3>
            <p className="my-4 text-3xl font-bold">
              {plan.price}
              <span className="text-sm font-normal text-slate-500">/month</span>
            </p>
            <button className="w-full rounded-card bg-brand py-2 text-brand-ink">
              Choose
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
