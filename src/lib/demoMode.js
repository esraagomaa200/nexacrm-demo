// True for the static GitHub Pages demo build (VITE_DEMO=true in .env.production).
// When false, the app talks to the real Express + SQLite backend exactly as before.
export const DEMO_MODE = import.meta.env.VITE_DEMO === "true";
