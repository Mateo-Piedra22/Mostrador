import { usePanelVentas } from "./usePanelVentas";
import { PanelVentasVista } from "./PanelVentasVista";

export function PanelVentas() {
  const m0 = usePanelVentas();
  return <PanelVentasVista modelo={m0} />;
}
