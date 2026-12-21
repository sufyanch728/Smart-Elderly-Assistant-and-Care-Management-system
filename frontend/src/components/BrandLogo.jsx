import React from 'react';

const SIZE_MAP = {
  sm: { mark: 32, fullHeight: 34, title: 'text-base', sub: 'text-[10px]' },
  md: { mark: 40, fullHeight: 42, title: 'text-lg', sub: 'text-[11px]' },
  lg: { mark: 48, fullHeight: 50, title: 'text-2xl', sub: 'text-xs' },
  xl: { mark: 64, fullHeight: 60, title: 'text-3xl', sub: 'text-xs' },
};

/**
 * Reusable Smart Elderly Care brand logo backed by original SVG assets in /public.
 *
 * @param {object} props
 * @param {'full'|'mark'} [props.variant='full'] - Full horizontal logo or compact icon mark.
 * @param {'sm'|'md'|'lg'|'xl'|number} [props.size='md'] - Preset size or explicit pixel height for the icon mark.
 * @param {'light'|'dark'} [props.theme='light'] - Surface theme ('light' for light backgrounds, 'dark' for deep forest green backgrounds).
 * @param {boolean} [props.showSubtitle=true] - Show subtitle text on the dark-theme full lockup.
 * @param {string} [props.className=''] - Additional CSS classes on the root element.
 * @param {string} [props.label='Smart Elderly Care'] - Accessible label for screen readers.
 * @param {boolean} [props.decorative=false] - Mark as decorative when adjacent text already names the brand.
 */
export function BrandLogo({
  variant = 'full',
  size = 'md',
  theme = 'light',
  showSubtitle = true,
  className = '',
  label = 'Smart Elderly Care',
  decorative = false,
}) {
  const preset = typeof size === 'number' ? null : SIZE_MAP[size] || SIZE_MAP.md;
  const markPx = typeof size === 'number' ? size : preset.mark;
  const fullHeightPx = typeof size === 'number' ? size : preset.fullHeight;

  if (variant === 'mark') {
    return (
      <img
        src="/logo-mark.svg"
        width={markPx}
        height={markPx}
        alt={decorative ? '' : label}
        aria-hidden={decorative ? 'true' : undefined}
        className={`shrink-0 select-none ${className}`}
        style={{ width: markPx, height: markPx }}
      />
    );
  }

  // On light surfaces use the full SVG lockup directly.
  if (theme === 'light') {
    return (
      <img
        src="/logo.svg"
        alt={decorative ? '' : label}
        aria-hidden={decorative ? 'true' : undefined}
        className={`block w-auto max-w-full select-none ${className}`}
        style={{ height: fullHeightPx }}
      />
    );
  }

  // On dark forest surfaces pair the SVG mark with high-contrast wordmark text.
  return (
    <span
      className={`inline-flex items-center gap-3 min-w-0 select-none ${className}`}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? 'true' : undefined}
    >
      <img
        src="/logo-mark.svg"
        width={markPx}
        height={markPx}
        alt=""
        aria-hidden="true"
        className="shrink-0 ring-1 ring-white/15 rounded-[24%]"
        style={{ width: markPx, height: markPx }}
      />
      <span className="min-w-0 leading-tight">
        <span
          className={`block font-extrabold tracking-tight text-white truncate ${
            preset ? preset.title : 'text-lg'
          }`}
        >
          Smart Elderly Care
        </span>
        {showSubtitle && (
          <span
            className={`block font-semibold uppercase tracking-[0.08em] text-brand-mint mt-0.5 truncate ${
              preset ? preset.sub : 'text-[10px]'
            }`}
          >
            Care Management
          </span>
        )}
      </span>
    </span>
  );
}

export default BrandLogo;
