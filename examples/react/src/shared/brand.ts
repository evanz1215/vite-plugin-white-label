// Every brand ships a brand.json. A brand that overrides it replaces the
// whole file (files are inherited one by one, never merged), so it has to
// carry every field below.
import data from "@brand/brand.json";

export interface Brand {
  /** Shown in the banner and the footer */
  name: string;
  tagline: string;
  supportEmail: string;
  features: {
    /** Adds the /pricing page */
    pricing: boolean;
    /** Shows the debug panel on the dev server */
    debugPanel: boolean;
  };
}

export const brand: Brand = data;
