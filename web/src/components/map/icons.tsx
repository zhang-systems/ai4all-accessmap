/** Workspace icons: 24 px grid, 1.8 px round strokes, currentColor. Decorative unless the caller labels them. */
type P = { className?: string };
const base = (className = "h-5 w-5") => ({
  className,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
});

export const ISearch = ({ className }: P) => (
  <svg {...base(className)}>
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="M15.5 15.5L20 20" />
  </svg>
);
export const IClose = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);
export const IBack = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </svg>
);
export const IMenu = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </svg>
);
export const IDirections = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M12 2.8l9.2 9.2-9.2 9.2L2.8 12z" />
    <path d="M9 14v-2.5a1.5 1.5 0 011.5-1.5H15M13 8l2 2-2 2" />
  </svg>
);
export const ISwap = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M8 4v16M8 4L5 7M8 4l3 3M16 20V4M16 20l-3-3M16 20l3-3" />
  </svg>
);
export const ILayers = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M12 3l9 5-9 5-9-5z" />
    <path d="M3 13l9 5 9-5" />
  </svg>
);
export const IPlus = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const IMinus = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M5 12h14" />
  </svg>
);
export const ILocate = ({ className }: P) => (
  <svg {...base(className)}>
    <circle cx="12" cy="12" r="7" />
    <circle cx="12" cy="12" r="2.5" fill="currentColor" />
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
  </svg>
);
export const IShare = ({ className }: P) => (
  <svg {...base(className)}>
    <circle cx="18" cy="5.5" r="2.5" />
    <circle cx="6" cy="12" r="2.5" />
    <circle cx="18" cy="18.5" r="2.5" />
    <path d="M8.2 10.8l7.6-4M8.2 13.2l7.6 4" />
  </svg>
);
export const IClock = ({ className }: P) => (
  <svg {...base(className)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);
export const IPin = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0113 0c0 5-6.5 11-6.5 11z" />
    <circle cx="12" cy="10" r="2.3" />
  </svg>
);
export const IStreet = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M7 3L4 21M17 3l3 18M12 4v3M12 10.5v3M12 17v3" />
  </svg>
);
export const IHome = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M4 11l8-7 8 7M6 9.5V20h12V9.5" />
  </svg>
);
export const ISliders = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
    <circle cx="15" cy="7" r="2" />
    <circle cx="9" cy="17" r="2" />
  </svg>
);
export const IChevronDown = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);
export const IChevronLeft = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M15 6l-6 6 6 6" />
  </svg>
);
export const IChevronRight = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M9 6l6 6-6 6" />
  </svg>
);
export const IWarning = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M12 4l9 16H3z" />
    <path d="M12 10v4M12 17h.01" />
  </svg>
);
export const IQuestion = ({ className }: P) => (
  <svg {...base(className)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M9.6 9.5a2.5 2.5 0 114 2c-.9.6-1.6 1.1-1.6 2.2M12 16.8h.01" />
  </svg>
);
export const IStairs = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M3 20h5v-5h5v-5h5V5h3" />
  </svg>
);
export const ISlope = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M3 19h18L3 9z" />
  </svg>
);
export const IGlobe = ({ className }: P) => (
  <svg {...base(className)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5z" />
  </svg>
);
export const IBook = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M4 5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5zM4 20.5A2.5 2.5 0 006.5 23H20v-5" />
  </svg>
);
export const IInfo = ({ className }: P) => (
  <svg {...base(className)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5M12 8h.01" />
  </svg>
);
export const ICheck = ({ className }: P) => (
  <svg {...base(className)}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);
export const IWheel = ({ className }: P) => (
  <svg {...base(className)}>
    <circle cx="10" cy="15" r="5.5" />
    <circle cx="11" cy="4" r="1.6" />
    <path d="M11 6.5v5h5l2.5 5.5" />
  </svg>
);
export const IStar = ({ className, filled = false }: P & { filled?: boolean }) => (
  <svg {...base(className)} fill={filled ? "currentColor" : "none"}>
    <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />
  </svg>
);
