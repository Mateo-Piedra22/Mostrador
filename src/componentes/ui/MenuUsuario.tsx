/**
 * Menú compacto de usuario al pie del sidebar: tema, atajos, actualizaciones, bloqueo y sesión.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Keyboard, Lock, LogOut, Monitor, Moon, Palette, RefreshCw, Sun } from "lucide-react";
import { usePerfil } from "../../lib/ContextoPerfil";
import type { DensidadUi, PaletaPreferida, TemaPreferencia, ToastPosicionUi } from "../../lib/perfil";
import { useModalAccesible } from "./useModalAccesible";

const OPCIONES_POSICION_TOAST: Array<{ valor: ToastPosicionUi; etiqueta: string; aria: string }> = [
  { valor: "top-left", etiqueta: "Arriba a la izquierda", aria: "Avisos arriba a la izquierda" },
  { valor: "top-center", etiqueta: "Arriba al centro", aria: "Avisos arriba al centro" },
  { valor: "top-right", etiqueta: "Arriba a la derecha", aria: "Avisos arriba a la derecha" },
  { valor: "bottom-left", etiqueta: "Abajo a la izquierda", aria: "Avisos abajo a la izquierda" },
  { valor: "bottom-center", etiqueta: "Abajo al centro", aria: "Avisos abajo al centro" },
  { valor: "bottom-right", etiqueta: "Abajo a la derecha", aria: "Avisos abajo a la derecha" },
];

function inicialesUsuario(nombre: string): string {
  const partes = nombre.trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return "US";
  if (partes.length === 1) return (partes[0] ?? "US").slice(0, 2).toUpperCase();
  return `${(partes[0] ?? "U")[0] ?? ""}${(partes[1] ?? "S")[0] ?? ""}`.toUpperCase();
}

export function MenuUsuario({
  nombre,
  rol,
  hayActualizacion,
  seguridadActiva,
  onBuscarActualizaciones,
  onAbrirAtajos,
  onBloquear,
  onSalir,
}: {
  nombre: string;
  rol: string;
  hayActualizacion: boolean;
  seguridadActiva: boolean;
  onBuscarActualizaciones: () => void;
  onAbrirAtajos: () => void;
  onBloquear: () => void;
  onSalir: () => void;
}) {
  const {
    temaPreferido,
    paletaPreferida,
    preferenciasUi,
    cambiarTema,
    cambiarPaleta,
    guardarPreferenciasUi,
  } = usePerfil();
  const [abierto, setAbierto] = useState(false);
  const [posEstilo, setPosEstilo] = useState<CSSProperties>({});
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const cerrar = useCallback(() => setAbierto(false), []);

  useLayoutEffect(() => {
    if (!abierto) return;
    const calcular = () => {
      const trig = triggerRef.current;
      if (!trig) return;
      const r = trig.getBoundingClientRect();
      const ancho = 256;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - ancho - 8));
      const espacioArriba = r.top - 12;
      const espacioAbajo = window.innerHeight - r.bottom - 12;
      if (espacioArriba >= 260 || espacioArriba >= espacioAbajo) {
        setPosEstilo({
          left,
          bottom: Math.max(8, window.innerHeight - r.top + 6),
          top: "auto",
          maxHeight: Math.max(160, espacioArriba),
        });
      } else {
        setPosEstilo({
          left,
          top: Math.max(8, r.bottom + 6),
          bottom: "auto",
          maxHeight: Math.max(160, espacioAbajo),
        });
      }
    };
    calcular();
    window.addEventListener("resize", calcular);
    window.addEventListener("scroll", calcular, true);
    return () => {
      window.removeEventListener("resize", calcular);
      window.removeEventListener("scroll", calcular, true);
    };
  }, [abierto]);

  useEffect(() => {
    if (!abierto) return;
    function onDocClick(ev: MouseEvent) {
      const target = ev.target as Node;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setAbierto(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
    };
  }, [abierto]);

  useModalAccesible({
    abierto,
    contenedor: menuRef,
    focoInicial: '[role="menuitemradio"][aria-checked="true"], [role="menuitem"]',
    alEscape: cerrar,
    noModal: true,
  });

  function onMenuKeyDown(ev: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return;
    ev.preventDefault();
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]') ?? [],
    );
    if (items.length === 0) return;
    const idx = items.indexOf(document.activeElement as HTMLElement);
    let next = idx;
    if (ev.key === "ArrowDown") next = (idx + 1) % items.length;
    else if (ev.key === "ArrowUp") next = idx <= 0 ? items.length - 1 : idx - 1;
    else if (ev.key === "Home") next = 0;
    else if (ev.key === "End") next = items.length - 1;
    items[next]?.focus();
  }

  function elegirTema(t: TemaPreferencia) {
    void cambiarTema(t);
    setAbierto(false);
  }

  function elegirPaleta(p: PaletaPreferida) {
    void cambiarPaleta(p);
    setAbierto(false);
  }

  function elegirDensidad(densidad: DensidadUi) {
    void guardarPreferenciasUi({ densidad });
    setAbierto(false);
  }

  function elegirPosicionToast(posicion: ToastPosicionUi) {
    void guardarPreferenciasUi({ toast_posicion: posicion });
    setAbierto(false);
  }

  return (
    <div className="menu-usuario-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="menu-usuario-trigger"
        aria-expanded={abierto}
        aria-haspopup="menu"
        title={`Opciones de ${nombre} (${rol})`}
        onClick={() => setAbierto((v) => !v)}
      >
        <span className="avatar-usuario" aria-hidden="true">
          {inicialesUsuario(nombre)}
          {hayActualizacion && <span className="punto-actualizacion" />}
        </span>{" "}
        <span className="sr-only">Opciones de</span>{" "}
        <span className="menu-usuario-texto">
          <strong>{nombre}</strong> <span>{rol}</span>
        </span>
      </button>

      {abierto &&
        createPortal(
          <div
            ref={menuRef}
            className="menu-usuario-popover"
            style={posEstilo}
            role="menu"
            aria-label="Opciones de usuario"
            onKeyDown={onMenuKeyDown}
          >
            <div className="paleta-grupo">Apariencia</div>
            <button
              type="button"
              role="menuitemradio"
              aria-label="Tema Papel (claro)"
              aria-checked={temaPreferido === "papel"}
              className="menu-popover-item"
              onClick={() => elegirTema("papel")}
            >
              <Sun size={15} aria-hidden="true" />
              <span>Tema Papel (claro)</span>
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-label="Tema Obsidiana (oscuro)"
              aria-checked={temaPreferido === "obsidiana"}
              className="menu-popover-item"
              onClick={() => elegirTema("obsidiana")}
            >
              <Moon size={15} aria-hidden="true" />
              <span>Tema Obsidiana (oscuro)</span>
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-label="Seguir sistema"
              aria-checked={temaPreferido === "sistema"}
              className="menu-popover-item"
              onClick={() => elegirTema("sistema")}
            >
              <Monitor size={15} aria-hidden="true" />
              <span>Seguir sistema</span>
            </button>

            <div className="menu-popover-sep" />
            <div className="paleta-grupo">Paleta</div>
            <button
              type="button"
              role="menuitemradio"
              aria-label="Paleta Predeterminada"
              aria-checked={paletaPreferida === "ninguna"}
              className="menu-popover-item"
              onClick={() => elegirPaleta("ninguna")}
            >
              <Palette size={15} aria-hidden="true" />
              <span>Predeterminada</span>
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-label={temaPreferido === "obsidiana" ? "Paleta Lino Noche" : "Paleta Lino"}
              aria-checked={paletaPreferida === "lino"}
              className="menu-popover-item"
              onClick={() => elegirPaleta("lino")}
            >
              <Palette size={15} aria-hidden="true" />
              <span>{temaPreferido === "obsidiana" ? "Lino Noche" : "Lino"}</span>
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-label={
                temaPreferido === "obsidiana"
                  ? "Paleta ArgenPOS Noche"
                  : "Paleta ArgenPOS Cobalto"
              }
              aria-checked={paletaPreferida === "argenpos"}
              className="menu-popover-item"
              onClick={() => elegirPaleta("argenpos")}
            >
              <Palette size={15} aria-hidden="true" />
              <span>
                {temaPreferido === "obsidiana" ? "ArgenPOS Noche" : "ArgenPOS Cobalto"}
              </span>
            </button>

            <div className="menu-popover-sep" />
            <div className="paleta-grupo">Densidad</div>
            <button
              type="button"
              role="menuitemradio"
              aria-label="Densidad cómoda"
              aria-checked={preferenciasUi.densidad === "comoda"}
              className="menu-popover-item"
              onClick={() => elegirDensidad("comoda")}
            >
              <span>Cómoda</span>
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-label="Densidad compacta"
              aria-checked={preferenciasUi.densidad === "compacta"}
              className="menu-popover-item"
              onClick={() => elegirDensidad("compacta")}
            >
              <span>Compacta</span>
            </button>

            <div className="menu-popover-sep" />
            <div className="paleta-grupo">Posición de avisos</div>
            {OPCIONES_POSICION_TOAST.map((op) => (
              <button
                key={op.valor}
                type="button"
                role="menuitemradio"
                aria-label={op.aria}
                aria-checked={preferenciasUi.toast_posicion === op.valor}
                className="menu-popover-item"
                onClick={() => elegirPosicionToast(op.valor)}
              >
                <span>{op.etiqueta}</span>
              </button>
            ))}

            <div className="menu-popover-sep" />
            <button
              type="button"
              role="menuitem"
              className="menu-popover-item"
              onClick={() => {
                setAbierto(false);
                onAbrirAtajos();
              }}
            >
              <Keyboard size={15} aria-hidden="true" />
              <span>Atajos de teclado (?)</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="menu-popover-item"
              onClick={() => {
                setAbierto(false);
                onBuscarActualizaciones();
              }}
            >
              <RefreshCw size={15} aria-hidden="true" />
              <span>{hayActualizacion ? "Actualización disponible" : "Buscar actualizaciones"}</span>
            </button>

            {seguridadActiva && (
              <>
                <div className="menu-popover-sep" />
                <button
                  type="button"
                  role="menuitem"
                  className="menu-popover-item"
                  onClick={() => {
                    setAbierto(false);
                    onBloquear();
                  }}
                >
                  <Lock size={15} aria-hidden="true" />
                  <span>Bloquear pantalla (Ctrl+L)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="menu-popover-item"
                  onClick={() => {
                    setAbierto(false);
                    onSalir();
                  }}
                >
                  <LogOut size={15} aria-hidden="true" />
                  <span>Cerrar sesión</span>
                </button>
              </>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
