const icons = {
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5M19 5l-1.5 1.5M5 19l1.5-1.5M19 19l-1.5-1.5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  moon: 'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z',
  image: 'M3 5h18v14H3zM3 17l6-6 5 5 3-3 4 4M17 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0',
  refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  alert: 'M12 7v6m0 3v.5M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',
  expand: 'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5',
  shrink: 'M8 4v5H3m13-5v5h5M8 20v-5H3m13 5v-5h5',
  eye: 'M2 12q10-15 20 0-10 15-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  check: 'M4 12l5 5L20 6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  copy: 'M9 9h11v12H9zM15 6V3H4v12h2',
  pulse: 'M2 12h5l3-8 4 16 3-8h5',
  layers: 'M2 8l10-5 10 5-10 5ZM2 12l10 5 10-5M2 16l10 5 10-5',
}
export function Icon({name}: {name: keyof typeof icons}) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
    <path d={icons[name]} />
  </svg>
}
