import { useEffect, useRef } from 'react';
import { flushQueue } from './watch';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth';
import { getVaultToken, setVaultToken } from './api';
import Vault from './pages/Vault';
import Navbar from './components/Navbar';
import BackHandler from './components/BackHandler';
import Login from './pages/Login';
import Home from './pages/Home';
import Browse from './pages/Browse';
import TitlePage from './pages/Title';
import Watch from './pages/Watch';
import Account from './pages/Account';
import Admin from './pages/Admin';
import Stats from './pages/Stats';
import Download from './pages/Download';
import Offline from './pages/Offline';

export default function App() {
  const { user, ready, offline } = useAuth();
  const loc = useLocation();

  useEffect(() => {
    // statistiche e punti di visione fatti offline: si inviano appena il server risponde
    const go = () => { void flushQueue(); };
    go();
    window.addEventListener('online', go);
    const t = window.setInterval(go, 60000);
    return () => { window.removeEventListener('online', go); window.clearInterval(t); };
  }, [user]);

  // sezione privata: si richiude uscendone, cambiando account o lasciando l'app in secondo piano
  const path = useRef(loc.pathname);
  path.current = loc.pathname;
  useEffect(() => { if (!loc.pathname.startsWith('/vault')) setVaultToken(null); }, [loc.pathname]);
  useEffect(() => { setVaultToken(null); }, [user?.id]);
  useEffect(() => {
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
      // durante la riproduzione no: il lettore Android mette l'app in secondo piano
      if (hiddenAt && Date.now() - hiddenAt > 60000 && getVaultToken() && !path.current.startsWith('/vault/watch')) {
        setVaultToken(null);
        window.dispatchEvent(new Event('mv-vault-locked'));
      }
      hiddenAt = 0;
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  if (!ready) return <div className="splash"><div className="logo">MYVIDEO</div></div>;
  if (!user) return loc.pathname === '/download' ? <Download /> : <Login />;

  const bare = loc.pathname.startsWith('/watch') || loc.pathname.startsWith('/vault');
  return (
    <>
      <BackHandler />
      {!bare && <Navbar />}
      <Routes>
        <Route path="/" element={offline ? <Navigate to="/offline" replace /> : <Home />} />
        <Route path="/browse/:kind" element={<Browse />} />
        <Route path="/list" element={<Browse mode="list" />} />
        <Route path="/search" element={<Browse mode="search" />} />
        <Route path="/title/:id" element={<TitlePage />} />
        <Route path="/watch/:fileId" element={<Watch />} />
        <Route path="/stats" element={<Stats />} />
        <Route path="/download" element={<Download />} />
        <Route path="/offline" element={<Offline />} />
        <Route path="/account" element={<Account />} />
        <Route path="/vault/*" element={<Vault />} />
        <Route path="/admin" element={user.role === 'admin' ? <Admin /> : <Navigate to="/" />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </>
  );
}
