import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { applyScheme, readScheme, watchSystemScheme } from "./lib/theme";
import "./fonts";
import "./styles.css";

applyScheme(readScheme());
watchSystemScheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
