import { addIcon } from "obsidian";

const svg_wrap_24 = (inner_svg) => {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner_svg}</svg>`;
};

const smart_copy_note_svg = svg_wrap_24(`
  <rect x="8.76" y="6.6" width="12.96" height="15.12" rx="2.16"></rect>
  <path d="M4.44 17.4H3.36a2.16 2.16 0 0 1-2.16-2.16V4.44a2.16 2.16 0 0 1 2.16-2.16h10.8a2.16 2.16 0 0 1 2.16 2.16v2.16"></path>
  <path d="M12 10.92h6.48"></path>
  <path d="M12 14.16h6.48"></path>
  <path d="M12 17.4h4.32"></path>
`);

const smart_copy_media_svg = svg_wrap_24(`
  <rect x="8.76" y="6.6" width="12.96" height="15.12" rx="2.16"></rect>
  <path d="M4.44 17.4H3.36a2.16 2.16 0 0 1-2.16-2.16V4.44a2.16 2.16 0 0 1 2.16-2.16h10.8a2.16 2.16 0 0 1 2.16 2.16v2.16"></path>
  <circle cx="17.52" cy="11.58" r="0.84" fill="currentColor" stroke="none"></circle>
  <path d="M11.52 18l2.88-3 1.56 1.68 2.22-2.46 2.22 3.06" stroke-width="1.65"></path>
`);

const smart_context_builder_svg = svg_wrap_24(`
  <rect x="2.1" y="3.2" width="13.2" height="17.6" rx="2.2"></rect>
  <path d="M5.4 7.6h6.6"></path>
  <path d="M5.4 12h6.6"></path>
  <path d="M5.4 16.4h4.4"></path>
  <path d="M19.7 9.8v4.4"></path>
  <path d="M17.5 12h4.4"></path>
`);

const smart_inline_connections_svg = svg_wrap_24(`
  <path d="M2.4 4.8h19.2"></path>
  <path d="M2.4 19.2h19.2"></path>
  <circle cx="12" cy="12" r="3.6"></circle>
  <circle cx="6" cy="12" r="1.2" fill="currentColor" stroke="none"></circle>
  <circle cx="18" cy="12" r="1.2" fill="currentColor" stroke="none"></circle>
`);

/**
 * Registers the Smart Chat icon.
 */
export function add_smart_chat_icon() {
  addIcon("smart-chat", `<defs>
  <symbol id="smart-chat-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">
    <path d="M2 4c0-1.1.9-2 2-2h16c1.1 0 2 .9 2 2v11c0 1.1-.9 2-2 2h-8l-5 4v-4H4c-1.1 0-2-.9-2-2Z" stroke-width="2"></path>
    <path d="M7 8c.5.3 1.3.3 1.8 0" stroke-width="2"></path>
    <path d="M15.2 8c.5.3 1.3.3 1.8 0" stroke-width="2"></path>
    <path d="M8 11.5c1 .8 2.5 1.2 4 1.2s3-.4 4-1.2" stroke-width="2"></path>
  </symbol>
</defs>
<use href="#smart-chat-icon" />`);
}

/**
 * Registers the Smart Connections icon.
 */
export function add_smart_connections_icon() {
  addIcon("smart-connections", `<path d="M44.9,9.18 L75.51,29.59 L75.51,50 L44.9,90.82" stroke="currentColor" stroke-width="4.08" fill="none"/>
    <path d="M24.49,39.8 L50,60.2" stroke="currentColor" stroke-width="5.1" fill="none"/>
    <circle cx="44.9" cy="9.18" r="9.18" fill="currentColor"/>
    <circle cx="75.51" cy="29.59" r="9.18" fill="currentColor"/>
    <circle cx="75.51" cy="60.2" r="9.18" fill="currentColor"/>
    <circle cx="44.9" cy="90.82" r="9.18" fill="currentColor"/>
    <circle cx="24.49" cy="39.8" r="9.18" fill="currentColor"/>`);
}

/**
 * Registers the Smart Lookup icon.
 */
export function add_smart_lookup_icon() {
  addIcon("smart-lookup", `<defs>
  <clipPath id="sc-in-search-clip" clipPathUnits="userSpaceOnUse">
    <circle cx="10.9" cy="10.9" r="8.8"></circle>
  </clipPath>
  <symbol id="smart-lookup-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">
    <g clip-path="url(#sc-in-search-clip)">
      <path d="M10.13 4.74L14.75 7.82L14.75 10.9L10.13 17.06" stroke="currentColor" stroke-width="0.56" fill="none"></path>
      <path d="M7.05 9.36L10.9 12.44" stroke="currentColor" stroke-width="0.7" fill="none"></path>
      <circle cx="10.13" cy="4.74" r="0.33" fill="currentColor"></circle>
      <circle cx="14.75" cy="7.82" r="0.33" fill="currentColor"></circle>
      <circle cx="14.75" cy="12.44" r="0.33" fill="currentColor"></circle>
      <circle cx="10.13" cy="17.06" r="0.33" fill="currentColor"></circle>
      <circle cx="7.05" cy="9.36" r="0.33" fill="currentColor"></circle>
    </g>
    <circle cx="10.9" cy="10.9" r="8.8"></circle>
    <path d="M21.9 21.9L17.17 17.17"></path>
  </symbol>
