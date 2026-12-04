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
  turret_t2: '<rect x="3" y="14" width="18" height="6.5" rx="1"/><path d="M6 14v-2h12v2"/><circle cx="12" cy="11.5" r="4"/><path d="m13.6 7.4 5.2-5.2M16.1 9.9l5.2-5.2"/><path d="m3 7 2.5-2.5L8 7"/>',
  aa_turret_t2: '<rect x="4.5" y="15" width="15" height="5.5" rx="1"/><circle cx="12" cy="14.5" r="3"/><path d="m9.8 12.3-2.6-8.6M11.2 11.6 10.4 3M12.8 11.6l.8-8.6M14.2 12.3l2.6-8.6"/><path d="M19 5.5a3 3 0 0 0 3 3M20.5 7l1.5-1.5"/>',
  mint: '<path d="M3 21V11h9v10"/><path d="M5 11V6.5h2.5V11"/><circle cx="17" cy="16.5" r="4.5"/><path d="M17 14.5v4"/><path d="M2 21h20"/>',
  mint_t2: '<path d="M3 21V11h9v10"/><path d="M4.5 11V6h2v5M8.5 11V7.5h2V11"/><circle cx="17" cy="16.5" r="4.5"/><circle cx="17" cy="16.5" r="2"/><path d="m14.5 8.5 2.5-2.5 2.5 2.5"/><path d="M2 21h20"/>',
  // --- yangilanishlar: T2 — bitta "^" shevron, T3 — qo'sh shevron
  extractor_t3: '<path d="M8 21 12 8l4 13"/><path d="M9.4 16.5h5.2M10.6 12.5h2.8"/><rect x="2.5" y="11" width="3.5" height="10" rx="1.5"/><rect x="18" y="11" width="3.5" height="10" rx="1.5"/><path d="m9.5 4.5 2.5-2.5 2.5 2.5M9.5 7.5 12 5l2.5 2.5"/><path d="M2 21h20"/>',
  turret_t3: '<rect x="2.5" y="15" width="19" height="6" rx="1"/><path d="M4.5 15v-2.5h2v1.5h2.5v-1.5h6v1.5h2.5v-1.5h2V15"/><circle cx="11" cy="11" r="3.8"/><path d="m12.6 7.4 6-6M14.6 9.4l7-7M10.6 7.4 14 4"/><path d="m2 6 2.5-2.5L7 6M2 9l2.5-2.5L7 9"/>',
  aa_turret_t3: '<rect x="3.5" y="15.5" width="17" height="5" rx="1"/><circle cx="12" cy="14.5" r="3"/><path d="m9.8 12.3-2.6-8.6M11.2 11.6 10.4 3M12.8 11.6l.8-8.6M14.2 12.3l2.6-8.6"/><path d="M18.5 4a4.5 4.5 0 0 0 4 4.5M20.5 6.5 22.5 4.5"/><path d="m1.5 7 2-2 2 2M1.5 10l2-2 2 2"/>',
  mint_t3: '<path d="M3 21V11h9v10"/><path d="M4.5 11V6h2v5M8.5 11V7.5h2V11"/><circle cx="17" cy="16.5" r="4.5"/><circle cx="17" cy="16.5" r="2"/><path d="m14.5 6.5 2.5-2.5 2.5 2.5M14.5 9.5 17 7l2.5 2.5"/><path d="M2 21h20"/>',
  hq_t2: '<path d="M3 20.5V9l9-5 9 5v11.5z"/><path d="M9 20.5V15h6v5.5"/><path d="M1.5 20.5V16h3v4.5M19.5 20.5V16h3v4.5"/><path d="m9.5 11 2.5-2.5 2.5 2.5"/><path d="M1 20.5h22"/>',
  hq_t3: '<path d="M4 20.5V9l8-4.5L20 9v11.5z"/><path d="M9.5 20.5V16h5v4.5"/><path d="M1 20.5V8h1.5v1.5H4V8M20 8h1.5v1.5H23V8v12.5"/><path d="M12 4.5V2M12 2h3"/><path d="m9.5 10 2.5-2.5 2.5 2.5M9.5 13l2.5-2.5 2.5 2.5"/><path d="M1 20.5h22"/>',
  repair_bay_t2: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M12 9.5v8M8 13.5h8"/><path d="M3.5 8 8 3.5M20.5 8 16 3.5"/><path d="m9.5 7.5 2.5-2.5 2.5 2.5"/>',
  repair_bay_t3: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M12 11.5v7M8.5 15h7"/><path d="M3.5 8 8 3.5M20.5 8 16 3.5M3.5 16 8 20.5M20.5 16 16 20.5"/><path d="m9.5 6.5 2.5-2.5 2.5 2.5M9.5 9.5 12 7l2.5 2.5"/>',
  factory_land_t2: '<path d="M3 21V11l5 3v-3l5 3V7.5l8 4V21z"/><path d="M6.5 17.5h2M11.5 17.5h2M16.5 17.5h2"/><path d="m3 7 2.5-2.5L8 7"/>',
  factory_land_t3: '<path d="M3 21V11l5 3v-3l5 3V7.5l8 4V21z"/><path d="M6.5 17.5h2M11.5 17.5h2M16.5 17.5h2"/><path d="m3 5.5 2.5-2.5L8 5.5M3 8.5 5.5 6 8 8.5"/>',
  factory_air_t2: '<path d="M3 19.5v-5a9 9 0 0 1 18 0v5z"/><path d="M2 19.5h20"/><path d="M9 19.5v-4h6v4"/><path d="m9.5 4.5 2.5-2.5 2.5 2.5"/>',
  factory_air_t3: '<path d="M3 19.5v-5a9 9 0 0 1 9-9 9 9 0 0 1 9 9v5z"/><path d="M2 19.5h20"/><path d="M9 19.5v-4h6v4"/><path d="m1 6 2.5-2.5L6 6M1 9l2.5-2.5L6 9"/>',
  laser_turret: '<rect x="4.5" y="15" width="15" height="5.5" rx="1"/><circle cx="12" cy="13" r="3.2"/><path d="M12 9.8V3"/><path d="m8.5 4.5 1.5 1.5M15.5 4.5 14 6M7 8.5h2M15 8.5h2"/>',
  nuke_silo: '<rect x="3" y="13.5" width="18" height="7" rx="1"/><circle cx="12" cy="10" r="6"/><path d="M12 10 9.2 5.2M12 10l2.8-4.8M12 10H6.5M12 10h5.5"/><circle cx="12" cy="10" r="1.3"/>',
  anti_nuke: '<rect x="3" y="14" width="18" height="6.5" rx="1"/><path d="M12 3.5 18 6v4.2c0 2.6-2.4 4.4-6 5.3-3.6-.9-6-2.7-6-5.3V6z"/><path d="m9.4 9.3 1.9 1.9 3.4-3.4"/>',
  anti_missile: '<path d="M12 2.5c1.6 1.6 2.3 3.6 2.3 6v9.5H9.7V8.5c0-2.4.7-4.4 2.3-6z"/><path d="M9.7 14.5 7.5 17v3l2.2-1.2M14.3 14.5l2.2 2.5v3l-2.2-1.2"/><path d="M9.7 9.5h4.6"/>',
  nuke: '<path d="M12 2.5c2.3 2 3.2 4.8 3.2 8v7.5H8.8V10.5c0-3.2.9-6 3.2-8z"/><path d="M8.8 14 6 17v3.5l2.8-1.5M15.2 14l2.8 3v3.5l-2.8-1.5"/><circle cx="12" cy="10" r="1.6"/>',
  wall: '<path d="M3 7.5h18V20H3z"/><path d="M3 13.8h18M9 7.5v6.3M15 7.5v6.3M6 13.8V20M12 13.8V20M18 13.8V20"/>',
  // --- birliklar
  builder: '<path d="M2 17.5v-5h9V8.5h5l3 4h3v5z"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/><path d="M11 8.5 6.5 3.5 4 6.5v2.5"/><path d="M14 10.5h2"/>',
  scout: '<path d="M3 15.5 5 10.5h9.5l4.5 3h2v2z"/><circle cx="7" cy="16.5" r="2"/><circle cx="17" cy="16.5" r="2"/><path d="m9 10.5 1-3.5"/>',
  light_tank: '<rect x="3" y="13" width="18" height="6.5" rx="3.2"/><path d="M7 13V9.8h7V13"/><path d="M14 11.4h7"/>',
  heavy_tank: '<rect x="2" y="13" width="20" height="7.5" rx="3.7"/><path d="M5.5 13V8.6h9.5V13"/><path d="M15 9.8h7M15 11.9h7"/>',
  artillery: '<rect x="3" y="15" width="14" height="5.5" rx="2.7"/><path d="M7.5 15v-3h5L21 3.5"/>',
  aa_truck: '<path d="M2 18.5v-5h12v5zM14 18.5V14h4l3 2v2.5z"/><path d="m5 13.5 4-8.5M9 13.5l4-8.5"/><circle cx="6" cy="19.5" r="1.5"/><circle cx="17" cy="19.5" r="1.5"/>',
  shipyard: '<path d="M2 18.5c2 1.4 4 1.4 6 0s4-1.4 6 0 4 1.4 6 0"/><path d="M4 15V8h4v7M8 9.5h11.5"/><path d="M19.5 9.5V13"/><path d="M11 15l1.5-3h7L21 15"/>',
  shipyard_t2: '<path d="M2 18.5c2 1.4 4 1.4 6 0s4-1.4 6 0 4 1.4 6 0"/><path d="M4 15V8h4v7M8 9.5h11.5"/><path d="M19.5 9.5V13"/><path d="M11 15l1.5-3h7L21 15"/><path d="m4 5 2-2 2 2"/>',
  shipyard_t3: '<path d="M2 18.5c2 1.4 4 1.4 6 0s4-1.4 6 0 4 1.4 6 0"/><path d="M4 15V8h4v7M8 9.5h11.5"/><path d="M19.5 9.5V13"/><path d="M11 15l1.5-3h7L21 15"/><path d="m4 5 2-2 2 2M4 3l2-2 2 2"/>',
  patrol_boat: '<path d="M3 13h18l-3 4.5H6z"/><path d="M8 13v-2.5h5V13"/><path d="M13 11.5h4"/><path d="M2 20.5c2 1 4 1 6 0s4-1 6 0 4 1 6 0"/>',
  frigate: '<path d="M2 13h20l-3 4.5H5z"/><path d="M7 13V9.5h6V13"/><path d="M10 9.5V5.5M8.5 7h3"/><path d="M15 12.5l3-3M17 12.5l3-3"/><path d="M2 20.5c2 1 4 1 6 0s4-1 6 0 4 1 6 0"/>',
  destroyer: '<path d="M1.5 13h21l-3.5 4.5H5z"/><path d="M6 13V9h6v4"/><path d="M8 9V6.5"/><path d="M14 11.5h2.5v1.5M16.5 11.8h5"/><path d="M2 20.5c2 1 4 1 6 0s4-1 6 0 4 1 6 0"/>',
  missile_cruiser: '<path d="M1.5 13h21l-3.5 4.5H5z"/><path d="M5 13v-2h4v2M10 13V9h5v4"/><path d="M12.5 9V5.5"/><path d="M16.5 12.5 19 8M18.5 12.5 21 8"/><path d="M2 20.5c2 1 4 1 6 0s4-1 6 0 4 1 6 0"/>',
  battleship: '<path d="M1 13h22l-4 4.5H5z"/><path d="M4 13v-2.5h3.5V13M9 13V8h6v5"/><path d="M11 8V4.5M13 8V6"/><path d="M16.5 11h2v2M18.5 10.5h4M18.5 12h4"/><path d="M2 20.5c2 1 4 1 6 0s4-1 6 0 4 1 6 0"/>',
  hover: '<path d="M3 15c0-3 4-5 9-5s9 2 9 5-4 4.5-9 4.5S3 18 3 15z"/><path d="M8 10V7.5h8V10"/><path d="M3.5 15.5h17"/>',
  gunship: '<path d="M2 5.5h20M12 5.5V9"/><path d="M6 12.5C6 10.5 8 9 11 9h3c3 0 4.5 1.8 4.5 3.8S16.6 16 14 16H9c-2 0-3-1.6-3-3.5z"/><path d="M6 12.5H1.5"/><path d="m9.5 16-1 3M15 16l1 3M7 19h11"/>',
  bomber: '<path d="M12 2v19M2 12.5 12 9l10 3.5-10 2.2zM8 20.5l4-2 4 2"/>',
  interceptor: '<path d="m12 2 3 8.5 7 7v2.3l-10-4-10 4v-2.3l7-7z"/>',
  flame_tank: '<rect x="2.5" y="13" width="18" height="6.5" rx="3.2"/><path d="M6.5 13V9.8h6.5V13"/><path d="M13 11.4h4.5l1.5-1.2v2.4l-1.5-1.2"/><path d="M20.5 9.5c1.2.6 1.2 3.2 0 3.8M21.8 8.3c1.8 1.2 1.8 5 0 6.2"/><rect x="2" y="9.5" width="4" height="3.5" rx="1.5"/>',
  laser_tank: '<rect x="3" y="13" width="18" height="6.5" rx="3.2"/><path d="M7 13v-2.8a2.5 2.5 0 0 1 5 0V13"/><path d="M12 10.8h6M14 9.3v3M16.5 9.3v3"/><path d="M19.5 10.8h2.5M21 8.8l1.5-1M21 12.8l1.5 1"/>',
  missile_tank: '<path d="M2 18.5v-4.5h20v4.5z"/><circle cx="5.5" cy="19.5" r="1.5"/><circle cx="12" cy="19.5" r="1.5"/><circle cx="18.5" cy="19.5" r="1.5"/><path d="M5 14 9 7.5h9L14 14"/><path d="m10.5 7.5 2-3.5M13.5 7.5l2-3.5M16.5 7.5l2-3.5"/>',
  mammoth: '<rect x="1.5" y="13.5" width="21" height="7.5" rx="3.7"/><path d="M4 13.5V8.5h10.5v5"/><path d="M14.5 9.3h8M14.5 12h8"/><path d="M5 8.5V6.5h4v2"/><path d="M5 17.2h14"/>',
  heavy_gunship: '<path d="M1.5 4.5h21M12 4.5V8"/><path d="M5.5 12.5C5.5 10 7.8 8 11 8h3.5c3.2 0 5 2 5 4.5S17.4 17 14.5 17H9c-2.2 0-3.5-2-3.5-4.5z"/><path d="M5.5 12.5H1"/><path d="M8 13.5h8"/><path d="m9 17-1 3M15.5 17l1 3M6.5 20h12"/>',
  heavy_bomber: '<path d="M12 2v19.5M1 13.5 12 8.5l11 5-11 2.5z"/><path d="M7.5 21l4.5-2 4.5 2"/><path d="M5 12v2.5M8 10.6v2.6M16 10.6v2.6M19 12v2.5"/>',
  pd_tank: '<rect x="3" y="14" width="18" height="6" rx="3"/><path d="M7.5 14v-2.5a4.5 4.5 0 0 1 9 0V14"/><path d="M12 7V3M8.8 8.2 6.5 5.5M15.2 8.2l2.3-2.7"/>',
  drone: '<path d="M8 12h8M12 9.5v5"/><circle cx="5.5" cy="6.5" r="2.5"/><circle cx="18.5" cy="6.5" r="2.5"/><circle cx="5.5" cy="17.5" r="2.5"/><circle cx="18.5" cy="17.5" r="2.5"/><path d="m7.3 8.3 2.7 2.7M16.7 8.3 14 11M7.3 15.7l2.7-2.7M16.7 15.7 14 13"/>',
  transport: '<path d="M12 2v20"/><path d="M1.5 11 12 8l10.5 3L12 13z"/><path d="M8 21l4-1.8 4 1.8"/><rect x="9.5" y="4.5" width="5" height="12" rx="2.5"/>',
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
  info: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.6v.1"/>'),
  fullscreen: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  fullscreenExit: svg('<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>'),
  play: svg('<path d="M7 4.5v15l12-7.5z"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  box: svg('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
  attackMove: svg('<circle cx="12" cy="12" r="6.5"/><path d="M12 2.5v5M12 16.5v5M2.5 12h5M16.5 12h5"/>'),
  stop: svg('<rect x="6" y="6" width="12" height="12" rx="1"/>'),
  patrol: svg('<path d="M5 8h12l-3-3M19 16H7l3 3"/>'),
  guard: svg('<path d="M12 3 5 6v5.5c0 4.2 2.9 7.8 7 9.5 4.1-1.7 7-5.3 7-9.5V6z"/>'),
  unload: svg('<path d="M3 9.5 12 6l9 3.5-9 3z"/><path d="M12 12.5v8M8.5 17l3.5 3.5 3.5-3.5"/>'),
  launch: svg('<path d="M12 2.5c2.5 2 3.5 5 3.5 8.5v6h-7v-6c0-3.5 1-6.5 3.5-8.5z"/><path d="M8.5 13.5 6 16v3l2.5-1.5M15.5 13.5 18 16v3l-2.5-1.5"/><path d="M10.5 20.5h3"/>'),
  destruct: svg('<circle cx="12" cy="13" r="7"/><path d="M12 6V2.5M14.5 3.5l1.5-1.5M12 10v3.5l2 2"/>'),
  credits: svg(
    '<circle cx="12" cy="12" r="9" fill="currentColor" fill-opacity="0.18"/><circle cx="12" cy="12" r="6.3" stroke-opacity="0.55" stroke-width="1.1"/><path d="M14.3 9.6a3.2 3.2 0 1 0 0 4.8" stroke-width="1.9"/>',
    ' class="ic-cr"',
  ),
  units: svg('<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5"/><path d="M15.5 6.2a3 3 0 0 1 0 5.6M17.5 14.4c1.6.7 2.6 2.3 3 4.6"/>'),
  clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
};

/** Qo'shimcha UI belgilari: qulf (qurish talabi bajarilmagan), yangilanish strelkasi. */
export const UI_EXTRA_ICONS = {
  lock: svg('<rect x="5" y="10.5" width="14" height="10" rx="1.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><path d="M12 14.5v2.5"/>'),
  upgrade: svg('<path d="M12 20V5M6 11l6-6 6 6"/><path d="M5 20h14"/>'),
};
