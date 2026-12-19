import "vue-router";

declare module "vue-router" {
  interface RouteMeta {
    /** Text of the link in the navigation bar */
    label?: string;
  }
}
