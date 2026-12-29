import { useDrawerProducto } from "./useDrawerProducto";
import { DrawerProductoVista } from "./DrawerProductoVista";
import type { DrawerProductoProps } from "./useDrawerProducto";
export type { DrawerProductoProps };

export function DrawerProducto(props: DrawerProductoProps) {
  const m0 = useDrawerProducto(props);
  return <DrawerProductoVista modelo={m0} />;
}
