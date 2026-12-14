import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

// Fonts: bundled locally (Fontsource, offline-safe) unless built with
// VITE_FONT_CDN=1, which loads the same families from Google Fonts instead
// (used for the hosted artifact, whose sandbox serves only the page's own files).
if (import.meta.env.VITE_FONT_CDN === "1") {
  const l = document.createElement("link");
  l.rel = "stylesheet";
  l.href = "https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=Instrument+Serif:ital@0;1&family=Space+Grotesk:wght@400;500;600&family=Syne:wght@600;700;800&display=swap";
  document.head.appendChild(l);
} else {
  import("./fonts");
}
import "./design-system/axiom.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
