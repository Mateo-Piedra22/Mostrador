import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { KeyRound, Shield, Users } from "lucide-react";
import { ModalSupervisor } from "./ModalSupervisor";
import { TabAuditoria } from "./seguridad/TabAuditoria";
import { TabRoles } from "./seguridad/TabRoles";
import { TabUsuarios } from "./seguridad/TabUsuarios";
import { AvisoEnLinea } from "./ui/AvisoEnLinea";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { PageHeader } from "./ui/PageHeader";
import { SeccionCard } from "./ui/SeccionCard";
import { obtenerIdPanelTab, obtenerIdTab, TabPanel, Tabs } from "./ui/Tabs";
import { parsearEnteroNoNegativo } from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";
import { emitirDatosActualizados } from "../lib/navegacion";
import {
  actualizarConfigSeguridad,
  eliminarRol,
  guardarRol,
  listarAuditoria,
  listarCatalogoPermisos,
  listarRoles,
  listarUsuarios,
  obtenerConfigSeguridad,
  type ConfigSeguridad,
  type EntradaAuditoria,
  type PermisoInfo,
  type RolDetalle,
  type UsuarioResumen,
} from "../lib/seguridad";
import { enEntornoTauri } from "../lib/tauri";

type TabSeguridad = "politicas" | "usuarios" | "roles" | "auditoria";

