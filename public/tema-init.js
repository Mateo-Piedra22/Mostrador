/* global document, window */
/* Inicialización anti-parpadeo de tema, paleta y densidad antes del primer paint (CSP script-src 'self'). */
(function inicializarTemaMostrador() {
  try {
    var root = document.documentElement;
    var prefs = null;
    try {
      var rawPrefs = window.localStorage.getItem("mostrador_preferencias_ui");
      if (rawPrefs) {
        var parsed = JSON.parse(rawPrefs);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          prefs = parsed;
        }
      }
    } catch {
      prefs = null;
    }

    var tema = window.localStorage.getItem("mostrador_tema");
    if (tema !== "papel" && tema !== "obsidiana" && tema !== "sistema") {
      var temaPref = prefs && prefs.tema;
      tema =
        temaPref === "papel" || temaPref === "obsidiana" || temaPref === "sistema"
          ? temaPref
          : "papel";
    }
    var efectivo = tema;
    if (tema === "sistema") {
      var oscuro =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches;
      efectivo = oscuro ? "obsidiana" : "papel";
    }
    root.dataset.theme = efectivo;

    var paleta = window.localStorage.getItem("mostrador_paleta");
    if (paleta !== "ninguna" && paleta !== "lino" && paleta !== "argenpos") {
      var paletaPref = prefs && prefs.paleta;
      paleta =
        paletaPref === "ninguna" || paletaPref === "lino" || paletaPref === "argenpos"
          ? paletaPref
          : "ninguna";
    }
    if (paleta === "ninguna") {
      delete root.dataset.paleta;
    } else {
      root.dataset.paleta = paleta;
    }

    var densidadPref = prefs && prefs.densidad;
    if (densidadPref === "compacta" || densidadPref === "comoda") {
      root.dataset.densidad = densidadPref;
    }

    function sincronizarThemeColor() {
      var meta = document.querySelector('meta[name="theme-color"]');
      if (!meta || typeof window.getComputedStyle !== "function") return;
      var bg = window.getComputedStyle(root).getPropertyValue("--bg").trim();
      if (bg) {
        meta.setAttribute("content", bg);
      }
    }

    sincronizarThemeColor();
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", sincronizarThemeColor, { once: true });
    }
    window.addEventListener("load", sincronizarThemeColor, { once: true });
  } catch {
    // Si localStorage o el DOM no están disponibles, se conserva el tema por defecto.
  }
})();
