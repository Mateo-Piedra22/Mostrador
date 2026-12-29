//! Restauracion segura de respaldos cifrados y empaquetado de imagenes (WebP).

use super::*;

/// Restaura imágenes `.webp` empaquetadas en un respaldo validando rutas y tamaño.
pub fn restaurar_imagenes_zip(
    dir_datos: &Path,
    nombre_respaldo: &str,
) -> Result<usize, ErrorMostrador> {
    restaurar_imagenes_zip_con_passphrase(dir_datos, nombre_respaldo, None)
}

/// Igual que [`restaurar_imagenes_zip`], descifrando si el ZIP fue cifrado con [`PassphrasePortable`](crate::reportes::cifrado_respaldo).
pub fn restaurar_imagenes_zip_con_passphrase(
    dir_datos: &Path,
    nombre_respaldo: &str,
    passphrase: Option<&str>,
) -> Result<usize, ErrorMostrador> {
    const MAX_ARCHIVOS_ZIP: usize = 20_000;
    const MAX_BYTES_POR_ARCHIVO: u64 = 10 * 1024 * 1024;
    const MAX_BYTES_TOTALES: u64 = 256 * 1024 * 1024;

    let seguro = sanitizar_nombre_respaldo(nombre_respaldo)?;
    let base = seguro
        .strip_suffix(".sqlite.gz")
        .or_else(|| seguro.strip_suffix(".sqlite"))
        .unwrap_or(&seguro);
    let ruta_zip = dir_datos
        .join("respaldos")
        .join(format!("{base}.imagenes.zip"));
    if !ruta_zip.exists() {
        return Ok(0);
    }

    let bytes_zip = fs::read(&ruta_zip)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo abrir zip de imágenes: {e}")))?;
    let origen: Box<dyn LecturaSeek> = if cifrado_respaldo::es_respaldo_cifrado(&bytes_zip) {
        let plano = cifrado_respaldo::descifrar_respaldo(&bytes_zip, passphrase)?;
        Box::new(Cursor::new(plano))
    } else {
        Box::new(Cursor::new(bytes_zip))
    };
    let mut archive = zip::ZipArchive::new(origen)
        .map_err(|e| ErrorMostrador::Validacion(format!("Zip de imágenes inválido: {e}")))?;
    if archive.len() > MAX_ARCHIVOS_ZIP {
        return Err(ErrorMostrador::Validacion(
            "El archivo de imágenes excede el límite máximo de entradas.".to_string(),
        ));
    }

    let dir_img = dir_datos.join("imagenes");
    fs::create_dir_all(&dir_img)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo crear carpeta de imágenes: {e}")))?;
    let dir_canon = fs::canonicalize(&dir_img)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo resolver carpeta de imágenes: {e}")))?;

    let mut total_escrito = 0_u64;
    let mut restauradas = 0_usize;
    for i in 0..archive.len() {
        let entrada = archive
            .by_index(i)
            .map_err(|e| ErrorMostrador::Validacion(format!("Entrada zip inválida: {e}")))?;
        if entrada.is_dir() {
            continue;
        }
        let Some(rel_segura) = entrada.enclosed_name() else {
            return Err(ErrorMostrador::Validacion(
                "El respaldo de imágenes contiene rutas inseguras (zip-slip bloqueado)."
                    .to_string(),
            ));
        };
        if rel_segura.components().count() != 1 {
            return Err(ErrorMostrador::Validacion(
                "El respaldo de imágenes contiene subdirectorios no permitidos.".to_string(),
            ));
        }
        let nombre = rel_segura.to_string_lossy().to_string();
        if !nombre.ends_with(".webp") {
            return Err(ErrorMostrador::Validacion(format!(
                "Archivo no permitido en respaldo de imágenes: '{nombre}'."
            )));
        }
        if entrada.size() > MAX_BYTES_POR_ARCHIVO {
            return Err(ErrorMostrador::Validacion(format!(
                "La imagen '{nombre}' supera el límite permitido (10 MB)."
            )));
        }
        let destino = dir_canon.join(&nombre);
        let mut lector = entrada.take(MAX_BYTES_POR_ARCHIVO + 1);
        let mut buf = Vec::new();
        lector
            .read_to_end(&mut buf)
            .map_err(|e| ErrorMostrador::Io(format!("Error extrayendo imagen '{nombre}': {e}")))?;
        let tam = u64::try_from(buf.len()).unwrap_or(MAX_BYTES_POR_ARCHIVO + 1);
        if tam > MAX_BYTES_POR_ARCHIVO {
            return Err(ErrorMostrador::Validacion(format!(
                "La imagen '{nombre}' excede el tamaño máximo al descomprimir."
            )));
        }
        total_escrito = total_escrito.saturating_add(tam);
        if total_escrito > MAX_BYTES_TOTALES {
            return Err(ErrorMostrador::Validacion(
                "El respaldo de imágenes excede el tamaño total máximo (256 MB).".to_string(),
            ));
        }
        fs::write(&destino, &buf)
            .map_err(|e| error_io_respaldo(&format!("Error guardando imagen '{nombre}'"), &e))?;
        restauradas += 1;
    }
    Ok(restauradas)
}

