import { createApp } from "vue";
import App from "./App.vue";
import { router } from "./router";
// The active brand's design tokens (CSS variables), then the generated utilities
import "@brand/theme.css";
import "virtual:uno.css";

createApp(App).use(router).mount("#app");
