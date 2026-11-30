'use client';
import { useState } from 'react';
import PasswordInput from './password-input';
export default function PlatformLogin() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <main className="platform-admin"><h1>Đăng nhập quản trị nền tảng</h1><p>Tài khoản dành riêng cho quản trị viên SpaCare.</p>
    <form className="panel panel-padded platform-form" onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError('');
      const data = new FormData(event.currentTarget);
      try {
        const response = await fetch('/api/platform/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: data.get('email'), password: data.get('password') }) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error);
        window.location.assign('/platform');
      } catch (error) { setError((error as Error).message || 'Không thể đăng nhập.'); setBusy(false); }
    }}>
      <label>Email quản trị<input name="email" type="email" autoComplete="username" required maxLength={254}/></label>
      <label>Mật khẩu<PasswordInput name="password" autoComplete="current-password" required maxLength={128}/></label>
      {error && <p role="alert">{error}</p>}<button className="primary" disabled={busy}>Đăng nhập</button>
    </form></main>;
}
