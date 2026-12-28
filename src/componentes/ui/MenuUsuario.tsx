/**
 * Menú compacto de usuario al pie del sidebar: tema, atajos, actualizaciones, bloqueo y sesión.
 */

import { useEffect, useRef, useState } from "react";
import { Keyboard, Lock, LogOut, Monitor, Moon, RefreshCw, Sun } from "lucide-react";
import { usePerfil } from "../../lib/ContextoPerfil";
import type { TemaPreferencia } from "../../lib/perfil";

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
  const { temaPreferido, cambiarTema } = usePerfil();
  const [abierto, setAbierto] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!abierto) return;
    function onDocClick(ev: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setAbierto(false);
      }
    }
    function onKey(ev: KeyboardEvent) {
      if (ev.key === "Escape") setAbierto(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [abierto]);

  function elegirTema(t: TemaPreferencia) {
    cambiarTema(t);
    setAbierto(false);
  }

  return (
    <div className="menu-usuario-wrap" ref={wrapRef}>
      <button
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
        </span>
        <span className="menu-usuario-texto">
          <strong>{nombre}</strong>
          <span>{rol}</span>
        </span>
      </button>

      {abierto && (
        <div className="menu-usuario-popover" role="menu" aria-label="Opciones de usuario">
          <div className="paleta-grupo">Apariencia</div>
          <button
            type="button"
            role="menuitemradio"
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
            aria-checked={temaPreferido === "sistema"}
            className="menu-popover-item"
            onClick={() => elegirTema("sistema")}
          >
            <Monitor size={15} aria-hidden="true" />
            <span>Seguir sistema</span>
          </button>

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
        </div>
      )}
    </div>
  );
}
