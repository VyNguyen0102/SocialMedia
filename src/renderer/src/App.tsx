import { useEffect, useState } from 'react';

export function App(): React.JSX.Element {
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void window.api.app.getVersion().then((v) => {
      if (active) setVersion(v);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 24 }}>
      <h1>Social Media Manager</h1>
      <p data-testid="app-version">{version ? `Version ${version}` : 'Loading…'}</p>
    </main>
  );
}
