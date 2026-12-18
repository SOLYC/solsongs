// Cloudflare Turnstile (chong bot): o kiem tra chi hien khi Cloudflare can khach bam, con lai chay ngam.
// Site key lay tu /api/me (account.ts); khong co key (mock, local khong cau hinh) thi khong hien gi va token rong.
import {forwardRef, useEffect, useImperativeHandle, useRef, useState} from 'react';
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

/** Cho token toi da bao lau khi khach bam gui truoc luc Cloudflare kiem tra ngam xong. */
const WAIT_MS = 15_000;
/** Qua lau chua tai duoc script cua Cloudflare thi coi nhu bi chan. */
const LOAD_MS = 10_000;

export type TurnstileHandle = {
  /**
   * Lay token (dung 1 lan) roi lam moi o kiem tra cho lan sau.
   * Chua co token (khach bam qua nhanh, vua lam moi sau lan gui truoc) thi cho toi da 15 giay; het gio tra rong.
   */
  take: () => Promise<string>;
};

export const Turnstile = forwardRef<TurnstileHandle, {action: string}>(function Turnstile({action}, ref) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const token = useRef('');
  const waiters = useRef<((t: string) => void)[]>([]);
  // Kiem tra ngam loi (trinh duyet chan, mang) thi hien o ra de khach thay va bam lai
  const [shown, setShown] = useState(false);
  // Khong tai duoc script cua Cloudflare (trinh chan quang cao, mang chan): bao cho khach, khong cho vo ich
  const [blocked, setBlocked] = useState(false);
  const isBlocked = useRef(false);
  const key = turnstileSiteKey();

  const got = (t: string) => {
    token.current = t;
    if (!t) return;
    for (const w of waiters.current.splice(0)) w(t);
  };

  useImperativeHandle(ref, () => ({
    take: async () => {
      if (!key || isBlocked.current) return '';
      let t = token.current;
      if (!t) {
        t = await new Promise<string>(ok => {
          const done = (v: string) => {
            window.clearTimeout(timer);
            ok(v);
          };
          const timer = window.setTimeout(() => {
            waiters.current = waiters.current.filter(w => w !== done);
            ok('');
          }, WAIT_MS);
          waiters.current.push(done);
        });
      }
      token.current = '';
      if (widget.current && window.turnstile) window.turnstile.reset(widget.current);
      return t;
    },
  }));

  useEffect(() => {
    if (!key || !box.current) return;
    let gone = false;
    const markBlocked = () => {
      if (gone || isBlocked.current) return;
      isBlocked.current = true;
      setBlocked(true);
      for (const w of waiters.current.splice(0)) w('');
    };
    // Script bi chan co khi khong bao loi ma treo mai: qua 10 giay chua tai xong thi coi nhu bi chan
    const slow = window.setTimeout(() => {
      if (!window.turnstile) markBlocked();
    }, LOAD_MS);
    loadApi().then(
      api => {
        if (gone || !box.current) return;
        // Tai cham nhung van tai duoc: bo thong bao bi chan
        isBlocked.current = false;
        setBlocked(false);
        widget.current = api.render(box.current, {
          sitekey: key,
          action,
          appearance: shown ? 'always' : 'interaction-only',
          language: 'vi',
          callback: (t: string) => got(t),
          'expired-callback': () => (token.current = ''),
          'error-callback': () => {
            token.current = '';
            setShown(true);
          },
        });
      },
      markBlocked,
    );
    return () => {
      gone = true;
      window.clearTimeout(slow);
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [key, action, shown]);

  if (!key) return null;
  return (
    <>
      <div className="ts-box" ref={box} />
      {blocked && (
        <p className="ts-blocked" role="alert">
          Không tải được bước kiểm tra chống bot của Cloudflare. Nếu bạn đang dùng trình chặn quảng cáo, hãy tắt nó cho trang này rồi tải lại trang.
        </p>
      )}
    </>
  );
});
