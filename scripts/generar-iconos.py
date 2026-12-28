"""Generador determinista de iconos PNG e ICO para Mostrador (Tauri v2).

No requiere dependencias externas (usa solo la biblioteca estándar de Python).
Dibuja el isotipo geométrico de Mostrador (Cobalto #1D4ED8, Celeste #60A5FA,
Grafito #0F172A) con antialiasing 2x y exporta:
- src-tauri/icons/32x32.png
- src-tauri/icons/128x128.png
- src-tauri/icons/128x128@2x.png
- src-tauri/icons/icon.png (512x512)
- src-tauri/icons/icon.ico (multi-resolución 16, 32, 48, 256)
- public/favicon.svg (copia exacta de assets/logo-mostrador.svg)
"""

from __future__ import annotations

import shutil
import struct
import zlib
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
DIR_ICONOS = RAIZ / "src-tauri" / "icons"
SVG_ORIGEN = RAIZ / "assets" / "logo-mostrador.svg"
FAVICON_DESTINO = RAIZ / "public" / "favicon.svg"

# Paleta oficial Mostrador · ArgenPOS Lite
GRAFITO = (15, 23, 42, 255)      # #0F172A
PIZARRA = (30, 41, 59, 255)      # #1E293B
COBALTO = (29, 78, 216, 255)     # #1D4ED8
CELESTE = (96, 165, 250, 255)    # #60A5FA
BLANCO = (248, 250, 252, 255)    # #F8FAFC
RANURA = (15, 23, 42, 160)


def mezclar(dst: tuple[int, int, int, int], src: tuple[int, int, int, int]) -> tuple[int, int, int, int]:
    sa = src[3] / 255.0
    da = dst[3] / 255.0
    oa = sa + da * (1.0 - sa)
    if oa <= 0.0:
        return (0, 0, 0, 0)
    r = int((src[0] * sa + dst[0] * da * (1.0 - sa)) / oa)
    g = int((src[1] * sa + dst[1] * da * (1.0 - sa)) / oa)
    b = int((src[2] * sa + dst[2] * da * (1.0 - sa)) / oa)
    return (r, g, b, int(oa * 255.0))


def dentro_rect_redondeado(px: float, py: float, x: float, y: float, w: float, h: float, r: float) -> bool:
    if px < x or px > x + w or py < y or py > y + h:
        return False
    cx = min(max(px, x + r), x + w - r)
    cy = min(max(py, y + r), y + h - r)
    dx = px - cx
    dy = py - cy
    return dx * dx + dy * dy <= r * r


def color_muestra(u: float, v: float) -> tuple[int, int, int, int]:
    """Evalúa el color del logo en coordenadas normalizadas [0, 512]."""
    c = (0, 0, 0, 0)
    if dentro_rect_redondeado(u, v, 24, 24, 464, 464, 108):
        c = GRAFITO
    # Borde sutil interior
    if dentro_rect_redondeado(u, v, 40, 40, 432, 432, 92) and not dentro_rect_redondeado(u, v, 50, 50, 412, 412, 82):
        c = mezclar(c, (29, 78, 216, 140))
    # Base del mostrador
    if dentro_rect_redondeado(u, v, 108, 292, 296, 96, 22):
        c = mezclar(c, COBALTO)
    # Ranura de ticket
    if dentro_rect_redondeado(u, v, 148, 328, 136, 24, 12):
        c = mezclar(c, RANURA)
    # Indicador circular celeste
    dx = u - 348.0
    dy = v - 340.0
    if dx * dx + dy * dy <= 16.0 * 16.0:
        c = mezclar(c, CELESTE)
    # Marco de pantalla
    if dentro_rect_redondeado(u, v, 124, 120, 264, 156, 26):
        c = mezclar(c, CELESTE)
    if dentro_rect_redondeado(u, v, 134, 130, 244, 136, 18):
        c = mezclar(c, PIZARRA)
    # Barras de código / lectura
    if dentro_rect_redondeado(u, v, 172, 164, 16, 68, 8):
        c = mezclar(c, BLANCO)
    if dentro_rect_redondeado(u, v, 206, 164, 32, 68, 8):
        c = mezclar(c, CELESTE)
    if dentro_rect_redondeado(u, v, 256, 164, 16, 68, 8):
        c = mezclar(c, BLANCO)
    if dentro_rect_redondeado(u, v, 290, 164, 50, 68, 8):
        c = mezclar(c, CELESTE)
    return c


