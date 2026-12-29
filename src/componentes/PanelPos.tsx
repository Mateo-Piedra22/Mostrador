import { usePanelPosEstado } from "./pos/usePanelPosEstado";
import { usePanelPosCarga } from "./pos/usePanelPosCarga";
import { usePanelPosAcciones } from "./pos/usePanelPosAcciones";
import { usePanelPosEfectos } from "./pos/usePanelPosEfectos";
import { PanelPosVista } from "./pos/PanelPosVista";

export function PanelPos() {
  const m0 = usePanelPosEstado();
  const m1 = usePanelPosCarga(m0);
  const m2 = usePanelPosAcciones(m1);
  const modelo = usePanelPosEfectos(m2);
  return <PanelPosVista modelo={modelo} />;
}
