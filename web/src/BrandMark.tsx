export default function BrandMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" role="img" aria-label="vitalctl">
      <defs>
        <linearGradient id="vitalctl-bg" x1="6" y1="2" x2="60" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#131922" />
          <stop offset="1" stopColor="#07090d" />
        </linearGradient>
        <linearGradient id="vitalctl-wave" x1="8" y1="18" x2="56" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#22d3ee" />
          <stop offset="0.5" stopColor="#818cf8" />
          <stop offset="1" stopColor="#fb7185" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill="url(#vitalctl-bg)" />
      <path
        d="M10 34.5c4.8-11 11.2-11 16 0h3.2L33 17.5 37.4 49.2 40.6 34.5H54"
        fill="none"
        stroke="url(#vitalctl-wave)"
        strokeWidth="6.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
