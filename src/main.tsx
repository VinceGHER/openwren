import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./app/App";
import { isAndroid } from "./lib/device";

// The stylesheet's `touch:` and `phone:` look for this.
document.documentElement.toggleAttribute("data-touch", isAndroid);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
