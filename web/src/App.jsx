import { Link, Route, Routes, useLocation } from 'react-router';
import { Letter } from './components.jsx';
import { CreatePage } from './pages/CreatePage.jsx';
import { ReadPage } from './pages/ReadPage.jsx';
import { ReceiptPage } from './pages/ReceiptPage.jsx';

export function App() {
  // La clave va después del #, que el navegador nunca envía al servidor.
  const { hash, key } = useLocation();
  const secret = hash.slice(1);
  return (
    <>
      <header className="top">
        <Link to="/" className="brand"><img src="/icono.svg" alt="" width="30" height="30" />Secretos de un solo uso</Link>
        <a href="https://github.com/nicolasignaciomunoznunez/secretos-un-solo-uso">Código</a>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<CreatePage key={key} />} />
          <Route path="/s" element={<ReadPage key={secret} linkKey={secret} />} />
          <Route path="/r" element={<ReceiptPage key={secret} receipt={secret} />} />
          <Route path="*" element={<Letter title="Esta página no existe"><p><Link to="/">Crear un secreto</Link></p></Letter>} />
        </Routes>
      </main>
    </>
  );
}
