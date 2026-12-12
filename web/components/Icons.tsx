// Symbols drawn after international standards where one exists, so they look the same on every phone
// (emoji differ per platform and iOS shows ▶ and ⚠ as colored emoji).
type P = { className?: string; title?: string };

const Svg = ({ className = "h-5 w-5", title, children }: P & { children: React.ReactNode }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
    className={`inline-block shrink-0 ${className}`} role={title ? "img" : undefined} aria-hidden={title ? undefined : true}>
    {title && <title>{title}</title>}
    {children}
  </svg>
);

/** ISO 7010 W001 general warning sign: yellow triangle, black border and exclamation mark. Fixed colors by the standard. */
export const WarningSign = ({ className = "h-5 w-5", title = "Warning" }: P) => (
  <svg viewBox="0 0 24 24" className={`inline-block shrink-0 ${className}`} role="img">
    <title>{title}</title>
    <path d="M12 2.5 22.5 20.5H1.5Z" fill="#F9A800" stroke="#000" strokeWidth={1.8} strokeLinejoin="round" />
    <path d="M12 8.5v6" stroke="#000" strokeWidth={2.2} strokeLinecap="round" />
    <circle cx={12} cy={17.6} r={1.25} fill="#000" />
  </svg>
);

/** IEC 60417 media symbols: skip back / skip forward (triangle against a bar). */
export const SkipBack = (p: P) => (
  <Svg {...p}><path d="M6 5v14" /><path d="M19 5 9 12l10 7Z" fill="currentColor" /></Svg>
);
export const SkipForward = (p: P) => (
  <Svg {...p}><path d="M18 5v14" /><path d="M5 5l10 7-10 7Z" fill="currentColor" /></Svg>
);

/** IEC 60417 repeat. */
export const Repeat = (p: P) => (
  <Svg {...p}>
    <path d="M17 2l4 4-4 4" /><path d="M3 11V9a3 3 0 0 1 3-3h15" />
    <path d="M7 22l-4-4 4-4" /><path d="M21 13v2a3 3 0 0 1-3 3H3" />
  </Svg>
);

/** Timer: clock face with a hand, stem on top. */
export const Timer = (p: P) => (
  <Svg {...p}><circle cx={12} cy={13} r={8} /><path d="M12 9v4l2.5 2" /><path d="M10 2h4" /></Svg>
);

/** Microphone. */
export const Mic = (p: P) => (
  <Svg {...p}><rect x={9} y={2} width={6} height={12} rx={3} /><path d="M5 11a7 7 0 0 0 14 0" /><path d="M12 18v4" /><path d="M8 22h8" /></Svg>
);

/** ISO 7001 restaurant: fork and knife. */
export const Restaurant = (p: P) => (
  <Svg {...p}><path d="M4 2v6a3 3 0 0 0 6 0V2" /><path d="M7 2v20" /><path d="M17 22V2c-2.5 1.5-3 7-3 9h3" /></Svg>
);

/** Cooking zone, as printed next to stove knobs. */
export const Hob = (p: P) => (
  <Svg {...p}><circle cx={12} cy={12} r={9} /><circle cx={12} cy={12} r={4} /></Svg>
);

/** No standard symbol for saved items; a plain bookmark. */
export const Bookmark = (p: P) => (
  <Svg {...p}><path d="M6 3h12v18l-6-4-6 4Z" /></Svg>
);

/** Same ISO 7010 triangle as an outline, for the tab bar. */
export const WarningOutline = (p: P) => (
  <Svg {...p}><path d="M12 3 22 20H2Z" /><path d="M12 9.5v4.5" /><path d="M12 17h.01" /></Svg>
);

/** Trash can: lid, handle, bin with 2 ribs. Takes its colour from the text colour. */
export const Trash = (p: P) => (
  <Svg {...p}><path d="M4 7h16" /><path d="M9 7V4h6v3" /><path d="M6 7l1 13h10l1-13" /><path d="M10 11v6" /><path d="M14 11v6" /></Svg>
);
