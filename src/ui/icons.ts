// Ob'ekt siluetlari va UI belgilari: 24x24 inline SVG, bir xil chiziq qalinligi.

const DEF_PATHS: Record<string, string> = {
  // --- binolar
  hq: '<path d="M3 20.5V9l9-5 9 5v11.5z"/><path d="M9 20.5V15h6v5.5"/><path d="M12 4V1.5"/><path d="M3 20.5h18"/>',
  extractor: '<path d="M7 21 12 4l5 17"/><path d="M8.6 15h6.8M10.2 9.5h3.6"/><path d="M3.5 21h17"/>',
  extractor_t2: '<path d="M8 21 12 5l4 16"/><path d="M9.4 15.5h5.2M10.6 10.5h2.8"/><rect x="2.5" y="12" width="3.5" height="9" rx="1.5"/><rect x="18" y="12" width="3.5" height="9" rx="1.5"/><path d="m9.5 4.5 2.5-2.5 2.5 2.5"/><path d="M2 21h20"/>',
  factory_land: '<path d="M3 21V11l5 3v-3l5 3V7.5l8 4V21z"/><path d="M6.5 17.5h2M11.5 17.5h2M16.5 17.5h2"/>',
  factory_air: '<path d="M3 19.5v-5a9 9 0 0 1 18 0v5z"/><path d="M2 19.5h20"/><path d="M9 19.5v-4h6v4"/>',
  lab: '<path d="M9 3h6M10 3v6.2L5.1 18.7A1.6 1.6 0 0 0 6.5 21h11a1.6 1.6 0 0 0 1.4-2.3L14 9.2V3"/><path d="M7.4 15h9.2"/>',
  repair_bay: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M12 7.5v9M7.5 12h9"/>',
  turret: '<rect x="4.5" y="14" width="15" height="6.5" rx="1"/><circle cx="12" cy="12.5" r="3.8"/><path d="m14.6 9.9 5.6-5.6"/>',
  aa_turret: '<rect x="4.5" y="15" width="15" height="5.5" rx="1"/><circle cx="12" cy="14.5" r="3"/><path d="m10 12.2-2.8-8.5M14 12.2l2.8-8.5"/>',
  wall: '<path d="M3 7.5h18V20H3z"/><path d="M3 13.8h18M9 7.5v6.3M15 7.5v6.3M6 13.8V20M12 13.8V20M18 13.8V20"/>',
  // --- birliklar
  builder: '<path d="M2 17.5v-5h9V8.5h5l3 4h3v5z"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/><path d="M11 8.5 6.5 3.5 4 6.5"/>',
  scout: '<path d="M3 15.5 5 10.5h9.5l4.5 3h2v2z"/><circle cx="7" cy="16.5" r="2"/><circle cx="17" cy="16.5" r="2"/><path d="m9 10.5 1-3.5"/>',
  light_tank: '<rect x="3" y="13" width="18" height="6.5" rx="3.2"/><path d="M7 13V9.8h7V13"/><path d="M14 11.4h7"/>',
  heavy_tank: '<rect x="2" y="13" width="20" height="7.5" rx="3.7"/><path d="M5.5 13V8.6h9.5V13"/><path d="M15 9.8h7M15 11.9h7"/>',
  artillery: '<rect x="3" y="15" width="14" height="5.5" rx="2.7"/><path d="M7.5 15v-3h5L21 3.5"/>',
  aa_truck: '<path d="M2 18.5v-5h12v5zM14 18.5V14h4l3 2v2.5z"/><path d="m5 13.5 4-8.5M9 13.5l4-8.5"/><circle cx="6" cy="19.5" r="1.5"/><circle cx="17" cy="19.5" r="1.5"/>',
  hover: '<path d="M3 15c0-3 4-5 9-5s9 2 9 5-4 4.5-9 4.5S3 18 3 15z"/><path d="M8 10V7.5h8V10"/><path d="M3.5 15.5h17"/>',
  gunship: '<path d="M2 5.5h20M12 5.5V9"/><path d="M6 12.5C6 10.5 8 9 11 9h3c3 0 4.5 1.8 4.5 3.8S16.6 16 14 16H9c-2 0-3-1.6-3-3.5z"/><path d="M6 12.5H1.5"/><path d="m9.5 16-1 3M15 16l1 3M7 19h11"/>',
  bomber: '<path d="M12 2v19M2 12.5 12 9l10 3.5-10 2.2zM8 20.5l4-2 4 2"/>',
  interceptor: '<path d="m12 2 3 8.5 7 7v2.3l-10-4-10 4v-2.3l7-7z"/>',
  titan: '<rect x="7" y="3.5" width="10" height="7.5" rx="1.5"/><path d="M17 6.5h4.5M9.5 11 6.5 16v5M14.5 11l3 5v5M4 21h4.5M15.5 21H20"/>',
};

function svg(inner: string, extra = ''): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"${extra}>${inner}</svg>`;
}

/** Ob'ekt turi uchun siluet. Noma'lum tur — umumiy kvadrat. */
export function defIcon(defId: string): string {
  return svg(DEF_PATHS[defId] ?? '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 12h8"/>');
}

/** UI belgilari (tugmalar uchun). */
export const UI_ICONS = {
  pause: svg('<path d="M8 5v14M16 5v14"/>'),
  play: svg('<path d="M7 4.5v15l12-7.5z"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  box: svg('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
  attackMove: svg('<circle cx="12" cy="12" r="6.5"/><path d="M12 2.5v5M12 16.5v5M2.5 12h5M16.5 12h5"/>'),
  stop: svg('<rect x="6" y="6" width="12" height="12" rx="1"/>'),
  patrol: svg('<path d="M5 8h12l-3-3M19 16H7l3 3"/>'),
  guard: svg('<path d="M12 3 5 6v5.5c0 4.2 2.9 7.8 7 9.5 4.1-1.7 7-5.3 7-9.5V6z"/>'),
  destruct: svg('<circle cx="12" cy="13" r="7"/><path d="M12 6V2.5M14.5 3.5l1.5-1.5M12 10v3.5l2 2"/>'),
  aggressive: svg('<path d="M4 20 15 9M15 9V4h5v5h-5"/><path d="m4 14 6 6"/>'),
  hold: svg('<path d="M6 4v16M6 5h11l-2.5 4L17 13H6"/>'),
  passive: svg('<circle cx="12" cy="12" r="8"/><path d="M8.5 12h7"/>'),
  credits: svg('<rect x="3" y="6" width="18" height="12" rx="1.5"/><path d="M7 12h10M12 9v6"/>', ' class="ic-cr"'),
  units: svg('<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5"/><path d="M15.5 6.2a3 3 0 0 1 0 5.6M17.5 14.4c1.6.7 2.6 2.3 3 4.6"/>'),
  clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
};
