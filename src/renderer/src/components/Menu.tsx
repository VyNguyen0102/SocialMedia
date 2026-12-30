import type { ReactNode } from 'react';

interface MenuProps {
  label: ReactNode;
  children: ReactNode;
}

/** Button that opens a small panel. It closes when the focus leaves it or on Escape. */
export function Menu({ label, children }: MenuProps): React.JSX.Element {
  return (
    <details
      className="menu"
      onBlur={(event) => {
        // A click on plain text inside the panel moves the focus nowhere.
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          event.currentTarget.open = false;
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.currentTarget.open = false;
      }}
    >
      <summary className="button">{label}</summary>
      <div className="menu-panel">{children}</div>
    </details>
  );
}
