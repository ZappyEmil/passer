/** One hand, one stroke. 24 px grid, 1.75 px line, round ends. */
import type { ComponentChildren } from "preact";

const P: Record<string, ComponentChildren> = {
  pole: <path d="M8 3v18M16 3v18M8 8h8M8 8l2.4-1.8M8 8l2.4 1.8M16 8l-2.4-1.8M16 8l-2.4 1.8" />,
  edge: <path d="M3 15.5 21 8.5M3 15.5V20M21 8.5V13M8 13.6v2.6M13 11.6v2.6" />,
  hole: <><circle cx="12" cy="12" r="7.5" /><path d="M12 12h7.5M12 10.5v3M10.5 12h3" /></>,
  point: <path d="M12 3v5M12 16v5M3 12h5M16 12h5M12 12h.01" />,
  block: <path d="m12 3 8 4.3v9.4L12 21l-8-4.3V7.3zM4 7.3l8 4.3 8-4.3M12 11.6V21" />,
  distance: <path d="M4 6v12M20 6v12M4 12h16M4 12l3-2.4M4 12l3 2.4M20 12l-3-2.4M20 12l-3 2.4" />,
  camera: <><path d="M4 8h3.2L9 5h6l1.8 3H20v11H4z" /><circle cx="12" cy="13" r="3.4" /></>,
  orbit: <><path d="m12 7 4.5 2.4v5L12 17l-4.5-2.6v-5z" /><path d="M7.5 9.4 12 12l4.5-2.6M12 12v5M3.5 9.5C4.800 5.600 8 3 12 3M20.500 14.500C19.200 18.400 16 21 12 21M12 3l-2.400-1M12 21l2.400 1" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  check: <path d="m5 12.500 4.500 4.500L19 7.500" />,
  trash: <path d="M5 7h14M9.500 7V4.500h5V7M7 7l.8 12.500h8.400L17 7M10.300 10.500v5.500M13.700 10.500v5.500" />,
  ruler: <path d="m3.500 15.500 12-12 5 5-12 12zM7 12l2 2M10 9l3 3M13 6l2 2" />,
  caliper: <path d="M3 6h18M3 9.500h18M5 9.500V19l2.500-3V9.500M12.500 9.500V16L15 19V9.500M18 6v3.500M9.500 6v1.500M14 6v1.500" />,
  gauge: <path d="M5 3v18h14V3M8.500 3l1.800 12h3.400L15.500 3M16.500 7H19M16.500 11H19M16.500 15H19" />,
  download: <path d="M12 4v11M7.500 11l4.500 4.500 4.500-4.500M5 20h14" />,
  copy: <path d="M9 9h11v11H9zM5.500 15H4V4h11v1.500" />,
  sheet: <><path d="M5 3h14v18H5z" /><path d="M8 6h2v2H8zM14 6h2v2h-2zM8 16h2v2H8zM14 16h2v2h-2z" /></>,
  file: <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6" />,
  arrow: <path d="M4 12h15M13.500 6.500 19 12l-5.500 5.500" />,
  clamp: <path d="M8 6.500a5.500 5.500 0 1 0 0 11M16 17.500a5.500 5.500 0 1 0 0-11M8 6.500V4H5M8 17.500V20H5M16 6.500V4h3M16 17.500V20h3" />,
  saddle: <><circle cx="9" cy="12" r="5" /><path d="M20 5v14h-3.500L12.800 12 16.500 5zM6 4.500h9M6 19.500h9" /></>,
  plate: <><path d="M6 3h12v18H6z" /><circle cx="12" cy="7.500" r="1.600" /><path d="M10.400 15.500a1.600 1.600 0 0 1 3.200 0v1.500a1.600 1.600 0 0 1-3.200 0z" /></>,
  pad: <path d="M4 4v16M7 5h6v14H7zM7 8.500l6-2M7 12.500l6-2M7 16.500l6-2M16 12h4" />,
  clip: <path d="M3 10h11v4H3M17.500 5.500H6.500V8M17.500 5.500v13h-11M9 18.500V16M7.500 16h3" />,
  hook: <path d="M6 3v10a5 5 0 0 0 10 0v-2M4 3h4" />,
  ring: <><circle cx="14" cy="12" r="6.500" /><path d="M3 7v10M3 12h4.500" /></>,
  basket: <path d="M4 4v15h16V9M4 12.500h16" />,
  tray: <path d="M2.500 9h4v9h11V9h4M9 5.500h6V14H9z" />,
  face: <><rect x="3" y="6" width="18" height="12" rx="2.5" /><path d="M3 2.500h18M3 1.500v2M21 1.500v2" /></>,
  detail: <><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M6.500 8h8v6.500h-8zM18 9v.01M18 13v.01" /></>,
  case: <><rect x="3" y="5" width="18" height="14" rx="3" /><rect x="6.500" y="8.500" width="8" height="7" rx="1" /><circle cx="18" cy="12" r="1" /></>,
  holder: <path d="M4 3v18M4 19h12v-8M7.500 4.500h5V16h-5zM1.500 7H4M1.500 17H4" />,
  stand: <path d="M3 20h18M7 20 11.500 5l3 .9L10.500 20M16.500 20l-4-6.500" />,
  hood: <path d="M3 7.500 6 4h12l3 3.500V17l-3 2V7H6v12l-3-2zM6 19h12" />,
  guards: <path d="M4 9V7a3 3 0 0 1 3-3h2M15 4h2a3 3 0 0 1 3 3v2M20 15v2a3 3 0 0 1-3 3h-2M9 20H7a3 3 0 0 1-3-3v-2" />,
  template: <><path d="M3 5h18v14H3z" stroke-dasharray="2.600 2.600" /><path d="M7 9h6v6H7z" /><circle cx="17" cy="12" r="1.300" /></>,
  cover: <><rect x="3" y="5" width="18" height="14" rx="2" /><rect x="7" y="9" width="10" height="6" rx="1" stroke-dasharray="2 2.400" /></>,
  bin: <path d="M2.500 7h19M5.500 7v12h13V7M5.500 12.500h13" />,
  plug: <path d="M5 6.500h14V10H5zM8 10v9h8v-9M8 13h8M8 16h8" />,
  grommet: <><circle cx="12" cy="12" r="8.500" /><circle cx="12" cy="12" r="4.500" /><path d="M12 3.500v4" /></>,
  sleeve: <><ellipse cx="12" cy="5.500" rx="7" ry="2.800" /><ellipse cx="12" cy="5.500" rx="3.500" ry="1.300" /><path d="M5 5.500v13c0 1.500 3.100 2.800 7 2.800s7-1.300 7-2.800v-13" /></>,
  cap: <path d="M5 12V8c0-2.500 3.100-4 7-4s7 1.500 7 4v4M5 12c0 1.500 3.100 2.500 7 2.500s7-1 7-2.500M8 14v7M16 14v7" />,
  snap: <path d="M7.200 5.500a7 7 0 1 0 9.600 0M5 20.500h14M12 17.600v2.900M7.200 5.500 5.500 4M16.800 5.500 18.500 4" />,
  rail: <path d="M20 5H8a4 4 0 0 0-4 4v6a4 4 0 0 0 4 4h12v-3.500H8.500v-7H20zM11.500 12H21" />,
  apart: <path d="m12 2.500 7 3.500-7 3.500L5 6zM5 18l7 3.500 7-3.500-7-3.500zM12 11v2" />,
  test: <path d="M4 15h16v4H4zM4 9h3M10.500 9h3M17 9h3M4 5h3M10.500 5h3M17 5h3" />,
  mount: <path d="M5 5h14v14H5zM8.500 8.500h.01M15.500 8.500h.01M8.500 15.500h.01M15.500 15.500h.01" />,
  doubt: <path d="M3 9h2.500M8 9h2.500M13 9h2.500M18 9h3M3 15h2.500M8 15h2.500M13 15h2.500M18 15h3M12 3v3M12 18v3" />,
  alert: <path d="M12 4 21 19.500H3zM12 10v4.500M12 17h.01" />,
};
export type IconName = keyof typeof P;

export const Icon = ({ n, s = 20 }: { n: string; s?: number }) => (
  <svg class="icon" width={s} height={s} viewBox="0 0 24 24" aria-hidden="true">{P[n]}</svg>
);

/** A compass drawing its own doubt. */
export const Logo = () => (
  <svg class="logo" width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
    <path d="M5 23.500A13 13 0 0 1 27.500 22" class="arc" />
    <path d="M16 6.500 9.500 27M16 6.500 23 25.500M12.300 18.200h7.800" class="leg" />
    <circle cx="16" cy="5" r="2.600" class="pin-head" />
  </svg>
);
