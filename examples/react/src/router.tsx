import { createBrowserRouter, Navigate } from "react-router";
import App from "./App";
import { routes } from "./routes";

export const router = createBrowserRouter(
  [
    {
      Component: App,
      children: [
        ...routes,
        { path: "*", element: <Navigate to="/" replace /> },
      ],
    },
  ],
  { basename: import.meta.env.BASE_URL },
);
