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
        lines: 74,
        statements: 71,
        branches: 67,
        functions: 66,
        "src/lib/dinero.ts": { lines: 90, functions: 95 },
        "src/lib/validacion.ts": { lines: 90, functions: 95 },
        "src/lib/ipc.ts": { lines: 90, functions: 95 },
        "src/componentes/PanelPos.tsx": { lines: 60, functions: 60, branches: 50 },
        "src/componentes/catalogo/DrawerProducto.tsx": { lines: 58, functions: 44, branches: 52 },
        "src/lib/ContextoPerfil.tsx": { lines: 80, functions: 80 },
        "src/componentes/ui/useModalAccesible.ts": { lines: 85, functions: 90 },
        "src/componentes/PanelVentas.tsx": { lines: 75, functions: 70 },
        "src/componentes/ModalSupervisor.tsx": { lines: 75, functions: 70 },
        "src/componentes/comprobantes/ComprobanteImprimible.tsx": {
          lines: 75,
          functions: 70,
        },
        "src/componentes/PanelConfiguracionComercio.tsx": { lines: 80, functions: 68 },
        "src/componentes/seguridad/TabUsuarios.tsx": { lines: 90, functions: 90 },
        "src/componentes/configuracion/TabAvanzado.tsx": { lines: 85, functions: 75 },
        "src/componentes/configuracion/TabModulosSku.tsx": { lines: 90, functions: 90 },
        "src/componentes/arca/TabCobrosHistorial.tsx": { lines: 90, functions: 90 },
        "src/componentes/catalogo/TabImportacionCsv.tsx": { lines: 90, functions: 90 },
        "src/componentes/ui/AsistenteInicial.tsx": { lines: 90, functions: 90 },
        "src/componentes/catalogo/TabAuxiliares.tsx": { lines: 85, functions: 85 },
        "src/componentes/PanelCaja.tsx": { lines: 82, functions: 80 },
        "src/componentes/PanelImpresionEtiquetas.tsx": { lines: 72, functions: 78 },
        "src/componentes/PanelClientes.tsx": { lines: 84, functions: 80 },
      },
    },
  },
});
