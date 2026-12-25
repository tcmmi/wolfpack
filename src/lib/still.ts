// Motion is off when the system asks for it or when Settings does, and every moving thing asks here.
export const reduced = () => document.documentElement.dataset.still === '1' || matchMedia('(prefers-reduced-motion: reduce)').matches
