/** 24x24 stroke icons. */
const PATHS = {
  accounts:
    'M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM20 20v-1.5a3.5 3.5 0 0 0-2.6-3.4M15 4.7a3.5 3.5 0 0 1 0 6.6',
  posts: 'M4 20h16M6 16.5V13L15.5 3.5l3.5 3.5L9.5 16.5H6Z',
  calendar:
    'M4 9.5h16M8 3v4M16 3v4M5.5 5h13A1.5 1.5 0 0 1 20 6.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5Z',
  media:
    'M5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-13A1.5 1.5 0 0 1 5.5 4ZM4 16l4.5-4.5L16 19M13.5 16.5 16 14l4 4M15.5 9.5h.01',
  note: 'M5.5 4h13A1.5 1.5 0 0 1 20 5.5V14l-6 6H5.5A1.5 1.5 0 0 1 4 18.5v-13A1.5 1.5 0 0 1 5.5 4ZM20 14h-4.5a1.5 1.5 0 0 0-1.5 1.5V20M8 9h8M8 13h4',
  jobs: 'M5 5h10v14H5ZM15 10l5-3v10l-5-3',
  connect: 'M9 7V3M15 7V3M6.5 7h11v4a5.5 5.5 0 0 1-11 0ZM12 16.5V21',
  settings:
    'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM9 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  facebook:
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12.5 21v-9.5a2.5 2.5 0 0 1 2.5-2.5h.8M9.8 13.2h5.2',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }): React.JSX.Element {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
