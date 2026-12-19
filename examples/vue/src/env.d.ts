/// <reference types="vite/client" />

/** Injected by vite-plugin-white-label: true on the dev server */
declare const DEV: boolean;

interface ImportMetaEnv {
  /** The active brand, from .env.development or `vite-brand build` */
  readonly VITE_BRAND: string;
}