def renderizar_rgba(tam: int) -> bytes:
    """Renderiza el icono RGBA con supersampling 2x2 para bordes nítidos."""
    buf = bytearray(tam * tam * 4)
    escala = 512.0 / tam
    desp = (0.25, 0.75)
    idx = 0
    for y in range(tam):
        for x in range(tam):
            tr = tg = tb = ta = 0
            for oy in desp:
                for ox in desp:
                    r, g, b, a = color_muestra((x + ox) * escala, (y + oy) * escala)
                    tr += r * a
                    tg += g * a
                    tb += b * a
                    ta += a
            if ta > 0:
                buf[idx] = tr // ta
                buf[idx + 1] = tg // ta
                buf[idx + 2] = tb // ta
                buf[idx + 3] = ta // 4
            idx += 4
    return bytes(buf)


def chunk_png(tipo: bytes, datos: bytes) -> bytes:
    crc = zlib.crc32(tipo + datos) & 0xFFFFFFFF
    return struct.pack(">I", len(datos)) + tipo + datos + struct.pack(">I", crc)


def guardar_png(ruta: Path, tam: int) -> bytes:
    rgba = renderizar_rgba(tam)
    crudo = bytearray()
    stride = tam * 4
    for y in range(tam):
        crudo.append(0)  # filtro None
        inicio = y * stride
        crudo.extend(rgba[inicio:inicio + stride])
    ihdr = struct.pack(">IIBBBBB", tam, tam, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk_png(b"IHDR", ihdr)
    png += chunk_png(b"IDAT", zlib.compress(bytes(crudo), level=9))
    png += chunk_png(b"IEND", b"")
    ruta.write_bytes(png)
    return png


def guardar_ico(ruta: Path, imagenes: list[tuple[int, bytes]]) -> None:
    cabecera = struct.pack("<HHH", 0, 1, len(imagenes))
    entradas = bytearray()
    datos = bytearray()
    offset = 6 + 16 * len(imagenes)
    for tam, png in imagenes:
        dim = 0 if tam >= 256 else tam
        entradas.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(png), offset))
        datos.extend(png)
        offset += len(png)
    ruta.write_bytes(cabecera + bytes(entradas) + bytes(datos))


def main() -> None:
    DIR_ICONOS.mkdir(parents=True, exist_ok=True)
    FAVICON_DESTINO.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(SVG_ORIGEN, FAVICON_DESTINO)

    png_16 = renderizar_png_memoria(16)
    png_32 = guardar_png(DIR_ICONOS / "32x32.png", 32)
    png_48 = renderizar_png_memoria(48)
    guardar_png(DIR_ICONOS / "128x128.png", 128)
    png_256 = guardar_png(DIR_ICONOS / "128x128@2x.png", 256)
    guardar_png(DIR_ICONOS / "icon.png", 512)
    guardar_ico(DIR_ICONOS / "icon.ico", [(16, png_16), (32, png_32), (48, png_48), (256, png_256)])
    print("Iconos generados correctamente en src-tauri/icons/ y public/favicon.svg")


def renderizar_png_memoria(tam: int) -> bytes:
    rgba = renderizar_rgba(tam)
    crudo = bytearray()
    stride = tam * 4
    for y in range(tam):
        crudo.append(0)
        inicio = y * stride
        crudo.extend(rgba[inicio:inicio + stride])
    ihdr = struct.pack(">IIBBBBB", tam, tam, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk_png(b"IHDR", ihdr)
    png += chunk_png(b"IDAT", zlib.compress(bytes(crudo), level=9))
    png += chunk_png(b"IEND", b"")
    return png


if __name__ == "__main__":
    main()
