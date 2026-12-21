// Client-side types for vite-plugin-white-label.
// Add "vite-plugin-white-label/client" to compilerOptions.types in tsconfig.

/** `mode === "development"`, injected by the plugin (unless `defineDev: false`). */
declare const DEV: boolean;

declare module "virtual:white-label" {
  /**
   * The brand's config.jsonc merged with the config of the brand it extends
   * (shallow: the brand's own keys win, nested objects are replaced whole).
   * Declare your own keys by augmenting this interface.
   */
  export interface WhiteLabelBrandConfig {
    title?: string;
    [key: string]: unknown;
  }

  export interface WhiteLabelBrand {
    /** The brand the plugin is using, e.g. "client-a". */
    readonly name: string;
    /** The brand this one extends, or null. */
    readonly extends: string | null;
    /** The page title, inherited from the extended brand when unset, or null. */
    readonly title: string | null;
    readonly config: Readonly<WhiteLabelBrandConfig>;
  }

  const brand: WhiteLabelBrand;
  export default brand;
}