</defs>
<use href="#smart-lookup-icon" />`);
}

/**
 * Registers the Copy Note icon (small-size safe).
 * Icon names: sc-copy-note, smart-copy-note
 */
export function add_smart_copy_context_icon() {
  addIcon("smart-copy-note", smart_copy_note_svg);
}

export function add_smart_copy_media_icon() {
  addIcon("smart-copy-media", smart_copy_media_svg);
}

/**
 * Registers the Context Builder icon (small-size safe).
 * Icon names: sc-context-builder, smart-context-builder
 */
export function add_smart_context_icon() {
  addIcon("smart-context-builder", smart_context_builder_svg);
}

/**
 * Registers the Inline Connections icon (dots 16px variant).
 * Icon names: sc-inline-connections-dots, smart-inline-connections-dots
 */
export function add_inline_connections_icon() {
  addIcon("smart-inline-connections", smart_inline_connections_svg);
}

const smart_footer_connections_svg = svg_wrap_24(`
  <path d="M2.72 5.04h18.56"></path>
  <path d="M2.72 12h18.56"></path>
  <circle cx="12" cy="18.96" r="3.48"></circle>
  <circle cx="6.2" cy="18.96" r="1.16" fill="currentColor" stroke="none"></circle>
  <circle cx="17.8" cy="18.96" r="1.16" fill="currentColor" stroke="none"></circle>
`);

/**
 * Registers the Footer Connections icon (small-size safe).
 * Icon names: smart-footer-connections
 */
export function add_footer_connections_icon() {
  addIcon("smart-footer-connections", smart_footer_connections_svg);
}


// register smart-dupe-detector icon
export function add_smart_dupe_detector_icon() {
  addIcon("smart-dupe-detector", `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <rect x="1.92" y="4.16" width="8.96" height="15.68" rx="2.24"></rect>
  <rect x="13.12" y="4.16" width="8.96" height="15.68" rx="2.24"></rect>
  <path d="M7.52 9.76H16.48"></path>
  <path d="M7.52 14.24H16.48"></path>
  <circle cx="6.4" cy="9.76" r="1.12" fill="currentColor" stroke="none"></circle>
  <circle cx="6.4" cy="14.24" r="1.12" fill="currentColor" stroke="none"></circle>
  <circle cx="17.6" cy="9.76" r="1.12" fill="currentColor" stroke="none"></circle>
  <circle cx="17.6" cy="14.24" r="1.12" fill="currentColor" stroke="none"></circle>
</svg>
`);
}

// register smart-named-contexts
export function add_smart_named_contexts_icon() {
  addIcon("smart-named-contexts", `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M19.84 22.08 12 17.6 4.16 22.08V4.16a2.24 2.24 0 0 1 2.24-2.24H17.6a2.24 2.24 0 0 1 2.24 2.24v17.92Z"></path>
  <path d="M7.52 7.52h8.96"></path>
  <path d="M7.52 10.88h8.96"></path>
  <path d="M7.52 14.24h6.72"></path>
