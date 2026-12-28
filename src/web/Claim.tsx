// Trang /khieu-nai (mockup mockups/khieu-nai.html): form khieu nai dich vu & thanh toan hoac ban quyen & noi dung.
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {CLAIM_FILE_TYPES, CLAIM_ISSUES, CLAIM_KINDS, CLAIM_LIMITS as L, CLAIMANT_ROLES, type ClaimInput, type ClaimKind} from '../shared/claims';
import type {OrderView} from '../shared/catalog';
import {fetchMe, fetchSongs, isEmail, normEmail, type User} from './account';
import {MOCK} from './api';
import {CO, PageNav, SolycLegal} from './Solyc';
import {readPrefill, savePrefill} from './supportApi';
import {Turnstile, type TurnstileHandle} from './Turnstile';

type Done = {id: string; email: string};

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const dateVn = (t: number) => new Date(t).toLocaleDateString('vi-VN', {day: '2-digit', month: '2-digit', year: 'numeric'});

async function sendClaim(input: ClaimInput, files: File[], turnstile: string): Promise<Done> {
  if (MOCK) {
    await new Promise(r => setTimeout(r, 600));
    return {id: 'KN-261218-4F7Q', email: input.email};
  }
  const fd = new FormData();
  fd.append('data', JSON.stringify(input));
  for (const f of files) fd.append('files', f, f.name);
  const r = await fetch('/api/claims', {method: 'POST', headers: {'X-Turnstile': turnstile}, body: fd});
  const j = (await r.json().catch(() => null)) as {id?: string; email?: string; error?: string} | null;
  if (!r.ok || !j?.id) throw new Error(j?.error ?? 'Chưa gửi được khiếu nại. Thử lại sau ít phút hoặc gửi email tới support@solsong.ai.');
  return {id: j.id, email: j.email ?? input.email};
}

