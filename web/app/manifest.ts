import type { MetadataRoute } from "next";

// Needed for "Add to Home Screen" (iOS only allows web push for home-screen apps).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Quick Cut", short_name: "Quick Cut", description: "Hands-free sous chef for every dish on your stove",
    start_url: "/", display: "standalone", background_color: "#e6eaeb", theme_color: "#e6eaeb",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
