import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 20, children, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      aria-hidden
      {...props}
    >
      {children}
    </svg>
  );
}

export const SearchIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="9" cy="9" r="6" />
    <path d="M13.5 13.5L18 18" />
  </Svg>
);
export const UserIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="10" cy="7" r="3.5" />
    <path d="M3 17.5c0-3.6 3.1-6 7-6s7 2.4 7 6" />
  </Svg>
);
export const HeartIcon = ({ filled, ...p }: IconProps & { filled?: boolean }) => (
  <Svg {...p} fill={filled ? 'currentColor' : 'none'}>
    <path d="M10 17s-7-4.4-7-9.2A3.8 3.8 0 0110 6a3.8 3.8 0 017 2.8C17 12.6 10 17 10 17z" />
  </Svg>
);
export const BagIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 6h12l1 11H3L4 6z" />
    <path d="M7 6V5a3 3 0 016 0v1" />
  </Svg>
);
export const MenuIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 6.5h14M3 13.5h14" />
  </Svg>
);
export const CloseIcon = (p: IconProps) => (
  <Svg {...p} viewBox="0 0 18 18">
    <path d="M3 3l12 12M15 3L3 15" />
  </Svg>
);
export const EyeIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M1.5 10S5 4 10 4s8.5 6 8.5 6-3.5 6-8.5 6S1.5 10 1.5 10z" />
    <circle cx="10" cy="10" r="2.5" />
  </Svg>
);
export const ArrowRightIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 10h13M11 5l5 5-5 5" />
  </Svg>
);
export const StarIcon = (p: IconProps) => (
  <Svg {...p} fill="currentColor" strokeWidth="0">
    <path d="M10 1.5l2.6 5.5 6 .8-4.4 4.2 1.1 6L10 15l-5.3 3 1.1-6L1.4 7.8l6-.8L10 1.5z" />
  </Svg>
);

export const InstagramIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.5" y="2.5" width="15" height="15" rx="4" />
    <circle cx="10" cy="10" r="3.5" />
    <circle cx="14.6" cy="5.4" r=".6" fill="currentColor" />
  </Svg>
);
export const FacebookIcon = (p: IconProps) => (
  <Svg {...p}>
    <path d="M11.5 18v-7h2.3l.4-2.8h-2.7V6.5c0-.8.3-1.4 1.4-1.4h1.4V2.6A17 17 0 0012.3 2.5c-2.1 0-3.6 1.3-3.6 3.7v2H6.3V11h2.4v7" />
  </Svg>
);
export const PinterestIcon = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="10" cy="10" r="7.5" />
    <path d="M9 14.5l1.6-7.2M8.2 9.3c-.4-1.5.9-2.6 2.1-2.4 1.6.3 1.8 2.4.8 3.6-.6.7-1.6.8-2.1.2" />
  </Svg>
);
export const YoutubeIcon = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2" y="4.5" width="16" height="11" rx="3" />
    <path d="M8.5 7.5v5l4.2-2.5-4.2-2.5z" fill="currentColor" />
  </Svg>
);

export const SOCIAL_ICONS = {
  Instagram: InstagramIcon,
  Facebook: FacebookIcon,
  Pinterest: PinterestIcon,
  YouTube: YoutubeIcon,
} as const;
