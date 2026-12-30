import type { ComponentChildren } from 'preact';

type P = Record<string, unknown>;
const base = (children: ComponentChildren, props: P) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" {...props}>
    {children}
  </svg>
);

export const IconSetup = (p: P) => base([<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12" />, <circle cx="16" cy="6" r="2" />, <circle cx="10" cy="12" r="2" />, <circle cx="18" cy="18" r="2" />], p);
export const IconPorts = (p: P) => base(<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8zM12 17v4" />, p);
export const IconReceiver = (p: P) => base([<path d="M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7" />, <circle cx="12" cy="12" r="1.5" />], p);
export const IconMotors = (p: P) => base([<path d="M12 10c-1-4 0-7 2-7s2 4-2 7zM13.7 13c3.6-1.8 6.6-1.2 7 .8s-3.4 2.6-7-.8zM10.3 13c-3.4 2.8-6.4 2.8-7.2.9s2.6-3.4 7.2-.9z" />, <circle cx="12" cy="12" r="1.6" />], p);
export const IconFailsafe = (p: P) => base([<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" />, <path d="M9 12l2 2 4-4" />], p);
export const IconCompass = (p: P) => base([<circle cx="12" cy="12" r="9" />, <path d="M15.5 8.5l-2 5-5 2 2-5 5-2z" />], p);
export const IconParams = (p: P) => base(<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />, p);
export const IconPid = (p: P) => base(<path d="M3 12c3 0 3-6 6-6s3 12 6 12 3-6 6-6" />, p);
export const IconLogs = (p: P) => base(<path d="M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6" />, p);
export const IconMissions = (p: P) => base([<path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z" />, <circle cx="12" cy="10" r="2" />], p);
export const IconWarn = (p: P) => base([<path d="M12 3l9 16H3z" />, <path d="M12 10v4M12 17h.01" />], { 'stroke-width': 2, ...p });
export const IconInfo = (p: P) => base([<circle cx="12" cy="12" r="9" />, <path d="M12 11v5M12 8h.01" />], { 'stroke-width': 2, ...p });
export const IconDownload = (p: P) => base(<path d="M12 4v11M7 10l5 5 5-5M5 20h14" />, p);
export const IconUpload = (p: P) => base(<path d="M12 20V9M7 14l5-5 5 5M5 4h14" />, p);
export const IconPlug = IconPorts;
export const IconServo = (p: P) => base([<rect x="4" y="8" width="12" height="10" rx="2" />, <circle cx="10" cy="8" r="2.2" />, <path d="M10 8l9-4M18 12h2" />], p);
export const IconFrame = (p: P) => base([<path d="M7 7l10 10M17 7L7 17" />, <circle cx="5.5" cy="5.5" r="2.5" />, <circle cx="18.5" cy="5.5" r="2.5" />, <circle cx="5.5" cy="18.5" r="2.5" />, <circle cx="18.5" cy="18.5" r="2.5" />], p);
export const IconBattery = (p: P) => base([<rect x="3" y="7" width="16" height="10" rx="2" />, <path d="M21 10.5v3M7 10v4M10.5 10v4" />], p);
export const IconRtk = (p: P) => base([<path d="M12 21v-6" />, <circle cx="12" cy="12" r="3" />, <path d="M6.3 6.3a8 8 0 0 0 0 11.4M17.7 6.3a8 8 0 0 1 0 11.4M3.5 3.5a12 12 0 0 0 0 17M20.5 3.5a12 12 0 0 1 0 17" />], p);
export const IconChip = (p: P) => base([<rect x="6" y="6" width="12" height="12" rx="2" />, <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />, <path d="M10 12l2-2 2 2M12 10v5" />], p);
export const IconBug = (p: P) => base([<rect x="7" y="8" width="10" height="12" rx="5" />, <path d="M9 8V6a3 3 0 016 0v2M3 13h4M17 13h4M4 7l3 2M20 7l-3 2M4 19l3-2M20 19l-3-2M12 12v6" />], p);
