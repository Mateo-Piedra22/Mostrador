import { useModalEscanerMovil } from "./useModalEscanerMovil";
import { ModalEscanerMovilVista } from "./ModalEscanerMovilVista";
import type { ModalEscanerMovilProps } from "./useModalEscanerMovil";
export type { ModalEscanerMovilProps };

export function ModalEscanerMovil(props: ModalEscanerMovilProps) {
  const m0 = useModalEscanerMovil(props);
  return <ModalEscanerMovilVista modelo={m0} />;
}
