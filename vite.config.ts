import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Tauri expects a fixed port and ignores its own Rust sources when watching.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // The service and the usage counter are projects of their own; their local databases change constantly.
    watch: { ignored: ["**/src-tauri/**", "**/service/**", "**/stats/**", "**/website/**"] },
  },
  test: { environment: "node", include: ["src/**/*.test.{ts,tsx}"] },
});
