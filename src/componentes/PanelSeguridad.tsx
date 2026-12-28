import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { KeyRound, Plus, Shield, Trash2, Users } from "lucide-react";
import { ModalSupervisor } from "./ModalSupervisor";
import { DialogoConfirmacion } from "./ui/DialogoConfirmacion";
import { parsearEnteroNoNegativo } from "../lib/dinero";
import { extraerMensajeError } from "../lib/ipc";
import {
  actualizarConfigSeguridad,
  eliminarRol,
  guardarRol,
  guardarUsuario,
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
export function PanelSeguridad() {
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

  // Formulario usuario
  const [uId, setUId] = useState<number | null>(null);
  const [uNombre, setUNombre] = useState("");
  const [uRolId, setURolId] = useState<number>(1);
  const [uPin, setUPin] = useState("");
  const [uActivo, setUActivo] = useState(true);

  // Rol seleccionado en la matriz
  const [rolSelId, setRolSelId] = useState<number | null>(null);
  const [rCodigo, setRCodigo] = useState("");
  const [rNombre, setRNombre] = useState("");
  const [rDesc, setRDesc] = useState("");
  const [rPermisos, setRPermisos] = useState<string[]>([]);

  const [modalSup, setModalSup] = useState(false);
  const [rolAEliminar, setRolAEliminar] = useState<RolDetalle | null>(null);
  const [eliminandoRol, setEliminandoRol] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "err" | "info"; texto: string } | null>(null);

  const cargarTodo = useCallback(async () => {
    try {
      const [cfg, cat, rs, us, aud] = await Promise.all([
        obtenerConfigSeguridad(),
        listarCatalogoPermisos(),
        listarRoles(),
        listarUsuarios(),
        listarAuditoria({ limite: 50 }),
      ]);
      setConfig(cfg);
      setCatalogo(cat);
      setRoles(rs);
      setUsuarios(us);
      setAuditoria(aud);
      if (rs[0]) {
        setURolId((prev) => prev || rs[0].id);
        setRolSelId((prev) => {
          if (prev !== null) return prev;
          setRCodigo(rs[0].codigo);
          setRNombre(rs[0].nombre);
          setRDesc(rs[0].descripcion);
          setRPermisos(rs[0].permisos);
          return rs[0].id;
        });
      }
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "No se pudieron cargar los datos de seguridad."),
      });
    }
  }, []);

  useEffect(() => {
    void cargarTodo();
  }, [cargarTodo]);

  const gruposPermisos = useMemo(() => {
    const mapa = new Map<string, PermisoInfo[]>();
    for (const p of catalogo) {
      const actual = mapa.get(p.grupo) ?? [];
      actual.push(p);
      mapa.set(p.grupo, actual);
    }
    return Array.from(mapa.entries());
  }, [catalogo]);

  function seleccionarRol(rol: RolDetalle) {
    setRolSelId(rol.id);
    setRCodigo(rol.codigo);
    setRNombre(rol.nombre);
    setRDesc(rol.descripcion);
    setRPermisos([...rol.permisos]);
  }

  function prepararNuevoRol() {
    setRolSelId(null);
    setRCodigo("");
    setRNombre("");
    setRDesc("");
    setRPermisos(["pos.sell"]);
  }

  async function manejarGuardarPoliticas(ev: FormEvent) {
    ev.preventDefault();
    try {
      const guardado = await actualizarConfigSeguridad(config);
      setConfig(guardado);
      setAviso({ tipo: "ok", texto: "Políticas de seguridad guardadas." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al guardar políticas."),
      });
    }
  }

  async function manejarGuardarUsuario(ev: FormEvent) {
    ev.preventDefault();
    if (!enEntornoTauri()) {
      setAviso({ tipo: "info", texto: "El alta y edición de usuarios requiere runtime Tauri." });
      return;
    }
    try {
      await guardarUsuario({
        id: uId,
        nombre: uNombre,
        rol_id: uRolId,
        pin: uPin.trim() ? uPin.trim() : null,
        activo: uActivo,
      });
      setUId(null);
      setUNombre("");
      setUPin("");
      setUActivo(true);
      await cargarTodo();
      setAviso({ tipo: "ok", texto: "Usuario guardado correctamente." });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al guardar usuario."),
      });
    }
  }

  async function manejarGuardarRol(ev: FormEvent) {
    ev.preventDefault();
    if (!enEntornoTauri()) {
      setAviso({ tipo: "info", texto: "La edición de roles requiere runtime Tauri." });
      return;
    }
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
      setAviso({ tipo: "ok", texto: `Rol '${res.nombre}' guardado.` });
    } catch (err) {
      setAviso({
        tipo: "err",
        texto: extraerMensajeError(err, "Error al guardar el rol."),
      });
    }
  }

  async function confirmarEliminarRol() {
    if (!rolAEliminar || !enEntornoTauri()) return;
    setEliminandoRol(true);
    try {
      await eliminarRol(rolAEliminar.id);
      setRolAEliminar(null);
      prepararNuevoRol();
      await cargarTodo();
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

  function alternarPermiso(codigo: string) {
    setRPermisos((prev) =>
      prev.includes(codigo) ? prev.filter((p) => p !== codigo) : [...prev, codigo],
    );
  }

  const rolActual = roles.find((r) => r.id === rolSelId) ?? null;

  return (
    <div className="form-stack">
      <div className="encabezado-pagina">
        <h1>Seguridad, Roles y Auditoría</h1>
        <p>
          Autenticación local con Argon2id, sesiones CSPRNG revocables, matriz de permisos granular
          y autorización rápida de supervisor sin cerrar sesión.
        </p>
      </div>

      {aviso && (
        <div className={`alerta ${aviso.tipo}`} role={aviso.tipo === "err" ? "alert" : "status"}>
          <span>{aviso.texto}</span>
        </div>
      )}

      <div className="tabs" role="tablist" aria-label="Secciones de seguridad">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "politicas"}
          className={`tab-btn ${tab === "politicas" ? "activo" : ""}`}
          onClick={() => setTab("politicas")}
        >
          <KeyRound size={15} aria-hidden="true" />
          <span>Políticas de acceso</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "usuarios"}
          className={`tab-btn ${tab === "usuarios" ? "activo" : ""}`}
          onClick={() => setTab("usuarios")}
        >
          <Users size={15} aria-hidden="true" />
          <span>Usuarios ({usuarios.length})</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "roles"}
          className={`tab-btn ${tab === "roles" ? "activo" : ""}`}
          onClick={() => setTab("roles")}
        >
          <Shield size={15} aria-hidden="true" />
          <span>Roles y permisos ({roles.length})</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "auditoria"}
          className={`tab-btn ${tab === "auditoria" ? "activo" : ""}`}
          onClick={() => setTab("auditoria")}
        >
          <span>Auditoría ({auditoria.length})</span>
        </button>
      </div>

      {tab === "politicas" && (
        <section className="card" aria-label="Políticas de acceso">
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

            <div className="form-grid">
              <div className="campo">
                <label htmlFor="seg-ttl">Duración de sesión (minutos)</label>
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
                <label htmlFor="seg-max-int">Intentos fallidos antes de bloquear</label>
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
                <label htmlFor="seg-bloqueo">Minutos de bloqueo temporal</label>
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
              <button type="submit" className="btn btn-primario">
                Guardar políticas
              </button>
              <button type="button" className="btn" onClick={() => setModalSup(true)}>
                Probar PIN de supervisor
              </button>
            </div>
          </form>
        </section>
      )}

      {tab === "usuarios" && (
        <section className="card form-stack" aria-label="Gestión de usuarios">
          <form onSubmit={(e) => void manejarGuardarUsuario(e)} className="form-grid">
            <div className="campo">
              <label htmlFor="u-nombre">Nombre</label>
              <input
                id="u-nombre"
                type="text"
                maxLength={60}
                value={uNombre}
                onChange={(e) => setUNombre(e.target.value)}
                required
                placeholder="Ej.: Lucía"
              />
            </div>
            <div className="campo">
              <label htmlFor="u-rol">Rol</label>
              <select
                id="u-rol"
                value={uRolId}
                onChange={(e) => setURolId(parsearEnteroNoNegativo(e.target.value) ?? 1)}
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.nombre}
                  </option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="u-pin">
                {uId ? "Nuevo PIN (vacío = conservar)" : "PIN (4–12 dígitos)"}
              </label>
              <input
                id="u-pin"
                type="password"
                inputMode="numeric"
                minLength={4}
                maxLength={12}
                value={uPin}
                onChange={(e) => setUPin(e.target.value)}
                placeholder="••••"
              />
            </div>
            <label className="modulo-check" style={{ alignSelf: "end" }}>
              <input
                type="checkbox"
                checked={uActivo}
                onChange={(e) => setUActivo(e.target.checked)}
              />
              <div>
                <strong>Usuario activo</strong>
              </div>
            </label>
            <div className="acciones-fila">
              <button type="submit" className="btn btn-primario">
                {uId ? "Actualizar usuario" : "Agregar usuario"}
              </button>
              {uId && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setUId(null);
                    setUNombre("");
                    setUPin("");
                    setUActivo(true);
                  }}
                >
                  Cancelar edición
                </button>
              )}
            </div>
          </form>

          <div className="table-wrap" tabIndex={0} role="region" aria-label="Lista de usuarios">
            <table className="data">
              <thead>
                <tr>
                  <th>Usuario</th>
                  <th>Rol</th>
                  <th>PIN</th>
                  <th>Estado</th>
                  <th>Acción</th>
                </tr>
              </thead>
              <tbody>
                {usuarios.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <strong>{u.nombre}</strong>
                    </td>
                    <td>{u.rol_nombre}</td>
                    <td>
                      <span className={`chip ${u.tiene_pin ? "ok" : "warn"}`}>
                        {u.tiene_pin ? "Argon2id" : "Sin PIN"}
                      </span>
                    </td>
                    <td>{u.activo ? "Activo" : "Inactivo"}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setUId(u.id);
                          setUNombre(u.nombre);
                          setURolId(u.rol_id);
                          setUPin("");
                          setUActivo(u.activo);
                        }}
                      >
                        Editar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === "roles" && (
        <section className="card form-stack" aria-label="Roles y matriz de permisos">
          <div className="acciones-fila">
            {roles.map((r) => (
              <button
                key={r.id}
                type="button"
                className={`btn btn-sm ${rolSelId === r.id ? "btn-primario" : ""}`}
                onClick={() => seleccionarRol(r)}
              >
                {r.nombre} ({r.permisos.length})
              </button>
            ))}
            <button type="button" className="btn btn-sm" onClick={prepararNuevoRol}>
              <Plus size={14} aria-hidden="true" />
              <span>Nuevo rol</span>
            </button>
          </div>

          <form onSubmit={(e) => void manejarGuardarRol(e)} className="form-stack">
            <div className="form-grid">
              <div className="campo">
                <label htmlFor="r-codigo">Código interno</label>
                <input
                  id="r-codigo"
                  type="text"
                  spellCheck={false}
                  value={rCodigo}
                  disabled={Boolean(rolActual?.sistema)}
                  onChange={(e) => setRCodigo(e.target.value)}
                  placeholder="encargado_turno"
                  required
                />
              </div>
              <div className="campo">
                <label htmlFor="r-nombre">Nombre visible</label>
                <input
                  id="r-nombre"
                  type="text"
                  value={rNombre}
                  onChange={(e) => setRNombre(e.target.value)}
                  placeholder="Encargado de turno"
                  required
                />
              </div>
            </div>
            <div className="campo">
              <label htmlFor="r-desc">Descripción</label>
              <input
                id="r-desc"
                type="text"
                value={rDesc}
                onChange={(e) => setRDesc(e.target.value)}
                placeholder="Alcance operativo del rol"
              />
            </div>

            <div className="modulos-grid">
              {gruposPermisos.map(([grupo, lista]) => (
                <fieldset key={grupo} className="grupo-permisos">
                  <legend>{grupo}</legend>
                  {lista.map((p) => (
                    <label key={p.codigo} className="check-inline">
                      <input
                        type="checkbox"
                        checked={rPermisos.includes(p.codigo)}
                        onChange={() => alternarPermiso(p.codigo)}
                      />
                      <span>
                        <strong>{p.nombre}</strong>
                        <small>{p.descripcion}</small>
                      </span>
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>

            <div className="acciones-fila">
              <button type="submit" className="btn btn-primario">
                {rolSelId ? "Guardar permisos del rol" : "Crear rol"}
              </button>
              {rolActual && !rolActual.sistema && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => setRolAEliminar(rolActual)}
                >
                  <Trash2 size={15} aria-hidden="true" />
                  <span>Eliminar rol</span>
                </button>
              )}
            </div>
          </form>
        </section>
      )}

      {tab === "auditoria" && (
        <section className="card form-stack" aria-label="Registro de auditoría">
          <form onSubmit={(e) => void manejarFiltrarAuditoria(e)} className="acciones-fila">
            <input
              type="text"
              placeholder="Acción (ej. login, rol_editar)"
              aria-label="Filtrar por acción"
              value={filtroAccion}
              onChange={(e) => setFiltroAccion(e.target.value)}
            />
            <input
              type="text"
              placeholder="Usuario"
              aria-label="Filtrar por usuario"
              value={filtroUsuario}
              onChange={(e) => setFiltroUsuario(e.target.value)}
            />
            <button type="submit" className="btn btn-sm">
              Filtrar
            </button>
          </form>

          <div className="table-wrap" tabIndex={0} role="region" aria-label="Tabla de auditoría">
            <table className="data">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Usuario</th>
                  <th>Rol</th>
                  <th>Acción</th>
                  <th>Detalle</th>
                </tr>
              </thead>
              <tbody>
                {auditoria.map((a) => (
                  <tr key={a.id}>
                    <td className="mono">{a.fecha}</td>
                    <td>{a.usuario_nombre}</td>
                    <td>{a.rol_codigo}</td>
                    <td className="mono">{a.accion}</td>
                    <td>{a.detalle}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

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
        procesando={eliminandoRol}
        onConfirmar={() => void confirmarEliminarRol()}
        onCancelar={() => setRolAEliminar(null)}
      />
    </div>
  );
}
