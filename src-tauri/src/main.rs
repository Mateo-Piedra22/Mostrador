//! Punto de entrada del ejecutable nativo Mostrador (ArgenPOS Lite Local).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    mostrador_lib::run()
}
