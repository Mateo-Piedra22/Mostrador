/**
 * Menú compacto y agrupado de usuario al pie del sidebar (`Eje 4`):
 * identidad + versión, apariencia en controles horizontales y acciones de sesión.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { Check, Keyboard, Lock, LogOut, Monitor, Moon, RefreshCw, Sun } from "lucide-react";
import { usePerfil } from "../../lib/ContextoPerfil";
import type {
  DensidadUi,
  PaletaPreferida,
  TamanoTextoUi,
  TemaPreferencia,
  ToastPosicionUi,
} from "../../lib/perfil";
import { VERSION_APP } from "../../lib/version";
import { useModalAccesible } from "./useModalAccesible";

const OPCIONES_TEMA: Array<{
  valor: TemaPreferencia;
  etiqueta: string;
  aria: string;
  Icono: typeof Sun;
}> = [
  { valor: "papel", etiqueta: "Papel", aria: "Tema Papel (claro)", Icono: Sun },
  { valor: "obsidiana", etiqueta: "Obsidiana", aria: "Tema Obsidiana (oscuro)", Icono: Moon },
  { valor: "sistema", etiqueta: "Sistema", aria: "Seguir sistema", Icono: Monitor },
];

const OPCIONES_DENSIDAD: Array<{ valor: DensidadUi; etiqueta: string; aria: string }> = [
  { valor: "comoda", etiqueta: "Cómoda", aria: "Densidad cómoda" },
  { valor: "compacta", etiqueta: "Compacta", aria: "Densidad compacta" },
];

const OPCIONES_TEXTO: Array<{ valor: TamanoTextoUi; etiqueta: string; aria: string }> = [
  { valor: "normal", etiqueta: "Normal", aria: "Texto normal" },
  { valor: "grande", etiqueta: "Grande", aria: "Texto grande" },
  { valor: "extra", etiqueta: "XL", aria: "Texto extra grande" },
];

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
  versionApp,
  onBuscarActualizaciones,
  onIrAActualizaciones,
  onAbrirAtajos,
  onBloquear,
  onSalir,
}: {
  nombre: string;
  rol: string;
  hayActualizacion: boolean;
  seguridadActiva: boolean;
  versionApp?: string | undefined;
  onBuscarActualizaciones: () => void;
  onIrAActualizaciones?: (() => void) | undefined;
  onAbrirAtajos: () => void;
  onBloquear: () => void;
  onSalir: () => void;
}) {
  const {
    temaPreferido,
    temaEfectivo,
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
  const esOscuro = temaEfectivo === "obsidiana";
  const versionVisible = versionApp ?? VERSION_APP;

  const opcionesPaleta: Array<{
    valor: PaletaPreferida;
    etiqueta: string;
    etiquetaCorta: string;
    aria: string;
    claseSwatch: string;
  }> = [
    {
      valor: "ninguna",
      etiqueta: "Predeterminada",
      etiquetaCorta: "Predet.",
      aria: "Paleta Predeterminada",
      claseSwatch: "menu-swatch-default",
    },
    {
      valor: "lino",
      etiqueta: esOscuro ? "Lino Noche" : "Lino",
      etiquetaCorta: esOscuro ? "Lino Noche" : "Lino",
      aria: esOscuro ? "Paleta Lino Noche" : "Paleta Lino",
      claseSwatch: "menu-swatch-lino",
    },
    {
      valor: "argenpos",
      etiqueta: esOscuro ? "ArgenPOS Esmeralda Noche" : "ArgenPOS Esmeralda",
      etiquetaCorta: esOscuro ? "Esmeralda Noche" : "Esmeralda",
      aria: esOscuro ? "Paleta ArgenPOS Esmeralda Noche" : "Paleta ArgenPOS Esmeralda",
      claseSwatch: "menu-swatch-argenpos",
    },
  ];

  // Si vive dentro de un `<dialog open>` (p. ej. Drawer móvil), renderiza dentro de ese Top Layer.
  const destinoPortal =
    abierto && typeof document !== "undefined"
      ? (wrapRef.current?.closest("dialog[open]") ?? document.body)
      : null;

  useLayoutEffect(() => {
    if (!abierto) return;
    const calcular = () => {
      const trig = triggerRef.current;
      if (!trig) return;
      const dialogo = wrapRef.current?.closest("dialog[open]") ?? null;
      const r = trig.getBoundingClientRect();
      const pr = dialogo ? dialogo.getBoundingClientRect() : null;
      const contW = pr ? pr.width : window.innerWidth;
      const contH = pr ? pr.height : window.innerHeight;
      const trigLeft = pr ? r.left - pr.left : r.left;
      const trigTop = pr ? r.top - pr.top : r.top;
      const trigBottom = pr ? r.bottom - pr.top : r.bottom;
      const ancho = Math.min(288, Math.max(220, contW - 8));
      const left = Math.max(4, Math.min(trigLeft, contW - ancho - 4));
      const espacioArriba = trigTop - 10;
      const espacioAbajo = contH - trigBottom - 10;
      if (espacioArriba >= 360 || espacioArriba >= espacioAbajo) {
        setPosEstilo({
          width: ancho,
          left,
          bottom: Math.max(4, contH - trigTop + 6),
          top: "auto",
          maxHeight: Math.max(160, espacioArriba),
        });
      } else {
        setPosEstilo({
          width: ancho,
          left,
          top: Math.max(4, trigBottom + 6),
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
    if (!["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"].includes(ev.key)) {
      return;
    }
    ev.preventDefault();
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]') ??
        [],
    );
    if (items.length === 0) return;
    const idx = items.indexOf(document.activeElement as HTMLElement);
    let next = idx;
    if (ev.key === "ArrowDown" || ev.key === "ArrowRight") next = (idx + 1) % items.length;
    else if (ev.key === "ArrowUp" || ev.key === "ArrowLeft")
      next = idx <= 0 ? items.length - 1 : idx - 1;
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

  function elegirTamanoTexto(tamano: TamanoTextoUi) {
    void guardarPreferenciasUi({ tamano_texto: tamano });
    setAbierto(false);
  }

  function elegirPosicionToast(posicion: ToastPosicionUi) {
    void guardarPreferenciasUi({ toast_posicion: posicion });
    setAbierto(false);
  }

  const iniciales = inicialesUsuario(nombre);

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
          {iniciales}
          {hayActualizacion && <span className="punto-actualizacion" />}
        </span>{" "}
        <span className="sr-only">Opciones de</span>{" "}
        <span className="menu-usuario-texto">
          <strong>{nombre}</strong> <span>{rol}</span>
        </span>
      </button>

      {abierto &&
        destinoPortal &&
        createPortal(
          <div
            ref={menuRef}
            className="menu-usuario-popover"
            style={posEstilo}
            role="menu"
            aria-label="Opciones de usuario"
            onKeyDown={onMenuKeyDown}
          >
            {/* Bloque A: Identidad y versión */}
            <div className="menu-identidad">
              <span className="avatar-usuario menu-identidad-avatar" aria-hidden="true">
                {iniciales}
                {hayActualizacion && <span className="punto-actualizacion" />}
              </span>
              <div className="menu-identidad-datos">
                <strong title={nombre}>{nombre}</strong>
                <span>{rol}</span>
              </div>
              <span className="menu-version-badge mono">v{versionVisible}</span>
            </div>

            <div className="menu-popover-sep" role="separator" />

            {/* Bloque B: Apariencia compacta horizontal */}
            <div className="menu-apariencia">
              <div className="menu-grupo-ctrl">
                <span className="menu-ctrl-label" aria-hidden="true">
                  Tema
                </span>
                <div className="segmented menu-segmented" role="none">
                  {OPCIONES_TEMA.map(({ valor, etiqueta, aria, Icono }) => {
                    const activo = temaPreferido === valor;
                    return (
                      <button
                        key={valor}
                        type="button"
                        role="menuitemradio"
                        aria-label={aria}
                        aria-checked={activo}
                        className="segmented-btn menu-seg-btn"
                        onClick={() => elegirTema(valor)}
                      >
                        <Icono size={13} aria-hidden="true" />
                        <span>{etiqueta}</span>
                        {activo && <Check size={11} className="menu-check-activo" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="menu-grupo-ctrl">
                <span className="menu-ctrl-label" aria-hidden="true">
                  Paleta
                </span>
                <div className="menu-paleta-fila" role="none">
                  {opcionesPaleta.map((op) => {
                    const activo = paletaPreferida === op.valor;
                    return (
                      <button
                        key={op.valor}
                        type="button"
                        role="menuitemradio"
                        aria-label={op.aria}
                        aria-checked={activo}
                        title={op.etiqueta}
                        className="menu-paleta-btn"
                        onClick={() => elegirPaleta(op.valor)}
                      >
                        <span className={`menu-swatch ${op.claseSwatch}`} aria-hidden="true">
                          {activo && (
                            <span className="menu-swatch-check">
                              <Check size={9} strokeWidth={3} />
                            </span>
                          )}
                        </span>
                        <span className="menu-paleta-nombre">{op.etiquetaCorta}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="menu-fila-inline">
                <span className="menu-ctrl-label" aria-hidden="true">
                  Densidad
                </span>
                <div className="segmented menu-segmented menu-segmented-compacto" role="none">
                  {OPCIONES_DENSIDAD.map((op) => {
                    const activo = preferenciasUi.densidad === op.valor;
                    return (
                      <button
                        key={op.valor}
                        type="button"
                        role="menuitemradio"
                        aria-label={op.aria}
                        aria-checked={activo}
                        className="segmented-btn menu-seg-btn"
                        onClick={() => elegirDensidad(op.valor)}
                      >
                        {activo && <Check size={11} className="menu-check-activo" aria-hidden="true" />}
                        <span>{op.etiqueta}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="menu-fila-inline">
                <span className="menu-ctrl-label" aria-hidden="true">
                  Texto
                </span>
                <div className="segmented menu-segmented menu-segmented-texto" role="none">
                  {OPCIONES_TEXTO.map((op) => {
                    const activo = preferenciasUi.tamano_texto === op.valor;
                    return (
                      <button
                        key={op.valor}
                        type="button"
                        role="menuitemradio"
                        aria-label={op.aria}
                        aria-checked={activo}
                        className="segmented-btn menu-seg-btn"
                        onClick={() => elegirTamanoTexto(op.valor)}
                      >
                        {activo && <Check size={11} className="menu-check-activo" aria-hidden="true" />}
                        <span>{op.etiqueta}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="menu-fila-inline">
                <span className="menu-ctrl-label" aria-hidden="true">
                  Avisos
                </span>
                <div className="menu-toast-grid" role="none">
                  {OPCIONES_POSICION_TOAST.map((op) => {
                    const activo = preferenciasUi.toast_posicion === op.valor;
                    return (
                      <button
                        key={op.valor}
                        type="button"
                        role="menuitemradio"
                        aria-label={op.aria}
                        aria-checked={activo}
                        title={op.etiqueta}
                        className={`menu-toast-celda pos-${op.valor}`}
                        onClick={() => elegirPosicionToast(op.valor)}
                      >
                        <span className="menu-toast-punto" aria-hidden="true" />
                        {activo && <Check size={10} className="menu-toast-check" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="menu-popover-sep" role="separator" />

            {/* Bloque C: Acciones */}
            <div className="menu-acciones" role="none">
              <button
                type="button"
                role="menuitem"
                className="menu-popover-item"
                onClick={() => {
                  setAbierto(false);
                  if (onIrAActualizaciones) {
                    onIrAActualizaciones();
                    return;
                  }
                  onBuscarActualizaciones();
                }}
              >
                <RefreshCw size={15} aria-hidden="true" />
                <span className="menu-popover-item-texto">
                  Actualizaciones y novedades
                </span>
                {hayActualizacion && <span className="menu-item-punto" aria-hidden="true" />}
              </button>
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
                <span className="menu-popover-item-texto">Atajos de teclado (?)</span>
              </button>

              {seguridadActiva && (
                <>
                  <div className="menu-popover-sep" role="separator" />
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
                    <span className="menu-popover-item-texto">Bloquear pantalla (Ctrl+L)</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="menu-popover-item menu-popover-item-peligro"
                    onClick={() => {
                      setAbierto(false);
                      onSalir();
                    }}
                  >
                    <LogOut size={15} aria-hidden="true" />
                    <span className="menu-popover-item-texto">Cerrar sesión</span>
                  </button>
                </>
              )}
            </div>
          </div>,
          destinoPortal,
        )}
    </div>
  );
}
