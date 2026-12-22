import { useEffect, useState } from 'react';

/**
 * Phone-sized screen (under 768px wide): the dashboard switches to its phone layout (one screen at a time,
 * bottom bar). Computers and tablets never match, so their layout is untouched.
 */
export const PHONE_QUERY = '(max-width: 767px)';
const mq = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(PHONE_QUERY) : null);

export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(() => !!mq()?.matches);
  useEffect(() => {
    const m = mq();
    if (!m) return;
    const on = () => setPhone(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return phone;
}

export const isPhoneNow = () => !!mq()?.matches;
