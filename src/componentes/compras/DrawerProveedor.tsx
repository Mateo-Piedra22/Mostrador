import { useEffect, useState, type FormEvent } from "react";
import { AvisoEnLinea } from "../ui/AvisoEnLinea";
import { BadgeEstado } from "../ui/BadgeEstado";
import { Drawer } from "../ui/Drawer";
import { guardarProveedor, type Proveedor } from "../../lib/catalogo";
import { formatearCentavosEs } from "../../lib/dinero";
import { extraerMensajeError } from "../../lib/ipc";
import { emitirDatosActualizados } from "../../lib/navegacion";
import { formatearCuitEnVivo, validarCuitArgentino, validarEmail } from "../../lib/validacion";

export function DrawerProveedor({
  abierto,
  proveedorInicial,
  onGuardado,
  onCerrar,
}: {
  abierto: boolean;
  proveedorInicial: Proveedor | null;
  onGuardado: (mensaje: string) => Promise<void>;
  onCerrar: () => void;
}) {
  const [nombre, setNombre] = useState("");
  const [cuit, setCuit] = useState("");
  const [tel, setTel] = useState("");
  const [email, setEmail] = useState("");
  const [dir, setDir] = useState("");
  const [nota, setNota] = useState("");
  const [activo, setActivo] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    setError(null);
    setNombre(proveedorInicial?.nombre ?? "");
    setCuit(proveedorInicial?.cuit ?? "");
    setTel(proveedorInicial?.telefono ?? "");
    setEmail(proveedorInicial?.email ?? "");
    setDir(proveedorInicial?.direccion ?? "");
    setNota(proveedorInicial?.nota ?? "");
    setActivo(proveedorInicial?.activo ?? true);
  }, [abierto, proveedorInicial]);

  async function manejarSubmit(ev: FormEvent) {
    ev.preventDefault();
    if (guardando) return;
    setError(null);
    if (!nombre.trim()) {
      setError("Ingresá la razón social o nombre del proveedor.");
      return;
    }
    const cuitTrim = cuit.trim();
    if (cuitTrim && !validarCuitArgentino(cuitTrim)) {
      setError("El CUIT ingresado no es válido (Módulo 11).");
      return;
    }
    const emailTrim = email.trim();
    if (emailTrim && !validarEmail(emailTrim)) {
      setError("El correo electrónico del proveedor no es válido.");
      return;
    }
    setGuardando(true);
    try {
      await guardarProveedor({
        id: proveedorInicial?.id ?? 0,
        nombre: nombre.trim(),
        cuit: cuitTrim ? (validarCuitArgentino(cuitTrim) ?? cuitTrim) : "",
        telefono: tel,
        email: emailTrim,
        direccion: dir,
        nota,
        saldo_centavos: proveedorInicial?.saldo_centavos ?? 0,
        activo,
      });
      onCerrar();
      emitirDatosActualizados();
      await onGuardado(proveedorInicial ? "Proveedor actualizado." : "Proveedor guardado.");
    } catch (err) {
      setError(extraerMensajeError(err, "No se pudo guardar el proveedor."));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Drawer
      abierto={abierto}
      lado="derecha"
      titulo={proveedorInicial ? `Editar proveedor #${proveedorInicial.id}` : "Nuevo proveedor"}
      onCerrar={onCerrar}
    >
      <form className="form-stack" onSubmit={(e) => void manejarSubmit(e)}>
        {error && <AvisoEnLinea tono="err">{error}</AvisoEnLinea>}

        {proveedorInicial && (
          <div className="drawer-acciones-split">
            <span className="texto-suave">Saldo actual en cuenta corriente</span>
            <BadgeEstado tono={proveedorInicial.saldo_centavos > 0 ? "err" : "ok"}>
              <span className="mono">
                {formatearCentavosEs(proveedorInicial.saldo_centavos)}
              </span>
            </BadgeEstado>
          </div>
        )}

        <div className="drawer-seccion">
          <h3 className="drawer-seccion-titulo">Identidad</h3>
          <div className="form-grid-2">
            <div className="campo">
              <label htmlFor="prov-nombre">Razón social / nombre</label>
              <input
                id="prov-nombre"
                type="text"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                required
              />
            </div>
            <div className="campo">
              <label htmlFor="prov-cuit">CUIT (opcional)</label>
              <input
                id="prov-cuit"
                type="text"
                className="mono"
                spellCheck={false}
                value={cuit}
                onChange={(e) => setCuit(formatearCuitEnVivo(e.target.value))}
              />
            </div>
          </div>
        </div>

        <div className="drawer-seccion">
          <h3 className="drawer-seccion-titulo">Contacto</h3>
          <div className="form-grid-2">
            <div className="campo">
              <label htmlFor="prov-tel">Teléfono</label>
              <input id="prov-tel" type="text" value={tel} onChange={(e) => setTel(e.target.value)} />
            </div>
            <div className="campo">
              <label htmlFor="prov-email">Email</label>
              <input
                id="prov-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </div>
          <div className="campo">
            <label htmlFor="prov-dir">Dirección</label>
            <input id="prov-dir" type="text" value={dir} onChange={(e) => setDir(e.target.value)} />
          </div>
        </div>

        <div className="drawer-seccion">
          <h3 className="drawer-seccion-titulo">Estado y notas</h3>
          <div className="campo">
            <label htmlFor="prov-nota">Nota interna</label>
            <textarea
              id="prov-nota"
              rows={2}
              value={nota}
              onChange={(e) => setNota(e.target.value)}
            />
          </div>
          <label className="check-inline">
            <input
              type="checkbox"
              checked={activo}
              onChange={(e) => setActivo(e.target.checked)}
            />
            <span>Proveedor activo</span>
          </label>
        </div>

        <div className="drawer-footer">
          <button type="button" className="btn" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primario" disabled={guardando}>
            {guardando ? "Guardando…" : proveedorInicial ? "Guardar cambios" : "Crear proveedor"}
          </button>
        </div>
      </form>
    </Drawer>
  );
}
