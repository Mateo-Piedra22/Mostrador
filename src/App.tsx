import { useAppEstado } from "./app/useAppEstado";
import { useAppAcciones } from "./app/useAppAcciones";
import { AppInternaVista } from "./AppInternaVista";
import { AvisosToast } from "./componentes/ui/AvisosToast";
import { ProveedorPerfil } from "./lib/ContextoPerfil";

export function App() {
  return (
    <ProveedorPerfil>
      {/* Único Toaster de la aplicación: sobrevive a los cambios de rama (login, onboarding, main). */}
      <AvisosToast />
      <AppInterna />
    </ProveedorPerfil>
  );
}

export function AppInterna() {
  const m0 = useAppEstado();
  const modelo = useAppAcciones(m0);
  return <AppInternaVista modelo={modelo} />;
}
