import type { MetadataRoute } from "next";

// Lets the app be installed; iPhones only allow notifications for installed apps.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Daily Tasks",
    short_name: "Tasks",
    start_url: "/tasks",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#4f46e5",
    icons: [{ src: "/favicon.ico", sizes: "any", type: "image/x-icon" }],
  };
}
