//! Importación masiva CSV de catálogo y exportación CSV Excel `es-AR` con protección contra inyección de fórmulas.

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::catalogo::sku::{self, ContextoSku};
use crate::core::fecha::{ahora_local_iso, hoy_ar_ymd};
use crate::core::validacion::{validar_ean13, validar_ean8, validar_sku};
use crate::error::ErrorMostrador;
use crate::reportes::pnl;
use crate::seguridad::{self, ContextoSesion};

const BOM_UTF8: &str = "\u{FEFF}";
/// Límite máximo de líneas de datos por importación CSV (anti-DoS memoria/CPU).
pub const MAX_LINEAS_CSV: usize = 10_000;
/// Límite máximo en bytes por documento CSV importado (10 MiB).
pub const MAX_BYTES_CSV: usize = 10 * 1024 * 1024;

/// Error detectado en una fila individual del CSV importado.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ErrorFilaCsv {
    /// Número de línea en el archivo (1-indexed, considerando encabezado en línea 1).
    pub linea: usize,
    /// Descripción del problema en español.
    pub mensaje: String,
}

/// Fila interpretada para vista previa de importación.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FilaCsvPrevia {
    /// Número de línea.
    pub linea: usize,
    /// SKU leído o vacio si se generará automáticamente.
    pub sku: String,
    /// Nombre del producto.
    pub nombre: String,
    /// Categoría.
    pub categoria: String,
    /// Precio en centavos.
    pub precio_centavos: i64,
    /// Costo en centavos.
    pub costo_centavos: i64,
    /// Stock en milésimas.
    pub stock_milli: i64,
    /// Código de barras opcional.
    pub codigo_barras: String,
    /// Estado: `"nueva"`, `"actualizar"`, `"duplicada"` o `"error"`.
    pub estado: String,
}

/// Resumen previo antes de confirmar la importación CSV.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VistaPreviaImportacionCsv {
    /// Delimitador detectado (`";"` o `","`).
    pub delimitador: String,
    /// Total de filas de datos (excluye encabezado y líneas vacías).
    pub total_filas: usize,
    /// Cantidad de filas válidas listas para crear o actualizar.
    pub validas: usize,
    /// Cantidad de filas cuyo SKU ya existe en la base.
    pub duplicadas: usize,
    /// Lista de errores por línea.
    pub errores: Vec<ErrorFilaCsv>,
    /// Muestra de hasta 50 filas para revisión visual.
    pub muestra: Vec<FilaCsvPrevia>,
}

/// Resultado final de la importación transaccional de CSV.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResumenImportacionCsv {
    /// Cantidad de productos creados.
    pub creados: usize,
    /// Cantidad de productos actualizados.
    pub actualizados: usize,
    /// Cantidad de filas omitidas (duplicadas cuando `actualizar_existentes == false` o con error).
    pub omitidos: usize,
    /// Detalle de errores detectados.
    pub errores: Vec<ErrorFilaCsv>,
}

/// Archivo CSV listo para descargar o guardar desde el frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchivoCsvExportado {
    /// Nombre sugerido de archivo `.csv`.
    pub nombre_archivo: String,
    /// Contenido UTF-8 con BOM y separador `;`.
    pub contenido_csv: String,
}

/// Escapa una celda CSV con separador `;` y neutraliza inyección de fórmulas Excel/Calc (`=`, `+`, `-`, `@`, `\t`, `\r`).
///
/// No prefija importes o cantidades numéricas con signo (p. ej. `-450,00` o `-2,5`) para que Excel
/// los conserve como números; sí neutraliza cualquier `+`/`-` seguido de expresiones no numéricas.
#[must_use]
pub fn escapar_celda_csv(valor: &str) -> String {
    let protegido = if let Some(primer) = valor.chars().next() {
        if matches!(primer, '=' | '@' | '\t' | '\r') {
            format!("'{valor}")
        } else if matches!(primer, '+' | '-') {
            let resto = &valor[primer.len_utf8()..];
            let es_numero_localizado = !resto.is_empty()
                && resto.chars().any(|c| c.is_ascii_digit())
                && resto
                    .chars()
                    .all(|c| c.is_ascii_digit() || c == '.' || c == ',');
            if es_numero_localizado {
                valor.to_string()
            } else {
                format!("'{valor}")
            }
        } else {
            valor.to_string()
        }
    } else {
        String::new()
    };
    if protegido.contains([';', '"', '\n', '\r']) {
        format!("\"{}\"", protegido.replace('"', "\"\""))
    } else {
        protegido
    }
}

