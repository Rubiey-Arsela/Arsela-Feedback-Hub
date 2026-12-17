import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Admin } from './admin';
import { request, type Config } from './api';
import { Directory } from './directory';

function App() {
  const [config, setConfig] = useState<Config | null>(null);
  const [error, setError] = useState(false);
  const load = () =>
    request<Config>('GET', '/api/config')
      .then((c) => {
        setConfig(c);
        setError(false);
      })
      .catch(() => setError(true));
  useEffect(() => void load(), []);

  if (error)
    return (
      <div class="page">
        <div class="panel">
          <p class="alert alert-error" role="alert">
            Arsela App Hub could not load. Check your connection and{' '}
            <button type="button" class="btn-link" onClick={load}>
              try again
            </button>
            .
          </p>
        </div>
      </div>
    );
  if (!config) return <p class="loading muted">Loading…</p>;
  const isAdmin = location.pathname.replace(/\/+$/, '') === '/admin';
  document.title = isAdmin ? 'Manage apps · Arsela App Hub' : 'Arsela App Hub';
  return isAdmin ? <Admin config={config} onAuthChange={load} /> : <Directory config={config} onAuthChange={load} />;
}

render(<App />, document.getElementById('app')!);
