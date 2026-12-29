/* eslint-disable react-hooks/exhaustive-deps -- refs y setters del modelo son estables (useRef/useState); se conservan las dependencias originales del componente. */

import type { AppEstadoModelo } from "./useAppEstado";
import { useCallback, useEffect, useMemo } from "react";

import type { EstadoUiActualizaciones } from "../componentes/configuracion/TabActualizaciones";

import { notificar } from "../lib/avisos";

import { detenerServidorEscanerMovil, obtenerEstadoEscanerMovil } from "../lib/escaner_movil";

import { enEntornoTauri, extraerMensajeError } from "../lib/ipc";

import { EVENTO_RESPALDO_RESTAURADO } from "../lib/reportes_impresion";

import { solicitarTabConfiguracion } from "../lib/navegacion";

import { cerrarSesion } from "../lib/seguridad";

import { instalarActualizacion, suscribirProgresoActualizacion, verificarActualizacion } from "../lib/tauri";

const RETRASO_AUTOCHECK_UPD_MS = 5 * 1000;

export function useAppAcciones(modelo: AppEstadoModelo) {
  const { cargandoPerfil, preferenciasUi, guardarPreferenciasUi, setDrawerMovil, sesion, cargandoSesion, requiereLogin, escanerActivoResumen, actualizacion, setActualizacion, actualizacionPospuestaVersion, setActualizacionPospuestaVersion, verificandoUpd, setVerificandoUpd, instalandoUpd, setInstalandoUpd, progresoActualizacion, setProgresoActualizacion, ultimoChequeoUpd, setUltimoChequeoUpd, setDrawerActualizacionesAbierto, autoCheckEjecutadoRef, verificandoUpdRef, instalandoUpdRef, sesionActivaRef, puedeInstalarActualizacion, puedeAbrirConfiguracion, autoCheckUpd, irAVista, limpiarEstadoSesionLocal } = modelo;
  useEffect(() => {
    const alRestaurar = () => {
      limpiarEstadoSesionLocal();
    };
    window.addEventListener(EVENTO_RESPALDO_RESTAURADO, alRestaurar);
    return () => window.removeEventListener(EVENTO_RESPALDO_RESTAURADO, alRestaurar);
  }, [limpiarEstadoSesionLocal]);

  async function manejarSalir() {
    let celularesConectados = 0;
    let escanerEstabaActivo = escanerActivoResumen;
    try {
      const est = await obtenerEstadoEscanerMovil();
      escanerEstabaActivo = est.activo || escanerEstabaActivo;
      celularesConectados = est.dispositivos.filter((d) => d.conectado).length;
    } catch {
      // Si no se puede consultar el estado previo, igual se intenta detener el servidor.
    }
    try {
      await detenerServidorEscanerMovil();
    } catch {
      // Best-effort: si el servidor no estaba activo, igual se cierra la sesión.
    }
    try {
      await cerrarSesion();
    } catch {
      // El token local ya se limpió.
    }
    if (escanerEstabaActivo) {
      notificar({
        id: "escaner-logout",
        tono: celularesConectados > 0 ? "aviso" : "info",
        texto:
          celularesConectados > 0
            ? `Se cerró la sesión del escáner móvil y se desconectaron ${celularesConectados} ${celularesConectados === 1 ? "celular" : "celulares"}.`
            : "Se cerró la sesión del escáner móvil.",
      });
    }
    limpiarEstadoSesionLocal();
  }

  const manejarAbrirActualizaciones = useCallback(() => {
    setDrawerMovil(false);
    if (puedeAbrirConfiguracion) {
      solicitarTabConfiguracion("actualizaciones");
      irAVista("configuracion");
      return;
    }
    setDrawerActualizacionesAbierto(true);
  }, [irAVista, puedeAbrirConfiguracion]);

  const manejarToggleAutoCheckUpd = useCallback(
    (activo: boolean) => {
      void guardarPreferenciasUi({
        filtros: {
          ...preferenciasUi.filtros,
          autoCheckActualizaciones: activo,
        },
      });
    },
    [guardarPreferenciasUi, preferenciasUi.filtros],
  );

  const manejarBuscarActualizacion = useCallback(
    async (silencioso = false) => {
      if (verificandoUpdRef.current || instalandoUpdRef.current) return;
      const sesionIdInicio = sesionActivaRef.current;
      verificandoUpdRef.current = true;
      setVerificandoUpd(true);
      try {
        const res = await verificarActualizacion();
        if (sesionActivaRef.current !== sesionIdInicio) return;
        setActualizacion(res);
        setUltimoChequeoUpd(new Date().toISOString());
        const errorExplicito = res.error?.trim() ?? "";
        const fallo = Boolean(errorExplicito) || /no se pudo|error|fall[oó]/i.test(res.mensaje);
        if (silencioso) {
          if (!fallo && res.disponible && res.version_nueva) {
            if (res.version_nueva !== actualizacionPospuestaVersion) {
              notificar({
                id: "actualizacion-disponible",
                tono: "info",
                descartable: false,
                texto: res.mensaje || `Nueva versión v${res.version_nueva} disponible.`,
                accion: {
                  etiqueta: puedeInstalarActualizacion
                    ? "Ver novedades e instalar"
                    : "Ver novedades",
                  onClick: manejarAbrirActualizaciones,
                },
              });
            }
          }
          return;
        }
        if (fallo) {
          notificar({
            id: "actualizacion-error",
            tono: "error",
            texto: errorExplicito || res.mensaje || "No se pudo verificar actualizaciones.",
          });
        } else if (res.disponible) {
          if (res.version_nueva && res.version_nueva === actualizacionPospuestaVersion) {
            setActualizacionPospuestaVersion(null);
          }
          notificar({
            id: "actualizacion-disponible",
            tono: "info",
            descartable: false,
            texto: res.mensaje || "Hay una actualización disponible.",
            accion: {
              etiqueta: puedeInstalarActualizacion
                ? "Ver novedades e instalar"
                : "Ver novedades",
              onClick: manejarAbrirActualizaciones,
            },
          });
        } else {
          notificar({
            id: "actualizacion-al-dia",
            tono: "exito",
            texto: res.mensaje || "Estás usando la versión más reciente.",
          });
        }
      } catch (err) {
        if (!silencioso && sesionActivaRef.current === sesionIdInicio) {
          notificar({
            id: "actualizacion-error",
            tono: "error",
            texto: extraerMensajeError(err, "No se pudo verificar actualizaciones."),
          });
        }
      } finally {
        verificandoUpdRef.current = false;
        if (sesionActivaRef.current === sesionIdInicio) {
          setVerificandoUpd(false);
        }
      }
    },
    [actualizacionPospuestaVersion, manejarAbrirActualizaciones, puedeInstalarActualizacion],
  );

  const manejarInstalarActualizacion = useCallback(
    async (versionEsperada?: string | null) => {
      if (!puedeInstalarActualizacion || instalandoUpdRef.current) return;
      instalandoUpdRef.current = true;
      setInstalandoUpd(true);
      setProgresoActualizacion({
        fase: "respaldo",
        bytes_descargados: 0,
        bytes_total: null,
        porcentaje: null,
      });
      try {
        const res = await instalarActualizacion(
          versionEsperada ?? actualizacion?.version_nueva ?? null,
        );
        // Si no hubo reinicio (p. ej. ya estaba actualizada), restablecer estado visual.
        instalandoUpdRef.current = false;
        setInstalandoUpd(false);
        setProgresoActualizacion(null);
        if (res?.trim()) {
          notificar({ id: "actualizacion-info", tono: "info", texto: res });
        }
      } catch (err) {
        notificar({
          id: "actualizacion-instalar-error",
          tono: "error",
          texto: extraerMensajeError(err, "No se pudo instalar la actualización."),
        });
        instalandoUpdRef.current = false;
        setInstalandoUpd(false);
        setProgresoActualizacion(null);
      }
    },
    [actualizacion?.version_nueva, puedeInstalarActualizacion],
  );

  // Auto-check no bloqueante una sola vez por sesión iniciada (5 s tras login, solo Tauri).
  useEffect(() => {
    if (cargandoSesion || requiereLogin || !sesion || cargandoPerfil) return;
    if (!enEntornoTauri() || !autoCheckUpd) return;
    if (autoCheckEjecutadoRef.current === sesion.usuario_id) return;
    const usuarioId = sesion.usuario_id;
    const idTimer = window.setTimeout(() => {
      autoCheckEjecutadoRef.current = usuarioId;
      void manejarBuscarActualizacion(true);
    }, RETRASO_AUTOCHECK_UPD_MS);
    return () => window.clearTimeout(idTimer);
  }, [
    autoCheckUpd,
    cargandoPerfil,
    cargandoSesion,
    manejarBuscarActualizacion,
    requiereLogin,
    sesion,
  ]);

  // Escucha progreso en vivo solo mientras se descarga/instala una actualización.
  useEffect(() => {
    if (!instalandoUpd) return;
    return suscribirProgresoActualizacion((progreso) => {
      setProgresoActualizacion(progreso);
    });
  }, [instalandoUpd]);

  const estadoUiActualizaciones = useMemo<EstadoUiActualizaciones>(
    () => ({
      actualizacion,
      verificando: verificandoUpd,
      instalando: instalandoUpd,
      progreso: progresoActualizacion,
      ultimoChequeo: ultimoChequeoUpd,
      autoCheck: autoCheckUpd,
      puedeInstalar: puedeInstalarActualizacion,
      onBuscarActualizaciones: () => void manejarBuscarActualizacion(false),
      onInstalarActualizacion: (versionEsperada) =>
        void manejarInstalarActualizacion(versionEsperada),
      onToggleAutoCheck: manejarToggleAutoCheckUpd,
    }),
    [
      actualizacion,
      autoCheckUpd,
      instalandoUpd,
      manejarBuscarActualizacion,
      manejarInstalarActualizacion,
      manejarToggleAutoCheckUpd,
      progresoActualizacion,
      puedeInstalarActualizacion,
      ultimoChequeoUpd,
      verificandoUpd,
    ],
  );

  return { ...modelo, manejarSalir, manejarAbrirActualizaciones, manejarToggleAutoCheckUpd, manejarBuscarActualizacion, manejarInstalarActualizacion, estadoUiActualizaciones };
}

export type AppAccionesModelo = ReturnType<typeof useAppAcciones>;