/// Formatea centavos enteros como decimal con coma argentina (`1234,50`) sin usar flotantes.
#[must_use]
pub fn centavos_a_csv_es(centavos: i64) -> String {
    let neg = centavos < 0;
    let abs = centavos.unsigned_abs();
    let pesos = abs / 100;
    let cents = abs % 100;
    if neg {
        format!("-{pesos},{cents:02}")
    } else {
        format!("{pesos},{cents:02}")
    }
}

/// Formatea milésimas enteras como decimal con coma argentina (`1,500`) sin usar flotantes.
#[must_use]
pub fn milli_a_csv_es(milli: i64) -> String {
    let neg = milli < 0;
    let abs = milli.unsigned_abs();
    let ent = abs / 1000;
    let frac = abs % 1000;
    if frac == 0 {
        if neg {
            format!("-{ent}")
        } else {
            format!("{ent}")
        }
    } else if neg {
        format!("-{ent},{frac:03}")
    } else {
        format!("{ent},{frac:03}")
    }
}

fn detectar_delimitador(linea_header: &str) -> char {
    let punto_coma = linea_header.matches(';').count();
    let coma = linea_header.matches(',').count();
    if punto_coma >= coma && punto_coma > 0 {
        ';'
    } else if coma > 0 {
        ','
    } else {
        ';'
    }
}

fn parsear_linea_csv(linea: &str, delim: char) -> Vec<String> {
    let mut campos = Vec::new();
    let mut actual = String::new();
    let mut en_comillas = false;
    let mut chars = linea.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '"' {
            if en_comillas && chars.peek() == Some(&'"') {
                actual.push('"');
                chars.next();
            } else {
                en_comillas = !en_comillas;
            }
        } else if c == delim && !en_comillas {
            campos.push(actual.trim().to_string());
            actual.clear();
        } else {
            actual.push(c);
        }
    }
    campos.push(actual.trim().to_string());
    campos
}

/// Parsea un importe monetario desde CSV usando el parser oficial `core::dinero::parsear_centavos_es`.
///
/// Acepta `"1.234.567"`, `"1.234,50"`, `"1234,50"`, `"$ 1.234,50"`. Rechaza importes
/// negativos y formatos ambiguos como `"1234.500"` (nunca corrompe 1000×).
fn parsear_centavos_csv(raw: &str) -> Option<i64> {
    let limpio = raw.trim();
    if limpio.is_empty() {
        return Some(0);
    }
    crate::core::dinero::parsear_centavos_es(limpio)
        .ok()
        .map(|c| c.0)
}

/// Parsea una cantidad/stock desde CSV reutilizando `core::dinero::parsear_milesimas`.
/// Admite valores negativos para stock heredado.
fn parsear_milesimas_csv(raw: &str) -> Option<i64> {
    let limpio = raw.trim();
    if limpio.is_empty() {
        return Some(0);
    }
    let (neg, sin_signo) = if let Some(rest) = limpio.strip_prefix('-') {
        (true, rest.trim())
    } else if let Some(rest) = limpio.strip_prefix('+') {
        (false, rest.trim())
    } else {
        (false, limpio)
    };
    let val = crate::core::dinero::parsear_milesimas(sin_signo, true)
        .ok()
        .map(|m| m.0)?;
    Some(if neg { -val } else { val })
}

struct FilaParseada {
    linea: usize,
    sku: String,
    nombre: String,
    categoria: String,
    marca: String,
    codigo_barras: String,
    precio_centavos: i64,
    costo_centavos: i64,
    tiene_costo: bool,
    stock_milli: i64,
    iva_bps: i64,
}

fn mapear_columnas(headers: &[String]) -> HashMap<String, usize> {
    let mut mapa = HashMap::new();
    for (i, h) in headers.iter().enumerate() {
        let k = h
            .trim()
            .trim_start_matches(BOM_UTF8)
            .to_lowercase()
            .replace(['á', 'à'], "a")
            .replace(['é', 'è'], "e")
            .replace(['í', 'ì'], "i")
            .replace(['ó', 'ò'], "o")
            .replace(['ú', 'ù'], "u")
            .replace([' ', '-'], "_");
        let canon = match k.as_str() {
            "sku" | "codigo_interno" => "sku",
            "nombre" | "producto" | "descripcion" => "nombre",
            "categoria" | "rubro" => "categoria",
            "marca" => "marca",
            "codigo_barras" | "cod_barras" | "ean" | "ean13" | "barcode" => "codigo_barras",
            "precio" | "precio_venta" | "pvp" => "precio",
            "costo" | "precio_costo" => "costo",
            "stock" | "cantidad" => "stock",
            "iva" | "alicuota_iva" | "iva_pct" => "iva",
            _ => continue,
        };
        mapa.entry(canon.to_string()).or_insert(i);
    }
    mapa
}

