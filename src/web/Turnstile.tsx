// Cloudflare Turnstile (chong bot): o kiem tra chi hien khi Cloudflare can khach bam, con lai chay ngam.
// Site key lay tu /api/me (account.ts); khong co key (mock, local khong cau hinh) thi khong hien gi va token rong.
import {forwardRef, useEffect, useImperativeHandle, useRef} from 'react';
import {turnstileSiteKey} from './account';

type Api = {
  render: (el: HTMLElement, o: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: Api;
  }
}

let loading: Promise<Api> | null = null;
function loadApi(): Promise<Api> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => (window.turnstile ? ok(window.turnstile) : fail(new Error('turnstile')));
    s.onerror = () => {
      loading = null;
      fail(new Error('turnstile'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export type TurnstileHandle = {
  /** Lay token hien tai (dung 1 lan) roi lam moi o kiem tra cho lan sau. Rong neu chua co. */
  take: () => string;
};

export const Turnstile = forwardRef<TurnstileHandle, {action: string}>(function Turnstile({action}, ref) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const token = useRef('');
  const key = turnstileSiteKey();

  useImperativeHandle(ref, () => ({
    take: () => {
      const t = token.current;
      token.current = '';
      if (widget.current && window.turnstile) window.turnstile.reset(widget.current);
      return t;
    },
  }));

  useEffect(() => {
    if (!key || !box.current) return;
    let gone = false;
    loadApi().then(
      api => {
        if (gone || !box.current) return;
        widget.current = api.render(box.current, {
          sitekey: key,
          action,
          appearance: 'interaction-only',
          language: 'vi',
          callback: (t: string) => (token.current = t),
          'expired-callback': () => (token.current = ''),
          'error-callback': () => (token.current = ''),
        });
      },
      () => {},
    );
    return () => {
      gone = true;
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [key, action]);

  return key ? <div className="ts-box" ref={box} /> : null;
});
