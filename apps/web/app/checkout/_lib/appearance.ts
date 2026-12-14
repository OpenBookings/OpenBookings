import type { Appearance, CustomFontSource } from '@stripe/stripe-js';

/**
 * Stripe's payment form, dressed as the rest of checkout: smoked glass over the
 * hotel's photograph (DESIGN_SYSTEM.md §3.2).
 *
 * The form renders in Stripe's cross-origin iframe, so neither our CSS nor our
 * custom properties reach it. Everything it needs is passed across here, and
 * the values match `.checkout-glass` in globals.css so our fields and Stripe's
 * read as one form.
 *
 * The Elements SDK checkout uses (`CheckoutElementsProvider` →
 * `elementsOptions`) takes the full Appearance, `rules` included: only the
 * embedded Checkout Form is limited to variables.
 */

/** White at these strengths, as in `.checkout-glass`. */
const FIELD_FILL = 'rgba(255, 255, 255, 0.06)';
const FIELD_EDGE = 'rgba(255, 255, 255, 0.18)';
const FOCUS_EDGE = 'rgba(255, 255, 255, 0.85)';
const LABEL = 'rgba(255, 255, 255, 0.72)';
const DANGER = '#ff8a80';

/**
 * The iframe can't see our next/font copy, and loading Google Fonts there would
 * hand the guest's IP address to Google. So Stripe fetches Libre Franklin from
 * us: public/fonts, SIL Open Font License (libre-franklin-OFL.txt beside it).
 */
export function stripeFonts(origin: string): CustomFontSource[] {
  const face = (file: string, unicodeRange: string): CustomFontSource => ({
    family: 'Libre Franklin',
    src: `url(${origin}/fonts/${file}) format('woff2')`,
    weight: '400 600',
    display: 'swap',
    unicodeRange,
  });
  return [
    face(
      'libre-franklin-latin.woff2',
      'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD'
    ),
    face(
      'libre-franklin-latin-ext.woff2',
      'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF'
    ),
  ];
}

export const STRIPE_APPEARANCE: Appearance = {
  theme: 'night',
  variables: {
    colorPrimary: '#ffffff',
    // Solid, for what Stripe draws on its own (menus, the loader): the glass
    // card's colour over a dark photograph. The fields themselves use `rules`.
    colorBackground: '#1c1c21',
    colorText: '#ffffff',
    colorTextSecondary: LABEL,
    colorTextPlaceholder: 'rgba(255, 255, 255, 0.42)',
    colorDanger: DANGER,
    iconColor: LABEL,
    fontFamily: "'Libre Franklin', system-ui, sans-serif",
    // 16px: a smaller field makes iPhones zoom in when it's tapped.
    fontSizeBase: '16px',
    borderRadius: '12px',
    spacingUnit: '4px',
    logoColor: 'dark',
  },
  rules: {
    '.Input': { backgroundColor: FIELD_FILL, border: `1px solid ${FIELD_EDGE}`, boxShadow: 'none' },
    '.Input:focus': { border: `1px solid ${FOCUS_EDGE}`, boxShadow: '0 0 0 3px rgba(255, 255, 255, 0.14)' },
    '.Input--invalid': { border: `1px solid ${DANGER}`, boxShadow: 'none' },
    '.Label': { color: LABEL, fontSize: '13px' },
    '.Tab': { backgroundColor: 'rgba(255, 255, 255, 0.04)', border: `1px solid ${FIELD_EDGE}`, boxShadow: 'none', color: LABEL },
    '.Tab:hover': { color: '#ffffff' },
    '.Tab--selected': { backgroundColor: 'rgba(255, 255, 255, 0.1)', border: `1px solid ${FOCUS_EDGE}`, boxShadow: 'none', color: '#ffffff' },
    '.Tab--selected:focus': { boxShadow: '0 0 0 3px rgba(255, 255, 255, 0.14)' },
    '.TabIcon': { fill: LABEL },
    '.TabIcon--selected': { fill: '#ffffff' },
    '.Error': { color: DANGER },
  },
};