fn obtener_campo<'a>(cols: &'a [String], mapa: &HashMap<String, usize>, clave: &str) -> &'a str {
    mapa.get(clave)
        .and_then(|idx| cols.get(*idx))
        .map(String::as_str)
        .unwrap_or("")
        .trim()
}

fn parsear_documento(
    contenido_csv: &str,
) -> Result<(char, Vec<FilaParseada>, Vec<ErrorFilaCsv>), ErrorMostrador> {
    if contenido_csv.len() > MAX_BYTES_CSV {
        return Err(ErrorMostrador::Validacion(
            "El archivo CSV supera el tamaño máximo permitido (10 MB).".to_string(),
        ));
    }
    let sin_bom = contenido_csv
        .strip_prefix(BOM_UTF8)
        .unwrap_or(contenido_csv);
    let mut lineas = sin_bom.lines().enumerate();
    let Some((_, header_raw)) = lineas.find(|(_, l)| !l.trim().is_empty()) else {
        return Err(ErrorMostrador::Validacion(
            "El archivo CSV está vacío.".to_string(),
        ));
    };
    let delim = detectar_delimitador(header_raw);
    let headers = parsear_linea_csv(header_raw, delim);
    let mapa = mapear_columnas(&headers);
    if !mapa.contains_key("nombre") {
        return Err(ErrorMostrador::Validacion(
            "El encabezado CSV debe incluir al menos la columna 'nombre'.".to_string(),
        ));
    }

    let mut filas = Vec::new();
    let mut errores = Vec::new();
    let mut filas_datos = 0_usize;

    for (idx, linea_raw) in lineas {
        let num_linea = idx + 1;
        if linea_raw.trim().is_empty() {
            continue;
        }
        filas_datos += 1;
        if filas_datos > MAX_LINEAS_CSV {
            return Err(ErrorMostrador::Validacion(format!(
                "El archivo CSV supera el máximo permitido de {MAX_LINEAS_CSV} líneas."
            )));
        }
        let cols = parsear_linea_csv(linea_raw, delim);
        let nombre = obtener_campo(&cols, &mapa, "nombre");
        if nombre.is_empty() {
            errores.push(ErrorFilaCsv {
                linea: num_linea,
                mensaje: "El nombre del producto es obligatorio.".to_string(),
            });
            continue;
        }

        let sku_raw = obtener_campo(&cols, &mapa, "sku");
        let sku = if sku_raw.is_empty() {
            String::new()
        } else {
            match validar_sku(sku_raw) {
                Ok(v) => v,
                Err(e) => {
                    errores.push(ErrorFilaCsv {
                        linea: num_linea,
                        mensaje: e.to_string(),
                    });
                    continue;
                }
            }
        };

        let cb_raw = obtener_campo(&cols, &mapa, "codigo_barras");
        if !cb_raw.is_empty() && cb_raw.bytes().all(|b| b.is_ascii_digit()) {
            if cb_raw.len() == 13 && !cb_raw.starts_with('2') {
                if let Err(e) = validar_ean13(cb_raw) {
                    errores.push(ErrorFilaCsv {
                        linea: num_linea,
                        mensaje: e.to_string(),
                    });
                    continue;
                }
            } else if cb_raw.len() == 8 {
                if let Err(e) = validar_ean8(cb_raw) {
                    errores.push(ErrorFilaCsv {
                        linea: num_linea,
                        mensaje: e.to_string(),
                    });
                    continue;
                }
            }
        }

        let precio_raw = obtener_campo(&cols, &mapa, "precio");
        let Some(precio_centavos) = parsear_centavos_csv(precio_raw).filter(|p| *p >= 0) else {
            errores.push(ErrorFilaCsv {
                linea: num_linea,
                mensaje: format!("Precio inválido: '{precio_raw}'."),
            });
            continue;
        };

        let costo_raw = obtener_campo(&cols, &mapa, "costo");
        let tiene_costo = !costo_raw.is_empty();
        let Some(costo_centavos) = parsear_centavos_csv(costo_raw).filter(|c| *c >= 0) else {
            errores.push(ErrorFilaCsv {
                linea: num_linea,
                mensaje: format!("Costo inválido: '{costo_raw}'."),
            });
            continue;
        };

        let stock_raw = obtener_campo(&cols, &mapa, "stock");
        let Some(stock_milli) = parsear_milesimas_csv(stock_raw) else {
            errores.push(ErrorFilaCsv {
                linea: num_linea,
                mensaje: format!("Stock inválido: '{stock_raw}'."),
            });
            continue;
        };

        let iva_raw = obtener_campo(&cols, &mapa, "iva");
        let iva_bps = if iva_raw.is_empty() {
            2100
        } else {
            match parsear_centavos_csv(iva_raw) {
                Some(v) if (0..=2700).contains(&v) => v,
                _ => {
                    errores.push(ErrorFilaCsv {
                        linea: num_linea,
                        mensaje: format!("Alícuota IVA inválida: '{iva_raw}'."),
                    });
                    continue;
                }
            }
        };

        filas.push(FilaParseada {
            linea: num_linea,
            sku,
            nombre: nombre.to_string(),
            categoria: obtener_campo(&cols, &mapa, "categoria").to_string(),
            marca: obtener_campo(&cols, &mapa, "marca").to_string(),
            codigo_barras: cb_raw.to_string(),
            precio_centavos,
            costo_centavos,
            tiene_costo,
            stock_milli,
            iva_bps,
        });
    }

    Ok((delim, filas, errores))
}

