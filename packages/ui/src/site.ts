/// <reference types="vite/client" />

const setting = (value: unknown) => (typeof value === 'string' && value.trim()) || null

/** Set when the website is built (see .env.example). Null when not set. */
export const SITE = {
  business: setting(import.meta.env.VITE_BUSINESS_NAME),
  address: setting(import.meta.env.VITE_BUSINESS_ADDRESS),
  email: setting(import.meta.env.VITE_SUPPORT_EMAIL),
  installUrl: setting(import.meta.env.VITE_INSTALL_URL),
}

export const ISSUES_URL = 'https://github.com/Mr-Roninx/Esc/issues'
