import type { MetadataRoute } from "next";

// Needed for "Add to Home Screen" (iOS only allows web push for home-screen apps).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "QuickCook", short_name: "QuickCook", description: "Hands-free sous chef for every dish on your stove",
    start_url: "/", display: "standalone", background_color: "#fafaf9", theme_color: "#f97316",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