/// Previsualiza la importación CSV sin modificar la base de datos.
pub fn previsualizar_importacion_csv(
    conn: &Connection,
    contenido_csv: &str,
) -> Result<VistaPreviaImportacionCsv, ErrorMostrador> {
    let (delim, filas, errores) = parsear_documento(contenido_csv)?;
    let mut skus_archivo = HashSet::new();
    let mut muestra = Vec::new();
    let mut duplicadas = 0_usize;
    let mut validas = 0_usize;

    for f in &filas {
        let mut estado = "nueva";
        if !f.sku.is_empty() {
            let key = f.sku.to_ascii_uppercase();
            let existe_bd: i64 = conn.query_row(
                "SELECT COUNT(*) FROM productos WHERE UPPER(sku) = UPPER(?1)",
                [&f.sku],
                |r| r.get(0),
            )?;
            if existe_bd > 0 || !skus_archivo.insert(key) {
                estado = "duplicada";
                duplicadas += 1;
            } else {
                validas += 1;
            }
        } else {
            validas += 1;
        }
        if muestra.len() < 50 {
            muestra.push(FilaCsvPrevia {
                linea: f.linea,
                sku: f.sku.clone(),
                nombre: f.nombre.clone(),
                categoria: f.categoria.clone(),
                precio_centavos: f.precio_centavos,
                costo_centavos: f.costo_centavos,
                stock_milli: f.stock_milli,
                codigo_barras: f.codigo_barras.clone(),
                estado: estado.to_string(),
            });
        }
    }

    Ok(VistaPreviaImportacionCsv {
        delimitador: delim.to_string(),
        total_filas: filas.len() + errores.len(),
        validas,
        duplicadas,
        errores,
        muestra,
    })
}

