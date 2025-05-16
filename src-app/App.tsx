import { useState } from 'react';
import { startLongTaskAsync } from './utils';

const App: React.FC = () => {
  const [pct, setPct] = useState(0);
  const [busy, setBusy] = useState(false);

  const handleClick = async () => {
    setBusy(true);
    setPct(0);
    await startLongTaskAsync(setPct);
    setBusy(false);
    alert('All done!');
  };

  return (
    <div className="app">
      <h1>Hello, world!!</h1>
      <p>Welcome to your Vite + React + TypeScript app!</p>
      <div>
        <button onClick={handleClick} disabled={busy}>
          {busy ? `Working… ${pct}%` : 'Start Long Task'}
        </button>
      </div>
    </div>
  );
};

export default App;
