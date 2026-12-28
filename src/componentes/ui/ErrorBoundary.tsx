import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { registrarErrorFront } from "../../lib/soporte";

interface Props {
  children: ReactNode;
}

interface Estado {
  tieneError: boolean;
  detalle: string;
}

/** Barrera de errores React raíz para evitar pantallas en blanco ante excepciones inesperadas. */
export class ErrorBoundary extends Component<Props, Estado> {
  override state: Estado = { tieneError: false, detalle: "" };

  static getDerivedStateFromError(error: Error): Estado {
    return {
      tieneError: true,
      detalle: error.message || "Ocurrió un error inesperado en la interfaz.",
    };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    const stack = `${error.stack ?? ""}\n${info.componentStack ?? ""}`.slice(0, 4000);
    void registrarErrorFront({
      codigo: "REACT_ERROR",
      mensaje: error.message || "Error inesperado en la interfaz.",
      stack,
      modulo: "frontend",
    });
  }

  override render() {
    if (this.state.tieneError) {
      return (
        <main className="login-wrap" aria-label="Error inesperado">
          <section className="card login-card" role="alert">
            <div className="login-brand">
              <AlertTriangle size={36} aria-hidden="true" />
              <div>
                <h1>Algo salió mal</h1>
                <p>Tus datos en la base local siguen protegidos.</p>
              </div>
            </div>
            <div className="alerta err">
              <span>{this.state.detalle}</span>
            </div>
            <div className="acciones-fila">
              <button
                type="button"
                className="btn btn-primario"
                onClick={() => window.location.reload()}
              >
                <RotateCcw size={16} aria-hidden="true" />
                <span>Recargar Mostrador</span>
              </button>
            </div>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}