export function Claim({onHome, onCreate}: {onHome: () => void; onCreate: () => void}) {
  const [user, setUser] = useState<User | null>(null);
  const [songs, setSongs] = useState<OrderView[]>([]);
  // Tu doan chat voi tro ly ho tro: dien san, khach xem lai roi tu gui
  const [pre, setPre] = useState(readPrefill);
  const [kind, setKind] = useState<ClaimKind>(() => (!pre && new URLSearchParams(location.search).get('loai') === 'ban-quyen' ? 'copyright' : 'service'));
  const [issue, setIssue] = useState(pre?.issue ?? '');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [orderRef, setOrderRef] = useState(pre?.orderId ?? '');
  const [desc, setDesc] = useState(pre?.description.slice(0, L.descMax) ?? '');
  const [links, setLinks] = useState('');
  const [work, setWork] = useState('');
  const [role, setRole] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [consent, setConsent] = useState(false);
  const [truthful, setTruthful] = useState(false);
  const [takedown, setTakedown] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [ready, setReady] = useState(false);
  const human = useRef<TurnstileHandle>(null);
  const fileIn = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = 'Khiếu nại · Solsong';
    savePrefill();
    fetchMe()
      .then(async r => {
        setUser(r.user);
        if (r.user) {
          setName(n => n || r.user!.name);
          setSongs(await fetchSongs([]).catch(() => []));
        }
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  const pickKind = (k: ClaimKind) => {
    setKind(k);
    setIssue('');
    setErr('');
  };

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const next = [...files];
    for (const f of Array.from(list)) {
      if (next.length >= L.files) return setErr(`Tối đa ${L.files} ảnh.`);
      if (!CLAIM_FILE_TYPES.includes(f.type)) return setErr('Chỉ nhận ảnh JPG, PNG, WEBP hoặc HEIC.');
      if (f.size > L.fileBytes) return setErr(`"${f.name}" lớn hơn 5 MB.`);
      next.push(f);
    }
    setErr('');
    setFiles(next);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const em = user?.email ?? normEmail(email);
    const problem =
      !issue ? 'Chọn vấn đề gặp phải.'
      : name.trim().length < 2 ? 'Nhập họ tên.'
      : !isEmail(em) ? 'Email chưa đúng định dạng.'
      : kind === 'copyright' && !links.trim() ? 'Dán link nội dung trên Solsong.'
      : kind === 'copyright' && work.trim().length < 5 ? 'Mô tả tác phẩm gốc của bạn.'
      : kind === 'copyright' && !role ? 'Chọn bạn là ai với tác phẩm này.'
      : desc.trim().length < L.descMin ? `Mô tả cần ít nhất ${L.descMin} ký tự.`
      : kind === 'copyright' && !(truthful && takedown) ? 'Cần xác nhận 2 cam kết về bản quyền.'
      : !consent ? 'Cần đồng ý cho dùng thông tin để xử lý khiếu nại.'
      : '';
    if (problem) return setErr(problem);
    setErr('');
    setBusy(true);
    const input: ClaimInput = {
      kind,
      issue,
      name: name.trim(),
      email: em,
      phone: phone.trim() || undefined,
      orderRef: orderRef.trim() || undefined,
      description: desc.trim(),
      consent,
      ...(kind === 'copyright' ? {links: links.trim(), work: work.trim(), role, truthful, takedown} : {}),
    };
    try {
      setDone(await sendClaim(input, files, (await human.current?.take()) ?? ''));
      window.scrollTo({top: 0, behavior: 'smooth'});
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setDone(null);
    setPre(null);
    setIssue('');
    setDesc('');
    setLinks('');
    setWork('');
    setRole('');
    setFiles([]);
    setOrderRef('');
    setConsent(false);
    setTruthful(false);
    setTakedown(false);
  };

  return (
    <main className="home ab kn">
      <PageNav onHome={onHome} onCreate={onCreate} />
      <header className="ab-hero">
        <div className="k">Hỗ trợ khách hàng</div>
        <h1>
          Gửi <em>khiếu nại</em>
        </h1>
        <p>Có điều gì chưa ổn với bài hát, đơn hàng hay nội dung trên Solsong? Hãy cho chúng tôi biết, chúng tôi sẽ phản hồi qua email.</p>
      </header>
      <div className="kn-body">
        {done ? (
          <div className="kn-card kn-done" role="status">
            <div className="tick" aria-hidden="true">✓</div>
            <h2>Đã nhận khiếu nại của bạn</h2>
            <p>Mã khiếu nại của bạn:</p>
            <div className="kn-code">{done.id}</div>
            <p>
              Chúng tôi đã gửi email xác nhận tới <b>{done.email}</b> và sẽ phản hồi trong khoảng 12 giờ làm việc. Khi liên hệ lại, hãy nhắc mã này.
            </p>
            <div className="kn-act">
              <button className="kn-btn" type="button" onClick={onHome}>
                Về trang chủ
              </button>
              <button className="kn-ghost" type="button" onClick={reset}>
                Gửi khiếu nại khác
              </button>
            </div>
          </div>
        ) : (
          <form className="kn-card" onSubmit={submit} noValidate>
            <h2>Nội dung khiếu nại</h2>
            <p className="sub">
              Các mục có dấu <span className="req">*</span> là bắt buộc.
            </p>
            {pre && <p className="kn-from">Đã điền sẵn từ đoạn chat. Bạn xem lại rồi bấm gửi.</p>}

            <span className="kn-lbl">
              Loại khiếu nại <span className="req">*</span>
            </span>
            <div className="kn-types" role="radiogroup" aria-label="Loại khiếu nại">
              {(Object.keys(CLAIM_KINDS) as ClaimKind[]).map(k => (
                <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'kn-type on' : 'kn-type'} onClick={() => pickKind(k)}>
                  <span className="ic" aria-hidden="true">
                    {CLAIM_KINDS[k].icon}
                  </span>
                  <span>
                    <b>{CLAIM_KINDS[k].label}</b>
                    <span>{CLAIM_KINDS[k].blurb}</span>
                  </span>
                </button>
              ))}
            </div>

            <div className="kn-two">
              <div>
                <label className="kn-lbl" htmlFor="kn_name">
                  Họ tên <span className="req">*</span>
                </label>
                <input id="kn_name" className="kn-in" autoComplete="name" maxLength={L.nameMax} placeholder="Nguyễn Văn A" value={name} onChange={e => setName(e.target.value)} />
              </div>
              <div>
                <label className="kn-lbl" htmlFor="kn_phone">
                  Số điện thoại <small>không bắt buộc</small>
                </label>
                <input id="kn_phone" className="kn-in" type="tel" autoComplete="tel" inputMode="tel" maxLength={L.phoneMax} placeholder="09xx xxx xxx" value={phone} onChange={e => setPhone(e.target.value)} />
              </div>
            </div>

            <label className="kn-lbl" htmlFor="kn_email">
              Email nhận phản hồi <span className="req">*</span>
            </label>
            {user ? (
              <>
                <input id="kn_email" className="kn-in" value={user.email} disabled />
                <p className="kn-ok">✓ Email tài khoản đang đăng nhập</p>
              </>
            ) : (
              <input id="kn_email" className="kn-in" type="email" autoComplete="email" inputMode="email" placeholder="ban@email.com" value={email} onChange={e => setEmail(e.target.value)} />
            )}

            {kind === 'service' && (
              <>
                <label className="kn-lbl" htmlFor="kn_ref">
                  Bài hát / đơn hàng liên quan <small>giúp xử lý nhanh hơn</small>
                </label>
                {user && songs.length > 0 ? (
                  <select id="kn_ref" className="kn-sel" value={orderRef} onChange={e => setOrderRef(e.target.value)}>
                    <option value="">Không liên quan bài cụ thể</option>
                    {songs.map(s => (
                      <option key={s.id} value={s.id}>
                        “{s.title || 'Bài hát chưa đặt tên'}” · {dateVn(s.createdAt)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input id="kn_ref" className="kn-in" maxLength={L.refMax} placeholder="Mã đơn hoặc link bài, vd https://solsong.ai/s/…" value={orderRef} onChange={e => setOrderRef(e.target.value)} />
                )}
              </>
            )}

            <label className="kn-lbl" htmlFor="kn_issue">
              Vấn đề gặp phải <span className="req">*</span>
            </label>
            <select id="kn_issue" className="kn-sel" value={issue} onChange={e => setIssue(e.target.value)}>
              <option value="">Chọn vấn đề…</option>
              {CLAIM_ISSUES[kind].map(i => (
                <option key={i}>{i}</option>
              ))}
            </select>

            {kind === 'copyright' && (
              <div className="kn-cr">
                <p className="kn-cr-h">Thông tin bản quyền</p>
                <label className="kn-lbl" htmlFor="kn_links">
                  Link nội dung trên Solsong <span className="req">*</span>
                </label>
                <textarea id="kn_links" className="kn-ta sm" maxLength={L.linksMax} placeholder="https://solsong.ai/s/…" value={links} onChange={e => setLinks(e.target.value)} />
                <p className="kn-hint">Link bài hát (/s/…) hoặc album (/a/…). Có thể dán nhiều link, mỗi dòng một link.</p>
                <label className="kn-lbl" htmlFor="kn_work">
                  Tác phẩm gốc của bạn <span className="req">*</span>
                </label>
                <textarea id="kn_work" className="kn-ta sm" maxLength={L.workMax} placeholder="Tên tác phẩm, năm sáng tác, nơi đã phát hành (link nếu có)" value={work} onChange={e => setWork(e.target.value)} />
                <label className="kn-lbl" htmlFor="kn_role">
                  Bạn là <span className="req">*</span>
                </label>
                <select id="kn_role" className="kn-sel" value={role} onChange={e => setRole(e.target.value)}>
                  <option value="">Chọn…</option>
                  {CLAIMANT_ROLES.map(r => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
                <label className="kn-chk">
                  <input type="checkbox" checked={truthful} onChange={e => setTruthful(e.target.checked)} />
                  <span>Tôi cam kết thông tin trên là đúng sự thật, và tôi là chủ sở hữu hoặc được chủ sở hữu uỷ quyền.</span>
                </label>
                <label className="kn-chk">
                  <input type="checkbox" checked={takedown} onChange={e => setTakedown(e.target.checked)} />
                  <span>Tôi hiểu Solsong có thể tạm ẩn nội dung trong lúc xác minh và có thể chuyển thông tin liên hệ của tôi cho người tạo nội dung để phản hồi.</span>
                </label>
              </div>
            )}

            <label className="kn-lbl" htmlFor="kn_desc">
              Mô tả chi tiết <span className="req">*</span>
            </label>
            <textarea
              id="kn_desc"
              className="kn-ta"
              maxLength={L.descMax}
              placeholder={kind === 'copyright' ? 'Đoạn nào giống, giống thế nào…' : 'Chuyện gì đã xảy ra, lúc nào…'}
              value={desc}
              onChange={e => setDesc(e.target.value)}
            />
            <p className="kn-hint">
              Ít nhất {L.descMin} ký tự · {desc.length}/{L.descMax}
            </p>

            <span className="kn-lbl">
              Ảnh chụp màn hình <small>tối đa {L.files} ảnh, mỗi ảnh 5 MB</small>
            </span>
            <button
              type="button"
              className="kn-drop"
              disabled={files.length >= L.files}
              onClick={() => fileIn.current?.click()}
              onDragOver={e => e.preventDefault()}
              onDrop={e => {
                e.preventDefault();
                addFiles(e.dataTransfer.files);
              }}>
              📎{' '}
              <span>
                Kéo thả hoặc <b>chọn ảnh</b> ({kind === 'copyright' ? 'bằng chứng tác phẩm gốc…' : 'biên lai chuyển khoản, màn hình lỗi…'})
              </span>
            </button>
            <input
              ref={fileIn}
              type="file"
              accept={CLAIM_FILE_TYPES.join(',')}
              multiple
              hidden
              onChange={e => {
                addFiles(e.target.files);
                e.target.value = '';
              }}
            />
            {files.length > 0 && (
              <div className="kn-files">
                {files.map((f, i) => (
                  <span key={i}>
                    {f.name} · {kb(f.size)}{' '}
                    <button type="button" aria-label={`Bỏ ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            )}

            <label className="kn-chk">
              <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
              <span>Tôi đồng ý để Solsong dùng thông tin trên để xử lý khiếu nại này.</span>
            </label>

            <Turnstile ref={human} action="claim" />
            {err && (
              <p className="kn-err" role="alert">
                {err}
              </p>
            )}
            <div className="kn-act">
              <button className="kn-btn" type="submit" disabled={busy || !ready}>
                {busy ? 'Đang gửi…' : 'Gửi khiếu nại →'}
              </button>
            </div>
          </form>
        )}

        <aside className="kn-side">
          <div className="kn-box">
            <h3>Quy trình xử lý</h3>
            <ol className="kn-steps">
              <li>
                <i>1</i>
                <div>
                  <b>Nhận khiếu nại</b>
                  <br />
                  Bạn nhận email xác nhận kèm mã khiếu nại ngay khi gửi.
                </div>
              </li>
              <li>
                <i>2</i>
                <div>
                  <b>Phản hồi lần đầu</b>
                  <br />
                  Trong khoảng 12 giờ làm việc.
                </div>
              </li>
              <li>
                <i>3</i>
                <div>
                  <b>Giải quyết</b>
                  <br />
                  Nếu cần kiểm tra thêm, tối đa 72 giờ làm việc kể từ khi nhận đủ thông tin. Hoàn tiền theo <a href="/chinh-sach/cung-cap-dich-vu-va-hoan-tien">chính sách hoàn tiền</a>, gửi yêu cầu trong 6 giờ.
                </div>
              </li>
            </ol>
          </div>
          <div className="kn-dark">
            <h3>Cần gấp?</h3>
            Email: <a href="mailto:support@solsong.ai">support@solsong.ai</a>
            <br />
            <span className="co">{CO.name}</span>
          </div>
        </aside>
      </div>
      <footer className="h-foot">
        <div className="h-wrap">
          <SolycLegal short />
        </div>
      </footer>
    </main>
  );
}
