import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./estilos/tokens.css";
import "./estilos/base.css";
import { App } from "./App";
import { ErrorBoundary } from "./componentes/ui/ErrorBoundary";

const contenedor = document.getElementById("root");
if (contenedor) {
  createRoot(contenedor).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}
