export const deviceKind = () => {
  if (/iPad|Tablet/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'tablet';
  return /Mobile|Android|iPhone/i.test(navigator.userAgent) ? 'phone' : 'computer';
};

export function deviceName() {
  try {
    const saved = localStorage.getItem('encryptdrop_name');
    if (saved) return saved.slice(0, 32);
  } catch {}
  return { phone: 'My phone', tablet: 'My tablet', computer: 'My computer' }[deviceKind()];
}

export function invitationCode(value, origin) {
  const raw = value.trim();
  if (/^[a-z0-9]{6}$/i.test(raw)) return raw.toUpperCase();
  try {
    const url = new URL(raw);
    const code = url.searchParams.get('session');
    if (url.origin === origin && code && /^[a-z0-9]{6}$/i.test(code)) return code.toUpperCase();
  } catch {}
  return '';
}

export function webLink(text) {
  if (!/^https?:\/\/\S+$/i.test(text)) return null;
  try {
    const url = new URL(text);
    return url.username || url.password ? null : url.href;
  } catch { return null; }
}