</svg>
`);
}

const smart_graph_svg = `
  <path d="M28,22 L24,3.92" stroke="currentColor" stroke-width="1.95" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M28,22 L3.92,28" stroke="currentColor" stroke-width="1.95" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M28,22 L43,19" stroke="currentColor" stroke-width="1.95" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M28,22 L18,41" stroke="currentColor" stroke-width="1.95" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M72,29 L76,3.92" stroke="currentColor" stroke-width="1.95" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M72,29 L56,19" stroke="currentColor" stroke-width="1.95" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M72,29 L96.08,23" stroke="currentColor" stroke-width="1.95" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M72,29 L68,47" stroke="currentColor" stroke-width="1.95" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M71,72 L84,60" stroke="currentColor" stroke-width="1.95" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M71,72 L55,59" stroke="currentColor" stroke-width="1.95" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M71,72 L96.08,77" stroke="currentColor" stroke-width="1.95" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M71,72 L71,96.08" stroke="currentColor" stroke-width="1.95" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M43,19 L56,19" stroke="currentColor" stroke-width="1.95" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M68,47 L55,59" stroke="currentColor" stroke-width="1.95" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="28" cy="22" r="5.6" fill="currentColor"/>
  <circle cx="24" cy="3.92" r="3.92" fill="currentColor"/>
  <circle cx="3.92" cy="28" r="3.92" fill="currentColor"/>
  <circle cx="43" cy="19" r="3.92" fill="currentColor"/>
  <circle cx="18" cy="41" r="3.92" fill="currentColor"/>
  <circle cx="35" cy="34" r="3.92" fill="currentColor"/>
  <circle cx="72" cy="29" r="5.6" fill="currentColor"/>
  <circle cx="76" cy="3.92" r="3.92" fill="currentColor"/>
  <circle cx="56" cy="19" r="3.92" fill="currentColor"/>
  <circle cx="96.08" cy="23" r="3.92" fill="currentColor"/>
  <circle cx="68" cy="47" r="3.92" fill="currentColor"/>
  <circle cx="86" cy="37" r="3.92" fill="currentColor"/>
  <circle cx="63" cy="33" r="3.92" fill="currentColor"/>
  <circle cx="71" cy="72" r="5.6" fill="currentColor"/>
  <circle cx="84" cy="60" r="3.92" fill="currentColor"/>
  <circle cx="55" cy="59" r="3.92" fill="currentColor"/>
  <circle cx="96.08" cy="77" r="3.92" fill="currentColor"/>
  <circle cx="71" cy="96.08" r="3.92" fill="currentColor"/>
  <circle cx="58" cy="87" r="3.92" fill="currentColor"/>
`;

/**
 * Registers the Smart Graph icon.
 * Uses the default 0-100 addIcon coordinate space, like smart-connections.
 */
export function add_smart_graph_icon() {
  addIcon("smart-graph", smart_graph_svg);
}

const smart_connect_pro_svg = `
  <g fill="none" stroke="currentColor" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M16 6H69L94 31V84A10 10 0 0 1 84 94H16A10 10 0 0 1 6 84V16A10 10 0 0 1 16 6Z"></path>
    <path d="M69 6V23A8 8 0 0 0 77 31H94"></path>
    <path d="M27 73L50 44L73 73"></path>
    <g fill="currentColor" stroke="none">
      <circle cx="27" cy="73" r="11"></circle>
      <circle cx="73" cy="73" r="11"></circle>
      <circle cx="50" cy="44" r="12.5" fill="#61dccc"></circle>
    </g>
  </g>
`;

/**
 * Registers the Connect Pro icon (small-size safe).
 * Uses an inset page outline and a taller, foreground connection graph.
 * The outline and graph follow currentColor; the hub retains the source image's teal.
 * Icon name: smart-connect-pro
 */
export function add_smart_connect_pro_icon() {
  addIcon("smart-connect-pro", smart_connect_pro_svg);
}

// Fit the mirrored Offset 16 px profile to Obsidian's 0-100 icon space.
const smart_plugins_svg = `
  <g fill="currentColor" stroke="none" transform="translate(95.3125 3.125) scale(-0.9765625 0.9765625)">
    <path d="M18.75 0 H22 C24.209139 0 26 1.790861 26 4 V35 C26 43 34.25 51 42 51 H54 C56.209139 51 58 52.790861 58 55 V90 C58 93.313708 55.313708 96 52 96 H31.75 C9.25 96 0 82.75 0 65.75 V29.75 C0 20 3.25 0 18.75 0 Z"/>
    <path d="M50 0 H65.25 C87.25 0 96 14 96 31.25 V81.75 C96 89.75 90 96 81.5 96 H76 C73.790861 96 72 94.209139 72 92 V53 C72 46.5 65 37 56 37 H44 C41.790861 37 40 35.209139 40 33 V10 C40 4.477153 44.477153 0 50 0 Z"/>
  </g>
`;

export function add_smart_plugins_icon() {
  addIcon("smart-plugins", smart_plugins_svg);
}

/**
 * Convenience: register all "sc-*" icons in this module.
 */
export function add_smart_icons() {
  add_smart_copy_context_icon();
  add_smart_copy_media_icon();
  add_smart_context_icon();
  add_inline_connections_icon();
  add_footer_connections_icon();
  add_smart_dupe_detector_icon();
  add_smart_named_contexts_icon();
  add_smart_graph_icon();
  add_smart_connect_pro_icon();
  add_smart_plugins_icon();
}
