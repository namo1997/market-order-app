import React, { useEffect, useState } from 'react';
import Book from './pages/Book.jsx';
import Staff from './pages/Staff.jsx';
import Settings from './pages/Settings.jsx';
import { useKeyboardInset } from './hooks.js';

const route = () => window.location.pathname.replace(/\/+$/, '') || '/';

export default function App() {
  const [path, setPath] = useState(route());
  useKeyboardInset();
  useEffect(() => {
    const on = () => setPath(route());
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  if (path === '/staff/settings') return <Settings />;
  if (path.startsWith('/staff')) return <Staff />;
  return <Book />;
}
