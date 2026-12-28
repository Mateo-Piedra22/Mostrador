/** Isotipo geométrico oficial de Mostrador — ArgenPOS Lite. */
export function LogoMostrador({ size = 34 }: { size?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <rect x="24" y="24" width="464" height="464" rx="108" fill="var(--brand-bg)" />
      <rect
        x="40"
        y="40"
        width="432"
        height="432"
        rx="92"
        fill="none"
        stroke="var(--brand-accent)"
        strokeWidth="12"
        strokeOpacity="0.65"
      />
      <rect x="108" y="292" width="296" height="96" rx="22" fill="var(--brand-accent)" />
      <rect x="148" y="328" width="136" height="24" rx="12" fill="var(--brand-bg)" fillOpacity="0.55" />
      <circle cx="348" cy="340" r="16" fill="var(--brand-sky)" />
      <rect
        x="128"
        y="124"
        width="256"
        height="148"
        rx="24"
        fill="var(--brand-panel)"
        stroke="var(--brand-sky)"
        strokeWidth="10"
      />
      <rect x="172" y="164" width="16" height="68" rx="8" fill="var(--brand-ink)" />
      <rect x="206" y="164" width="32" height="68" rx="8" fill="var(--brand-sky)" />
      <rect x="256" y="164" width="16" height="68" rx="8" fill="var(--brand-ink)" />
      <rect x="290" y="164" width="50" height="68" rx="8" fill="var(--brand-sky)" />
    </svg>
  );
}
