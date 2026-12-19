// Original mark: three claw slashes. Not derived from any existing brand.
export function LogoMark({ size = 28 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="Wolverine AI" className="shrink-0">
      <rect width="64" height="64" rx="12" fill="#0E1218" stroke="#263041" strokeWidth="2" />
      <g stroke="#D9A441" strokeWidth="6" strokeLinecap="round" fill="none">
        <path d="M20 14 L32 50" />
        <path d="M30 12 L42 48" />
        <path d="M40 14 L52 50" opacity=".75" />
      </g>
    </svg>
  );
}

export function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark />
      <span className="text-[17px] font-semibold tracking-tight text-[#EDEFF3]">
        Wolverine<span className="text-gold"> AI</span>
      </span>
    </span>
  );
}