/// Importa productos desde CSV de forma transaccional, generando SKU automático cuando falta.
pub fn importar_productos_csv(
    conn: &mut Connection,
    actor: &ContextoSesion,
    contenido_csv: &str,
    actualizar_existentes: bool,
) -> Result<ResumenImportacionCsv, ErrorMostrador> {
    let (_delim, filas, errores) = parsear_documento(contenido_csv)?;
    let puede_ver_costo = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    if !puede_ver_costo && filas.iter().any(|f| f.tiene_costo) {
        return Err(ErrorMostrador::PermisoDenegado(
            "No tenés permiso para importar o modificar costos desde CSV (requiere catalog.see_cost)."
                .to_string(),
        ));
    }
    let ahora = ahora_local_iso();
    let tx = conn.transaction()?;

    let mut creados = 0_usize;
    let mut actualizados = 0_usize;
    let mut omitidos = errores.len();

    for f in &filas {
        let cat_id: Option<i64> = if f.categoria.trim().is_empty() {
            None
        } else {
            let ex: Option<i64> = tx
                .query_row(
                    "SELECT id FROM categorias WHERE LOWER(nombre) = LOWER(?1)",
                    [f.categoria.trim()],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(id) = ex {
                Some(id)
            } else {
                tx.execute(
                    "INSERT INTO categorias (nombre, color, orden, activa) VALUES (?1, 'a', 99, 1)",
                    [f.categoria.trim()],
                )?;
                Some(tx.last_insert_rowid())
            }
        };

        let iva_id: Option<i64> = tx
            .query_row(
                "SELECT id FROM alicuotas_iva WHERE tasa_bps = ?1 AND activa = 1 LIMIT 1",
                [f.iva_bps],
                |r| r.get(0),
            )
            .optional()?;
        let iva_id_final = match iva_id {
            Some(id) => Some(id),
            None => tx
                .query_row(
                    "SELECT id FROM alicuotas_iva WHERE predeterminada = 1 LIMIT 1",
                    [],
                    |r| r.get(0),
                )
                .optional()?,
        };

        let existente_id: Option<i64> = if !f.sku.is_empty() {
            tx.query_row(
                "SELECT id FROM productos WHERE UPPER(sku) = UPPER(?1)",
                [&f.sku],
                |r| r.get(0),
            )
            .optional()?
        } else {
            None
        };

        if let Some(pid) = existente_id {
            if !actualizar_existentes {
                omitidos += 1;
                continue;
            }
            let (sku_db, costo_ant, precio_ant): (String, i64, i64) = tx.query_row(
                "SELECT sku, costo_centavos, precio_centavos FROM productos WHERE id = ?1",
                [pid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            let costo_final = if puede_ver_costo && f.tiene_costo {
                f.costo_centavos
            } else {
                costo_ant
            };
            tx.execute(
                "UPDATE productos
                 SET nombre = ?1, marca = ?2, categoria_id = COALESCE(?3, categoria_id),
                     alicuota_iva_id = COALESCE(?4, alicuota_iva_id),
                     costo_centavos = ?5, precio_centavos = ?6, actualizado_en = ?7
                 WHERE id = ?8",
                params![
                    f.nombre,
                    f.marca,
                    cat_id,
                    iva_id_final,
                    costo_final,
                    f.precio_centavos,
                    ahora,
                    pid,
                ],
            )?;
            if precio_ant != f.precio_centavos {
                tx.execute(
                    "INSERT INTO historial_precios
                        (fecha, producto_id, sku, producto_nombre, campo, valor_anterior_centavos,
                         valor_nuevo_centavos, origen, motivo, usuario_id, usuario_nombre)
                     VALUES (?1, ?2, ?3, ?4, 'precio', ?5, ?6, 'csv', 'Importación CSV', ?7, ?8)",
                    params![
                        ahora,
                        pid,
                        sku_db,
                        f.nombre,
                        precio_ant,
                        f.precio_centavos,
                        actor.usuario_id,
                        actor.usuario_nombre,
                    ],
                )?;
            }
            if puede_ver_costo && f.tiene_costo && costo_ant != costo_final {
                tx.execute(
                    "INSERT INTO historial_precios
                        (fecha, producto_id, sku, producto_nombre, campo, valor_anterior_centavos,
                         valor_nuevo_centavos, origen, motivo, usuario_id, usuario_nombre)
                     VALUES (?1, ?2, ?3, ?4, 'costo', ?5, ?6, 'csv', 'Importación CSV', ?7, ?8)",
                    params![
                        ahora,
                        pid,
                        sku_db,
                        f.nombre,
                        costo_ant,
                        costo_final,
                        actor.usuario_id,
                        actor.usuario_nombre,
                    ],
                )?;
            }
            if !f.codigo_barras.is_empty() {
                let ya_cb: i64 = tx.query_row(
                    "SELECT COUNT(*) FROM producto_codigos_barras WHERE producto_id = ?1 AND codigo = ?2",
                    params![pid, f.codigo_barras],
                    |r| r.get(0),
                )?;
                if ya_cb == 0 {
                    tx.execute(
                        "INSERT INTO producto_codigos_barras (producto_id, codigo, es_principal, cantidad_bulto_milli)
                         VALUES (?1, ?2, 0, 1000)",
                        params![pid, f.codigo_barras],
                    )?;
                }
            }
            actualizados += 1;
        } else {
            let sku_final = if f.sku.is_empty() {
                sku::asignar_siguiente_sku(
                    &tx,
                    &ContextoSku {
                        categoria_id: cat_id,
                        nombre: Some(f.nombre.clone()),
                        marca: Some(f.marca.clone()),
                        talle: None,
                        color: None,
                        codigo_barras: Some(f.codigo_barras.clone()),
                    },
                    None,
                )?
            } else {
                f.sku.clone()
            };
            let unidad_id: Option<i64> = tx
                .query_row(
                    "SELECT id FROM unidades_medida WHERE codigo = 'u.' LIMIT 1",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            let costo_inicial = if puede_ver_costo { f.costo_centavos } else { 0 };
            tx.execute(
                "INSERT INTO productos
                    (sku, nombre, variante, marca, ubicacion, categoria_id, proveedor_id, unidad_id,
                     alicuota_iva_id, costo_centavos, precio_centavos, stock_milli, stock_min_milli,
                     stock_obj_milli, controla_stock, es_pesable, es_combo, favorito, activo, actualizado_en)
                 VALUES (?1, ?2, '', ?3, '', ?4, NULL, ?5, ?6, ?7, ?8, ?9, 0, 0, 1, 0, 0, 0, 1, ?10)",
                params![
                    sku_final,
                    f.nombre,
                    f.marca,
                    cat_id,
                    unidad_id,
                    iva_id_final,
                    costo_inicial,
                    f.precio_centavos,
                    f.stock_milli,
                    ahora,
                ],
            )?;
            let pid = tx.last_insert_rowid();
            if !f.codigo_barras.is_empty() {
                tx.execute(
                    "INSERT INTO producto_codigos_barras (producto_id, codigo, es_principal, cantidad_bulto_milli)
                     VALUES (?1, ?2, 1, 1000)",
                    params![pid, f.codigo_barras],
                )?;
            }
            if f.stock_milli != 0 {
                tx.execute(
                    "INSERT INTO movimientos_stock
                        (fecha, producto_id, sku, producto_nombre, tipo, delta_milli,
                         stock_resultante_milli, motivo, referencia_id, usuario_id)
                     VALUES (?1, ?2, ?3, ?4, 'alta', ?5, ?5, 'Importación CSV', ?2, ?6)",
                    params![
                        ahora,
                        pid,
                        sku_final,
                        f.nombre,
                        f.stock_milli,
                        actor.usuario_id
                    ],
                )?;
            }
            creados += 1;
        }
    }

    seguridad::registrar_auditoria(
        &tx,
        Some(actor),
        "catalogo_importar_csv",
        "productos",
        None,
        &format!(
            "Importación CSV: creados={creados}, actualizados={actualizados}, omitidos={omitidos}"
        ),
    )?;
    tx.commit()?;

    Ok(ResumenImportacionCsv {
        creados,
        actualizados,
        omitidos,
        errores,
    })
}

/// Exporta reportes operativos a CSV UTF-8 con BOM y `;` compatible con Excel `es-AR`.
pub fn exportar_csv_reporte(
    conn: &Connection,
    actor: &ContextoSesion,
    tipo: &str,
    desde: Option<&str>,
    hasta: Option<&str>,
) -> Result<ArchivoCsvExportado, ErrorMostrador> {
    let hoy = hoy_ar_ymd();
    let ver_costos = !actor.seguridad_activa || actor.tiene_permiso("catalog.see_cost");
    let mut csv = String::from(BOM_UTF8);

    let nombre_archivo = match tipo.trim().to_ascii_lowercase().as_str() {
        "ventas" => {
            csv.push_str(
                "ID;Fecha;Vendedor;Cliente;Subtotal;Descuento;AjustePago;IVA;Total;Estado\r\n",
            );
            let d = desde.map(str::trim).filter(|s| !s.is_empty());
            let h = hasta.map(str::trim).filter(|s| !s.is_empty());
            let mut stmt = conn.prepare(
                "SELECT id, fecha, vendedor_nombre, cliente_nombre, subtotal_centavos,
                        descuento_centavos, ajuste_pago_centavos, iva_centavos, total_centavos, anulada
                 FROM ventas
                 WHERE (?1 IS NULL OR substr(fecha, 1, 10) >= ?1)
                   AND (?2 IS NULL OR substr(fecha, 1, 10) <= ?2)
                 ORDER BY id DESC",
            )?;
            let rows = stmt.query_map(params![d, h], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, i64>(7)?,
                    r.get::<_, i64>(8)?,
                    r.get::<_, i64>(9)? != 0,
                ))
            })?;
            for row in rows {
                let (id, fecha, vend, cli, sub, desc, aj, iva, tot, anulada) = row?;
                csv.push_str(&format!(
                    "{id};{};{};{};{};{};{};{};{};{}\r\n",
                    escapar_celda_csv(&fecha),
                    escapar_celda_csv(&vend),
                    escapar_celda_csv(&cli),
                    centavos_a_csv_es(sub),
                    centavos_a_csv_es(desc),
                    centavos_a_csv_es(aj),
                    centavos_a_csv_es(iva),
                    centavos_a_csv_es(tot),
                    if anulada { "Anulada" } else { "Válida" },
                ));
            }
            format!("ventas_{hoy}.csv")
        }
        "stock" => {
            if ver_costos {
                csv.push_str("SKU;Nombre;Categoría;Marca;Stock;StockMin;Costo;Precio;Activo\r\n");
            } else {
                csv.push_str("SKU;Nombre;Categoría;Marca;Stock;StockMin;Precio;Activo\r\n");
            }
            let mut stmt = conn.prepare(
                "SELECT p.sku, p.nombre, COALESCE(c.nombre, ''), p.marca,
                        p.stock_milli, p.stock_min_milli, p.costo_centavos, p.precio_centavos, p.activo
                 FROM productos p
                 LEFT JOIN categorias c ON c.id = p.categoria_id
                 ORDER BY p.nombre ASC",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, i64>(7)?,
                    r.get::<_, i64>(8)? != 0,
                ))
            })?;
            for row in rows {
                let (sku, nom, cat, marca, stk, smin, costo, precio, act) = row?;
                if ver_costos {
                    csv.push_str(&format!(
                        "{};{};{};{};{};{};{};{};{}\r\n",
                        escapar_celda_csv(&sku),
                        escapar_celda_csv(&nom),
                        escapar_celda_csv(&cat),
                        escapar_celda_csv(&marca),
                        milli_a_csv_es(stk),
                        milli_a_csv_es(smin),
                        centavos_a_csv_es(costo),
                        centavos_a_csv_es(precio),
                        if act { "Sí" } else { "No" },
                    ));
                } else {
                    csv.push_str(&format!(
                        "{};{};{};{};{};{};{};{}\r\n",
                        escapar_celda_csv(&sku),
                        escapar_celda_csv(&nom),
                        escapar_celda_csv(&cat),
                        escapar_celda_csv(&marca),
                        milli_a_csv_es(stk),
                        milli_a_csv_es(smin),
                        centavos_a_csv_es(precio),
                        if act { "Sí" } else { "No" },
                    ));
                }
            }
            format!("stock_{hoy}.csv")
        }
        "clientes" => {
            csv.push_str("ID;Nombre;Documento;CondicionIVA;Teléfono;Email;Saldo;Límite\r\n");
            let mut stmt = conn.prepare(
                "SELECT id, nombre, documento, condicion_iva, telefono, email, saldo_centavos, limite_centavos
                 FROM clientes WHERE activo = 1 ORDER BY nombre ASC",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, i64>(7)?,
                ))
            })?;
            for row in rows {
                let (id, nom, doc, iva, tel, mail, saldo, lim) = row?;
                csv.push_str(&format!(
                    "{id};{};{};{};{};{};{};{}\r\n",
                    escapar_celda_csv(&nom),
                    escapar_celda_csv(&doc),
                    escapar_celda_csv(&iva),
                    escapar_celda_csv(&tel),
                    escapar_celda_csv(&mail),
                    centavos_a_csv_es(saldo),
                    centavos_a_csv_es(lim),
                ));
            }
            format!("clientes_{hoy}.csv")
        }
        "pnl" => {
            let rep = pnl::generar_reporte_pnl(conn, desde.unwrap_or(""), hasta.unwrap_or(""))?;
            csv.push_str("Concepto;Valor\r\n");
            csv.push_str(&format!("Desde;{}\r\n", escapar_celda_csv(&rep.desde)));
            csv.push_str(&format!("Hasta;{}\r\n", escapar_celda_csv(&rep.hasta)));
            csv.push_str(&format!("Cantidad de ventas;{}\r\n", rep.cantidad_ventas));
            csv.push_str(&format!(
                "Ventas brutas;{}\r\n",
                centavos_a_csv_es(rep.ventas_brutas_centavos)
            ));
            csv.push_str(&format!(
                "Devoluciones;{}\r\n",
                centavos_a_csv_es(rep.devoluciones_centavos)
            ));
            csv.push_str(&format!(
                "Ventas netas;{}\r\n",
                centavos_a_csv_es(rep.ventas_netas_centavos)
            ));
            csv.push_str(&format!(
                "CMV neto;{}\r\n",
                centavos_a_csv_es(rep.cmv_neto_centavos)
            ));
            csv.push_str(&format!(
                "Utilidad bruta;{}\r\n",
                centavos_a_csv_es(rep.utilidad_bruta_centavos)
            ));
            csv.push_str(&format!(
                "Gastos operativos;{}\r\n",
                centavos_a_csv_es(rep.gastos_operativos_centavos)
            ));
            csv.push_str(&format!(
                "Resultado neto;{}\r\n",
                centavos_a_csv_es(rep.resultado_neto_centavos)
            ));
            csv.push_str(&format!(
                "Inventario a costo;{}\r\n",
                centavos_a_csv_es(rep.inventario_costo_centavos)
            ));
            csv.push_str(&format!(
                "Inventario a venta;{}\r\n",
                centavos_a_csv_es(rep.inventario_venta_centavos)
            ));
            format!("resultados_pnl_{hoy}.csv")
        }
        otro => {
            return Err(ErrorMostrador::Validacion(format!(
                "Tipo de exportación CSV inválido: '{otro}' (use ventas, stock, clientes o pnl)."
            )));
        }
    };

    Ok(ArchivoCsvExportado {
        nombre_archivo,
        contenido_csv: csv,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parsea_importes_csv_con_miles_y_sin_corrupcion_1000x() {
        assert_eq!(parsear_centavos_csv("1.234.567"), Some(123_456_700));
        assert_eq!(parsear_centavos_csv("1.234,50"), Some(123_450));
        assert_eq!(parsear_centavos_csv("$ 1.234,50"), Some(123_450));
        // Nunca debe multiplicar por 1000x: formato ambiguo de 3 dígitos tras punto se rechaza.
        assert_eq!(parsear_centavos_csv("1234.500"), None);
        // Negativos rechazados en precios/costos.
        assert_eq!(parsear_centavos_csv("-150,00"), None);

        // Cantidades/stock sí aceptan 3 decimales y negativos heredados.
        assert_eq!(parsear_milesimas_csv("1234.500"), Some(1_234_500));
        assert_eq!(parsear_milesimas_csv("-2,5"), Some(-2_500));
        assert_eq!(parsear_milesimas_csv("1.234,5"), Some(1_234_500));
    }

    #[test]
    fn escapar_celda_csv_preserva_numeros_negativos_y_neutraliza_formulas() {
        assert_eq!(escapar_celda_csv("-450,00"), "-450,00");
        assert_eq!(escapar_celda_csv("-1.234,50"), "-1.234,50");
        assert_eq!(escapar_celda_csv("-2,5"), "-2,5");
        assert_eq!(escapar_celda_csv("+10,00"), "+10,00");
        assert_eq!(escapar_celda_csv("=1+1"), "'=1+1");
        assert_eq!(escapar_celda_csv("-1+1"), "'-1+1");
        assert_eq!(
            escapar_celda_csv("+cmd|' /C calc'!A0"),
            "'+cmd|' /C calc'!A0"
        );
        assert_eq!(escapar_celda_csv("@SUM(A1)"), "'@SUM(A1)");
        assert_eq!(escapar_celda_csv("-"), "'-");
    }

    #[test]
    fn importar_csv_exige_see_cost_registra_historial_y_limita_lineas() -> Result<(), ErrorMostrador>
    {
        let bd = crate::db::BaseDatos::en_memoria()?;
        bd.con_conexion(|conn| {
            let admin = seguridad::resolver_sesion(conn, None)?;
            // 1. Crear producto base con costo 1000 y precio 2000.
            let csv_alta = "sku;nombre;precio;costo;stock\nCSV-H1;Yerba Test;20,00;10,00;5\n";
            let r1 = importar_productos_csv(conn, &admin, csv_alta, true)?;
            assert_eq!(r1.creados, 1);

            // 2. Usuario con seguridad activa SIN catalog.see_cost no puede importar costos.
            let sin_costo = ContextoSesion {
                usuario_id: admin.usuario_id,
                usuario_nombre: "Editor Sin Costo".to_string(),
                rol_codigo: "encargado".to_string(),
                rol_nombre: "Encargado".to_string(),
                permisos: vec!["catalog.edit".to_string()],
                seguridad_activa: true,
            };
            assert!(matches!(
                importar_productos_csv(
                    conn,
                    &sin_costo,
                    "sku;nombre;precio;costo\nCSV-H1;Yerba Test;25,00;15,00\n",
                    true
                ),
                Err(ErrorMostrador::PermisoDenegado(_))
            ));

            // 3. Sin columna costo (o vacía) actualiza solo precio, preserva costo y deja historial.
            let r2 = importar_productos_csv(
                conn,
                &sin_costo,
                "sku;nombre;precio\nCSV-H1;Yerba Test;25,00\n",
                true,
            )?;
            assert_eq!(r2.actualizados, 1);
            let (costo_bd, precio_bd): (i64, i64) = conn.query_row(
                "SELECT costo_centavos, precio_centavos FROM productos WHERE sku = 'CSV-H1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            assert_eq!(costo_bd, 1_000);
            assert_eq!(precio_bd, 2_500);
            let hist_precio: i64 = conn.query_row(
                "SELECT COUNT(*) FROM historial_precios WHERE sku = 'CSV-H1' AND campo = 'precio' AND origen = 'csv'",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(hist_precio, 1);

            // 4. Exceder MAX_LINEAS_CSV se rechaza antes de mutar la base.
            let mut csv_grande = String::from("nombre;precio\n");
            for i in 0..=MAX_LINEAS_CSV {
                csv_grande.push_str(&format!("Prod {i};10,00\n"));
            }
            assert!(importar_productos_csv(conn, &admin, &csv_grande, false).is_err());
            Ok(())
        })
    }
}