pub(super) fn empaquetar_imagenes_zip(
    dir_datos: &Path,
    ruta_zip: &Path,
) -> Result<bool, ErrorMostrador> {
    let dir_img = dir_datos.join("imagenes");
    if !dir_img.exists() {
        return Ok(false);
    }
    let entries = fs::read_dir(&dir_img)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo leer carpeta de imágenes: {e}")))?;
    let mut archivos = Vec::new();
    for entry_res in entries {
        let entry = entry_res.map_err(|e| {
            ErrorMostrador::Io(format!(
                "No se pudo leer entrada de carpeta de imágenes: {e}"
            ))
        })?;
        let p = entry.path();
        if p.is_file()
            && p.extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("webp"))
        {
            archivos.push(p);
        }
    }
    if archivos.is_empty() {
        return Ok(false);
    }

    let file = File::create(ruta_zip)
        .map_err(|e| error_io_respaldo("No se pudo crear zip de imágenes", &e))?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let mut buf = Vec::new();
    for path in archivos {
        let name = path
            .file_name()
            .ok_or_else(|| {
                ErrorMostrador::Io(format!(
                    "No se pudo obtener el nombre de archivo de '{}'.",
                    path.display()
                ))
            })?
            .to_string_lossy()
            .to_string();
        zip.start_file(&name, opts)
            .map_err(|e| ErrorMostrador::Io(format!("Error agregando '{name}' al zip: {e}")))?;
        buf.clear();
        let mut f = File::open(&path)
            .map_err(|e| ErrorMostrador::Io(format!("Error leyendo imagen '{name}': {e}")))?;
        f.read_to_end(&mut buf)
            .map_err(|e| ErrorMostrador::Io(format!("Error leyendo bytes de '{name}': {e}")))?;
        zip.write_all(&buf)
            .map_err(|e| error_io_respaldo(&format!("Error escribiendo '{name}' en zip"), &e))?;
    }
    zip.finish()
        .map_err(|e| ErrorMostrador::Io(format!("Error finalizando zip de imágenes: {e}")))?;
    Ok(true)
}

/// Valida el nombre de un archivo de respaldo evitando *path traversal* (`../`, `\`, `:`).
pub fn sanitizar_nombre_respaldo(nombre: &str) -> Result<String, ErrorMostrador> {
    let limpio = nombre.trim();
    if limpio.is_empty()
        || limpio.contains(['/', '\\', ':'])
        || limpio.contains("..")
        || Path::new(limpio).file_name().and_then(|s| s.to_str()) != Some(limpio)
        || (!limpio.ends_with(".sqlite.gz") && !limpio.ends_with(".sqlite"))
    {
        return Err(ErrorMostrador::Validacion(
            "Nombre de archivo de respaldo inválido.".to_string(),
        ));
    }
    Ok(limpio.to_string())
}

/// Descomprime (si corresponde) con límite anti gzip-bomb y verifica integridad hacia una ruta temporal.
pub fn preparar_archivo_restauracion_con_limite(
    dir_datos: &Path,
    nombre_archivo: &str,
    max_bytes: u64,
) -> Result<PathBuf, ErrorMostrador> {
    preparar_archivo_restauracion_con_limite_y_passphrase(
        dir_datos,
        nombre_archivo,
        max_bytes,
        None,
    )
}

