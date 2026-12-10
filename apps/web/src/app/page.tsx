'use client';

import React, { useEffect, useState } from 'react';
import type { UserDTO } from '@virallens/shared';
import { AuthCard } from '@/components/AuthCard';
import { Workspace } from '@/components/Workspace';
import { getMe, getStoredToken } from '@/lib/api';

export default function HomePage() {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setChecking(false);
      return;
    }
    getMe()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setChecking(false));
  }, []);

  if (checking) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 text-sm text-slate-400">
        Loading private workspace...
      </main>
    );
  }

  if (!user) {
    return <AuthCard onAuthenticated={setUser} />;
  }

  return <Workspace user={user} onLoggedOut={() => setUser(null)} />;
}
