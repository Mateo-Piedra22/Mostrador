import "@testing-library/jest-dom/vitest";

function crearStorageMemoria(): Storage {
  const datos = new Map<string, string>();
  return {
    get length() {
      return datos.size;
    },
    clear() {
      datos.clear();
    },
    getItem(clave: string) {
      return datos.get(clave) ?? null;
    },
    key(indice: number) {
      return Array.from(datos.keys())[indice] ?? null;
    },
    removeItem(clave: string) {
      datos.delete(clave);
    },
    setItem(clave: string, valor: string) {
      datos.set(clave, String(valor));
    },
  };
}

if (typeof window !== "undefined") {
  // Node 26 + jsdom 31 deja `localStorage` indefinido sin `--localstorage-file`.
  if (typeof window.localStorage === "undefined") {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: crearStorageMemoria(),
    });
  }
  if (typeof window.sessionStorage === "undefined") {
    Object.defineProperty(window, "sessionStorage", {
      configurable: true,
      value: crearStorageMemoria(),
    });
  }

  if (typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }

  if (typeof window.ResizeObserver === "undefined") {
    class ResizeObserverStub implements ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(window, "ResizeObserver", {
      configurable: true,
      value: ResizeObserverStub,
    });
  }

  if (typeof HTMLDialogElement !== "undefined") {
    if (typeof HTMLDialogElement.prototype.showModal !== "function") {
      HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
        this.setAttribute("open", "");
      };
    }
    if (typeof HTMLDialogElement.prototype.close !== "function") {
      HTMLDialogElement.prototype.close = function close(
        this: HTMLDialogElement,
        returnValue?: string,
      ) {
        if (returnValue !== undefined) this.returnValue = returnValue;
        this.removeAttribute("open");
        this.dispatchEvent(new Event("close"));
      };
    }
  }
}
