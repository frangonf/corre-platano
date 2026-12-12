import { m } from "@/paraglide/messages.js";
import { getLocale } from "@/paraglide/runtime.js";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import "./styles.css";

document.documentElement.lang = getLocale();
const splash = document.getElementById("splash");
splash?.removeAttribute("aria-labelledby");
splash?.setAttribute("aria-label", m.layout_splash_loading());
const root = document.getElementById("root");

if (!root) {
  throw new Error(m.common_root_missing());
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