/// Igual que [`preparar_archivo_restauracion_con_limite`], descifrando respaldos cifrados (M10).
pub fn preparar_archivo_restauracion_con_limite_y_passphrase(
    dir_datos: &Path,
    nombre_archivo: &str,
    max_bytes: u64,
    passphrase: Option<&str>,
) -> Result<PathBuf, ErrorMostrador> {
    let seguro = sanitizar_nombre_respaldo(nombre_archivo)?;
    let ruta_origen = dir_datos.join("respaldos").join(&seguro);
    if !ruta_origen.exists() {
        return Err(ErrorMostrador::NoEncontrado(format!("Respaldo '{seguro}'")));
    }

    let ruta_temp = dir_datos
        .join("respaldos")
        .join(format!("restore_tmp_{}.sqlite", sello_unico()));

    let bytes_archivo = fs::read(&ruta_origen)
        .map_err(|e| ErrorMostrador::Io(format!("No se pudo abrir respaldo: {e}")))?;
    let contenido_plano: Option<Vec<u8>> = if cifrado_respaldo::es_respaldo_cifrado(&bytes_archivo)
    {
        Some(cifrado_respaldo::descifrar_respaldo(
            &bytes_archivo,
            passphrase,
        )?)
    } else {
        None
    };

    if seguro.ends_with(".sqlite.gz") {
        let res = (|| -> Result<(), ErrorMostrador> {
            let lector_base: Box<dyn Read> =
                match contenido_plano {
                    Some(plano) => Box::new(Cursor::new(plano)),
                    None => Box::new(File::open(&ruta_origen).map_err(|e| {
                        ErrorMostrador::Io(format!("No se pudo abrir respaldo: {e}"))
                    })?),
                };
            let decoder = GzDecoder::new(lector_base);
            let mut lector = decoder.take(max_bytes.saturating_add(1));
            let mut salida = File::create(&ruta_temp)
                .map_err(|e| ErrorMostrador::Io(format!("No se pudo crear temporal: {e}")))?;
            let bytes = io::copy(&mut lector, &mut salida)
                .map_err(|e| ErrorMostrador::Io(format!("Error descomprimiendo respaldo: {e}")))?;
            if bytes > max_bytes {
                return Err(ErrorMostrador::Validacion(
                    "El respaldo comprimido excede el tamaño máximo permitido (posible archivo corrupto o bomba gzip)."
                        .to_string(),
                ));
            }
            salida
                .flush()
                .map_err(|e| ErrorMostrador::Io(format!("Error vaciando archivo temporal: {e}")))?;
            Ok(())
        })();
        if let Err(err) = res {
            if ruta_temp.exists() {
                if let Err(rm_err) = fs::remove_file(&ruta_temp) {
                    eprintln!("No se pudo limpiar temporal de restauración: {rm_err}");
                }
            }
            return Err(err);
        }
    } else {
        match contenido_plano {
            Some(plano) => {
                fs::write(&ruta_temp, plano).map_err(|e| {
                    ErrorMostrador::Io(format!("No se pudo escribir respaldo: {e}"))
                })?;
            }
            None => {
                fs::copy(&ruta_origen, &ruta_temp)
                    .map_err(|e| ErrorMostrador::Io(format!("No se pudo copiar respaldo: {e}")))?;
            }
        }
    }

    if let Err(err) = verificar_integridad_sqlite(&ruta_temp) {
        if let Err(rm_err) = fs::remove_file(&ruta_temp) {
            eprintln!("No se pudo limpiar respaldo corrupto temporal: {rm_err}");
        }
        return Err(err);
    }

    Ok(ruta_temp)
}

/// Descomprime (si corresponde) con tope de 512 MiB y verifica integridad de un respaldo.
pub fn preparar_archivo_restauracion(
    dir_datos: &Path,
    nombre_archivo: &str,
) -> Result<PathBuf, ErrorMostrador> {
    preparar_archivo_restauracion_con_limite_y_passphrase(
        dir_datos,
        nombre_archivo,
        MAX_BYTES_RESTAURACION,
        None,
    )
}

/// Igual que [`preparar_archivo_restauracion`] con contraseña portable opcional (M10).
pub fn preparar_archivo_restauracion_con_passphrase(
    dir_datos: &Path,
    nombre_archivo: &str,
    passphrase: Option<&str>,
) -> Result<PathBuf, ErrorMostrador> {
    preparar_archivo_restauracion_con_limite_y_passphrase(
        dir_datos,
        nombre_archivo,
        MAX_BYTES_RESTAURACION,
        passphrase,
    )
}
