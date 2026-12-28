import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: ["src/App.tsx", "src/lib/**", "src/componentes/**"],
      thresholds: {
        lines: 35,
        statements: 35,
        branches: 30,
        functions: 22,
        "src/lib/dinero.ts": { lines: 90, functions: 95 },
        "src/lib/validacion.ts": { lines: 90, functions: 95 },
        "src/lib/ipc.ts": { lines: 90, functions: 95 },
        "src/componentes/PanelVentas.tsx": { lines: 75, functions: 70 },
        "src/componentes/ModalSupervisor.tsx": { lines: 75, functions: 70 },
        "src/componentes/comprobantes/ComprobanteImprimible.tsx": {
          lines: 75,
          functions: 70,
        },
      },
    },
  },
});
