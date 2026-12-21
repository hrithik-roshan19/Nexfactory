const configured = import.meta.env.VITE_API_URL?.trim();
export const API_URL = (configured || (import.meta.env.DEV ? 'http://localhost:5000' : '')).replace(/\/+$/, '');