/** Panel de políticas de acceso, usuarios, roles/permisos y auditoría. */
export function PanelSeguridad({
  embebido = false,
  ocultarEncabezado = false,
}: {
  embebido?: boolean | undefined;
  ocultarEncabezado?: boolean | undefined;
}) {
  const sinEncabezado = embebido || ocultarEncabezado;
  const tabsId = useId();
  const [tab, setTab] = useState<TabSeguridad>("politicas");
  const [config, setConfig] = useState<ConfigSeguridad>({
    seguridad_activa: false,
    sesion_ttl_min: 480,
    max_intentos_login: 5,
    bloqueo_login_min: 5,
  });
  const [catalogo, setCatalogo] = useState<PermisoInfo[]>([]);
  const [roles, setRoles] = useState<RolDetalle[]>([]);
  const [usuarios, setUsuarios] = useState<UsuarioResumen[]>([]);
  const [auditoria, setAuditoria] = useState<EntradaAuditoria[]>([]);
  const [filtroAccion, setFiltroAccion] = useState("");
  const [filtroUsuario, setFiltroUsuario] = useState("");

  // Rol seleccionado en la matriz
  const [rolSelId, setRolSelId] = useState<number | null>(null);
  const [rCodigo, setRCodigo] = useState("");
  const [rNombre, setRNombre] = useState("");
  const [rDesc, setRDesc] = useState("");
  const [rPermisos, setRPermisos] = useState<string[]>([]);
  const rolInicializadoRef = useRef(false);

  const [modalSup, setModalSup] = useState(false);
  const [rolAEliminar, setRolAEliminar] = useState<RolDetalle | null>(null);
  const [eliminandoRol, setEliminandoRol] = useState(false);
  const [guardandoPoliticas, setGuardandoPoliticas] = useState(false);
  const [guardandoRol, setGuardandoRol] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(null);

  const seleccionarRol = useCallback((rol: RolDetalle) => {
    setRolSelId(rol.id);
    setRCodigo(rol.codigo);
    setRNombre(rol.nombre);
    setRDesc(rol.descripcion);
    setRPermisos([...rol.permisos]);
  }, []);

  const cargarTodo = useCallback(async () => {
    const [cfgRes, catRes, rsRes, usRes, audRes] = await Promise.allSettled([
      obtenerConfigSeguridad(),
      listarCatalogoPermisos(),
      listarRoles(),
      listarUsuarios(),
      listarAuditoria({ limite: 50 }),
    ]);

    if (cfgRes.status === "fulfilled") setConfig(cfgRes.value);
    if (catRes.status === "fulfilled") setCatalogo(catRes.value);
    if (rsRes.status === "fulfilled") {
      setRoles(rsRes.value);
      const primero = rsRes.value[0];
      if (primero && !rolInicializadoRef.current) {
        rolInicializadoRef.current = true;
        seleccionarRol(primero);
      }
    }
    if (usRes.status === "fulfilled") setUsuarios(usRes.value);
    if (audRes.status === "fulfilled") setAuditoria(audRes.value);

    const falloTotal =
      cfgRes.status === "rejected" &&
      catRes.status === "rejected" &&
      rsRes.status === "rejected" &&
      usRes.status === "rejected" &&
      audRes.status === "rejected";
    if (falloTotal) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(cfgRes.reason, "No se pudieron cargar los datos de seguridad."),
      });
    }
  }, [seleccionarRol]);

  useEffect(() => {
    void cargarTodo();
  }, [cargarTodo]);

  function prepararNuevoRol() {
    rolInicializadoRef.current = true;
    setRolSelId(null);
    setRCodigo("");
    setRNombre("");
    setRDesc("");
    setRPermisos(["pos.sell"]);
  }

  async function manejarGuardarPoliticas(ev: FormEvent) {
    ev.preventDefault();
    if (guardandoPoliticas) return;
    setGuardandoPoliticas(true);
    try {
      const guardado = await actualizarConfigSeguridad(config);
      setConfig(guardado);
      emitirDatosActualizados();
      setAviso({ tipo: "ok", texto: "Políticas de seguridad guardadas." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al guardar políticas."),
      });
    } finally {
      setGuardandoPoliticas(false);
    }
  }

  async function manejarGuardarRol(ev: FormEvent) {
    ev.preventDefault();
    if (guardandoRol) return;
    if (!enEntornoTauri()) {
      setAviso({ tipo: "info", texto: "La edición de roles requiere aplicación de escritorio." });
      return;
    }
    setGuardandoRol(true);
    try {
      const res = await guardarRol({
        id: rolSelId,
        codigo: rCodigo,
        nombre: rNombre,
        descripcion: rDesc,
        permisos: rPermisos,
      });
      await cargarTodo();
      seleccionarRol(res);
      emitirDatosActualizados();
      setAviso({ tipo: "ok", texto: `Rol '${res.nombre}' guardado.` });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al guardar el rol."),
      });
    } finally {
      setGuardandoRol(false);
    }
  }

  async function confirmarEliminarRol() {
    if (!rolAEliminar || !enEntornoTauri() || eliminandoRol) return;
    setEliminandoRol(true);
    try {
      await eliminarRol(rolAEliminar.id);
      setRolAEliminar(null);
      prepararNuevoRol();
      await cargarTodo();
      emitirDatosActualizados();
      setAviso({ tipo: "ok", texto: "Rol personalizado eliminado." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudo eliminar el rol."),
      });
    } finally {
      setEliminandoRol(false);
    }
  }

  async function manejarFiltrarAuditoria(ev: FormEvent) {
    ev.preventDefault();
    try {
      const filas = await listarAuditoria({
        accion: filtroAccion.trim() || undefined,
        usuario: filtroUsuario.trim() || undefined,
        limite: 100,
      });
      setAuditoria(filas);
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al filtrar auditoría."),
      });
    }
  }

  async function manejarLimpiarAuditoria() {
    setFiltroAccion("");
    setFiltroUsuario("");
    try {
      const filas = await listarAuditoria({ limite: 50 });
      setAuditoria(filas);
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al limpiar filtro de auditoría."),
      });
    }
  }

  return (
    <div className="form-stack">
      {!sinEncabezado && (
        <PageHeader
          titulo="Seguridad, Roles y Auditoría"
          subtitulo="Acceso local por usuario y PIN, permisos por rol y registro de acciones del mostrador."
        />
      )}

      {aviso && (
        <AvisoEnLinea tono={aviso.tipo} descartable onDescartar={() => setAviso(null)}>
          {aviso.texto}
        </AvisoEnLinea>
      )}

      <Tabs<TabSeguridad>
        ariaLabel="Secciones de seguridad"
        baseId={tabsId}
        conPanel
        activa={tab}
        onChange={setTab}
        tabs={[
          {
            id: "politicas",
            etiqueta: "Políticas de acceso",
            icono: <KeyRound size={15} aria-hidden="true" />,
          },
          {
            id: "usuarios",
            etiqueta: `Usuarios (${usuarios.length})`,
            icono: <Users size={15} aria-hidden="true" />,
          },
          {
            id: "roles",
            etiqueta: `Roles y permisos (${roles.length})`,
            icono: <Shield size={15} aria-hidden="true" />,
          },
          {
            id: "auditoria",
            etiqueta: `Auditoría (${auditoria.length})`,
          },
        ]}
      />

      <TabPanel
        id={obtenerIdPanelTab(tabsId, "politicas")}
        labelledBy={obtenerIdTab(tabsId, "politicas")}
        oculto={tab !== "politicas"}
      >
        <SeccionCard titulo="Políticas de acceso">
          <form onSubmit={(e) => void manejarGuardarPoliticas(e)} className="form-stack">
            <label className="modulo-check">
              <input
                type="checkbox"
                checked={config.seguridad_activa}
                onChange={(e) => setConfig({ ...config, seguridad_activa: e.target.checked })}
              />
              <div>
                <strong>Exigir usuario y PIN al abrir Mostrador</strong>
                <span>
                  Protege anulaciones, costos, caja, usuarios y respaldos. Requiere al menos un
                  Administrador con PIN cargado.
                </span>
              </div>
            </label>

            <div className="form-grid-compacta">
              <div className="campo">
                <label htmlFor="seg-ttl">Duración de sesión (min)</label>
                <input
                  id="seg-ttl"
                  type="number"
                  min={15}
                  max={1440}
                  value={config.sesion_ttl_min}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      sesion_ttl_min: parsearEnteroNoNegativo(e.target.value, 1440) ?? 480,
                    })
                  }
                />
              </div>
              <div className="campo">
                <label htmlFor="seg-max-int">Intentos antes de bloquear</label>
                <input
                  id="seg-max-int"
                  type="number"
                  min={3}
                  max={10}
                  value={config.max_intentos_login}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      max_intentos_login: parsearEnteroNoNegativo(e.target.value, 10) ?? 5,
                    })
                  }
                />
              </div>
              <div className="campo">
                <label htmlFor="seg-bloqueo">Bloqueo temporal (min)</label>
                <input
                  id="seg-bloqueo"
                  type="number"
                  min={1}
                  max={60}
                  value={config.bloqueo_login_min}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      bloqueo_login_min: parsearEnteroNoNegativo(e.target.value, 60) ?? 5,
                    })
                  }
                />
              </div>
            </div>

            <div className="acciones-fila">
              <button type="submit" className="btn btn-primario" disabled={guardandoPoliticas}>
                {guardandoPoliticas ? "Guardando…" : "Guardar políticas"}
              </button>
              <button type="button" className="btn" onClick={() => setModalSup(true)}>
                Probar PIN de supervisor
              </button>
            </div>
          </form>
        </SeccionCard>
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(tabsId, "usuarios")}
        labelledBy={obtenerIdTab(tabsId, "usuarios")}
        oculto={tab !== "usuarios"}
      >
        <TabUsuarios
          usuarios={usuarios}
          roles={roles}
          onRecargar={cargarTodo}
          onAviso={setAviso}
        />
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(tabsId, "roles")}
        labelledBy={obtenerIdTab(tabsId, "roles")}
        oculto={tab !== "roles"}
      >
        <TabRoles
          roles={roles}
          catalogo={catalogo}
          rolSelId={rolSelId}
          rCodigo={rCodigo}
          rNombre={rNombre}
          rDesc={rDesc}
          rPermisos={rPermisos}
          guardando={guardandoRol}
          onSeleccionarRol={seleccionarRol}
          onNuevoRol={prepararNuevoRol}
          onChangeCodigo={setRCodigo}
          onChangeNombre={setRNombre}
          onChangeDesc={setRDesc}
          onAlternarPermiso={(codigo) =>
            setRPermisos((prev) =>
              prev.includes(codigo) ? prev.filter((p) => p !== codigo) : [...prev, codigo],
            )
          }
          onGuardar={(e) => void manejarGuardarRol(e)}
          onPedirEliminar={setRolAEliminar}
        />
      </TabPanel>

      <TabPanel
        id={obtenerIdPanelTab(tabsId, "auditoria")}
        labelledBy={obtenerIdTab(tabsId, "auditoria")}
        oculto={tab !== "auditoria"}
      >
        <TabAuditoria
          auditoria={auditoria}
          filtroAccion={filtroAccion}
          filtroUsuario={filtroUsuario}
          onChangeAccion={setFiltroAccion}
          onChangeUsuario={setFiltroUsuario}
          onFiltrar={(e) => void manejarFiltrarAuditoria(e)}
          onLimpiar={() => void manejarLimpiarAuditoria()}
        />
      </TabPanel>

      <ModalSupervisor
        abierto={modalSup}
        permiso="sales.void"
        titulo="Probar autorización de supervisor"
        descripcion="Verificá que un supervisor o administrador pueda aprobar una acción sensible sin cerrar la sesión actual."
        onAutorizado={(res) => {
          setModalSup(false);
          setAviso({
            tipo: "ok",
            texto: `Autorizado por ${res.supervisor_nombre} (${res.rol_codigo}) para '${res.permiso}'.`,
          });
        }}
        onCerrar={() => setModalSup(false)}
      />

      <DialogoConfirmacion
        abierto={rolAEliminar !== null}
        titulo={rolAEliminar ? `Eliminar rol ${rolAEliminar.nombre}` : "Eliminar rol"}
        descripcion="Se eliminará este rol personalizado de forma permanente (solo es posible si no tiene usuarios asignados)."
        etiquetaConfirmar="Eliminar rol"
        peligroso
        procesando={eliminandoRol}
        onConfirmar={() => void confirmarEliminarRol()}
        onCancelar={() => setRolAEliminar(null)}
      />
    </div>
  );
}
