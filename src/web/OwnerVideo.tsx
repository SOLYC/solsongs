// Video cua chu bai. Link co chu ky chi song 30 phut: mo trang lau roi bam phat thi xin link moi va xem tiep tu cho cu.
import {useEffect, useRef, useState} from 'react';

const expired = (url: string) => {
  const at = Number(new URL(url, location.href).searchParams.get('expires'));
  return at > 0 && at < Date.now();
};

/** `refresh` nap lai trang thai (link tai ve cung moi theo) va tra link phat moi. Doi video khac thi doi `key`. */
export function OwnerVideo({src, refresh}: {src: string; refresh: () => Promise<string | null | undefined>}) {
  // Giu link dang phat: trang nap lai trang thai thi link doi, thay src giua chung se phat lai tu dau
  const [url, setUrl] = useState(src);
  const el = useRef<HTMLVideoElement>(null);
  const resume = useRef<{at: number; play: boolean} | null>(null);
  const busy = useRef(false);
  const renew = () => {
    if (busy.current || !expired(url)) return;
    busy.current = true;
    const v = el.current;
    resume.current = v && {at: v.currentTime, play: !v.paused};
    refresh().then(next => { if (next) setUrl(next); }, () => {}).finally(() => { busy.current = false; });
  };
  useEffect(() => {
    // Quay lai trang sau khi link het han. Dang phat thi thoi, hong moi doi
    const back = () => { if (document.visibilityState === 'visible' && (el.current?.paused ?? true)) renew(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  });
  const loaded = () => {
    const r = resume.current;
    resume.current = null;
    if (!r || !el.current) return;
    if (r.at) el.current.currentTime = r.at;
    if (r.play) void el.current.play().catch(() => {});
  };
  return <video ref={el} src={url} controls playsInline preload="metadata" onError={renew} onLoadedMetadata={loaded} />;
}
