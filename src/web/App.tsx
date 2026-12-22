import {useEffect, useRef, useState} from 'react';
import {EMPTY_ANSWERS, type Answers, type OrderView, type RegenMode} from '../shared/catalog';
import {isMvTier, type MvTier} from '../shared/mv';
import {parseOwnLyrics} from '../shared/ownLyrics';
import {AlbumPublic, AlbumStudio} from './Album';
import {buyDownload, buyKaraoke, buySing, buySlideshow, createOrder, createPayment, createTestFixtureOrder, getOrder, getPaymentReadiness, getPaymentStatus, MOCK, OrderAccessError, pickTake, startRegen, unlockOrder, type PaymentAttemptView} from './api';
import {Home, type StartPrefill} from './Home';
import {Listen} from './Listen';
import {MvStudio} from './MvStudio';
import {Account, fetchMe, fetchSongs, logout, type User} from './account';
import type {GateKind} from './Gate';
import {AccountPage} from './AccountPage';
import {TermsPrompt} from './Privacy';
import {Chat, useChatUnread, type ShareSong} from './Chat';
import {Gate} from './Gate';
import {createMv, type MvRequest} from './mvApi';
import {PaymentResult} from './PaymentResult';
import {Result, type Purchase} from './Result';
import {SongsNav, StudioShell, WaveMark} from './StudioShell';
import {ABOUT_PATH, About, CLAIM_PATH} from './Solyc';
import {PolicyPage} from './Policy';
import {policyFromPath} from './policies';
import {Claim} from './Claim';
import {Waiting} from './Waiting';
import {NoAccess} from './NoAccess';
import {Wizard} from './Wizard';
import {Entry, OwnStudio} from './OwnStudio';

/** Giu ?mock=1 khi doi URL de tai lai trang van o che do gia lap. */
const qs = (s: string) => (MOCK ? `?mock=1&${s}` : `?${s}`);

const POLL_MS = 2000;
const PASS_KEY = 'solsongs_passcode';
const PAYMENT_KEY = 'solsongs_pending_payment';
/** Cac bai da tao tren trinh duyet nay (moi nhat truoc), de gom vao Album. */
const MINE_KEY = 'solsongs_orders';
const MAX_MINE = 30;

type PendingPayment = {paymentId: string; orderId: string};
function readPendingPayment(): PendingPayment | null {
  const query = new URLSearchParams(location.search);
  const paymentId = query.get('paymentId');
  const orderId = query.get('orderId') ?? query.get('order');
  if (paymentId && orderId) return {paymentId, orderId};
  try {
    const value = JSON.parse(sessionStorage.getItem(PAYMENT_KEY) ?? 'null') as Partial<PendingPayment> | null;
    return value?.paymentId && value.orderId ? {paymentId: value.paymentId, orderId: value.orderId} : null;
  } catch {
    return null;
  }
}

function readMine(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(MINE_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function addMine(id: string) {
  const list = [id, ...readMine().filter(x => x !== id)].slice(0, MAX_MINE);
  try {
    localStorage.setItem(MINE_KEY, JSON.stringify(list));
  } catch {
    /* trinh duyet chan luu */
  }
  return list;
}

/** Trang cong khai: /s/<code> (nghe 1 bai), /a/<code> (album). */
function publicPage(): {kind: 's' | 'a'; code: string} | null {
  const m = location.pathname.match(/^\/(s|a)\/([a-z0-9]{4,16})\/?$/i);
  return m ? {kind: m[1] as 's' | 'a', code: m[2]} : null;
}

/** Xuong MV dang mo: chua co `mvId` la dang chon nguyen lieu, co roi la dang dung/xem. */
type Studio = {takeIdx: number; mvId: string | null; tier: MvTier};

function readStudio(): Studio | null {
  const p = new URLSearchParams(location.search);
  const mvId = p.get('mv');
  if (!mvId && !p.has('studio')) return null;
  const tier = p.get('tier');
  return {takeIdx: Number(p.get('take')) || 0, mvId, tier: isMvTier(tier) ? tier : 'amateur'};
}

/** ?start=1: man loi vao "Bạn đã có lời chưa?"; ?start=own: studio "Hát lời của bạn"; ?start=write: bang hoi viet loi. */
type StartPath = 'entry' | 'own' | 'write';
function pathOf(search: string): StartPath {
  const v = new URLSearchParams(search).get('start');
  return v === 'own' || v === 'write' ? v : 'entry';
}

export function App() {
  const pub = publicPage();
  if (pub) {
    const create = () => location.assign(MOCK ? '/?mock=1&start=1' : '/?start=1');
    return pub.kind === 's' ? <Listen code={pub.code} onCreate={create} /> : <AlbumPublic code={pub.code} onCreate={create} />;
  }
  if (location.pathname.replace(/\/$/, '') === CLAIM_PATH) {
    return <Claim onHome={() => location.assign(MOCK ? '/?mock=1' : '/')} onCreate={() => location.assign(MOCK ? '/?mock=1&start=1' : '/?start=1')} />;
  }
  const policy = policyFromPath(location.pathname);
  if (policy !== undefined) {
    return <PolicyPage policy={policy} onHome={() => location.assign(MOCK ? '/?mock=1' : '/')} onCreate={() => location.assign(MOCK ? '/?mock=1&start=1' : '/?start=1')} />;
  }
  if (location.pathname.replace(/\/$/, '') === ABOUT_PATH) {
    const home = () => location.assign(MOCK ? '/?mock=1' : '/');
    return <About onHome={home} onCreate={() => location.assign(MOCK ? '/?mock=1&start=1' : '/?start=1')} />;
  }
  return <Studio />;
}

function Studio() {
  // ?songs=1 (trang "Bai hat cua ban" cu) nay mo trang tai khoan
  const [isSongs, setIsSongs] = useState(() => {
    const p = new URLSearchParams(location.search);
    return p.has('account') || p.has('songs');
  });
  // Tai khoan: undefined = dang hoi server, null = chua dang nhap
  const [user, setUser] = useState<User | null | undefined>(undefined);
  // Cong dang nhap do khach mo (nut Đăng nhập, nghe trọn, thanh toán); `then` chay sau khi dang nhap xong
  const [gateReq, setGateReq] = useState<{kind?: GateKind; title?: string; then?: () => void} | null>(null);
  const gateAsked = !!gateReq;
  // Server tat bat buoc dang nhap (REQUIRE_LOGIN=0): khong hien cong, khach nhap ma truy cap khi tao bai
  const [requireLogin, setRequireLogin] = useState(true);
  // PoC (REQUIRE_LOGIN=0): tao bai can ca email da xac minh lan ma truy cap
  // Bo ma truy cap (2026-12-21): tao bai chi can email da xac minh + chong bot
  const needPass = false;
  // Tro chuyen (v3.2): cua so noi tren moi man ben trong khi da dang nhap
  const [chatOpen, setChatOpen] = useState(() => location.hash === '#chat');
  const [share, setShare] = useState<ShareSong | null>(null);
  const [answers, setAnswers] = useState<Answers>(EMPTY_ANSWERS);
  // Dang gui lai bai loi nay: bai moi thay the don loi (an khoi tai khoan)
  const [replaces, setReplaces] = useState('');
  const [orderId, setOrderId] = useState<string | null>(() => new URLSearchParams(location.search).get('order'));
  // Bai dang mo (doc trong vong hoi trang thai thanh toan): chi cap nhat man hinh khi khach van o dung bai do
  const viewingRef = useRef<string | null>(null);
  viewingRef.current = orderId;
  const [order, setOrder] = useState<OrderView | null>(null);
  const [pollKey, setPollKey] = useState(0);
  // Khong mo duoc don dang xem: 403 (bai cua trinh duyet/tai khoan khac) hoac 404; null = binh thuong
  const [denied, setDenied] = useState<403 | 404 | null>(null);
  // Bai vua tao trong phien nay: luc chua tai xong moi hien man "Dang sang tac"; bai co san thi chi hien khung trong
  const [freshId, setFreshId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Ma truy cap ban chay thu: nho trong trinh duyet de tao MV sau khi tai lai trang
  const [passcode, setPasscodeState] = useState(() => {
    try {
      return localStorage.getItem(PASS_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const setPasscode = (v: string) => {
    setPasscodeState(v);
    try {
      localStorage.setItem(PASS_KEY, v);
    } catch {
      /* trinh duyet chan luu */
    }
  };
  const [payError, setPayError] = useState<string | null>(null);
  const [paymentEnabled, setPaymentEnabled] = useState(false);
  const [paymentSimulated, setPaymentSimulated] = useState(false);
  const [paymentEnv, setPaymentEnv] = useState<string>('');
  const [isUat, setIsUat] = useState(() => new URLSearchParams(location.search).has('uat'));
  const [uatBusy, setUatBusy] = useState(false);
  const [uatError, setUatError] = useState<string | null>(null);
  const [paymentResult, setPaymentResult] = useState<PendingPayment | null>(readPendingPayment);
  /** Bo theo doi thanh toan dang cho (khach roi bai do: ve trang chu, mo bai khac, tao bai moi). Ket qua van ve qua IPN cua VNPAY. */
  const dropPendingPayment = (keep?: string) => {
    if (keep && paymentResult?.orderId === keep) return;
    setPaymentResult(null);
    setPaymentMessage(null);
    try { sessionStorage.removeItem(PAYMENT_KEY); } catch { /* ignore storage restrictions */ }
  };
  // Man hinh ket qua thanh toan (VNPAY Return URL chuyen ve /?paymentId=...)
  const [resultPaymentId, setResultPaymentId] = useState<string | null>(() => new URLSearchParams(location.search).get('paymentId'));
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);
  const [mine, setMine] = useState<string[]>(readMine);
  const [isAlbum, setIsAlbum] = useState(() => new URLSearchParams(location.search).has('album'));
  const [studio, setStudio] = useState<Studio | null>(readStudio);
  const [isMvStarting, setIsMvStarting] = useState(false);
  const [mvError, setMvError] = useState<string | null>(null);
  // Trang chu hien truoc; ?start=1 (hoac dang co don) thi vao thang bang hoi
  const [isStarted, setIsStarted] = useState(() => new URLSearchParams(location.search).has('start'));
  const [path, setPath] = useState<StartPath>(() => pathOf(location.search));
  useEffect(() => {
    const onPop = () => {
      const p = new URLSearchParams(location.search);
      // Back/Forward ve lai bai dang tao hoac da xong
      const id = p.get('order');
      setOrderId(prev => {
        if (prev !== id) setOrder(null);
        return id;
      });
      setIsStarted(p.has('start'));
      setPath(pathOf(location.search));
      setIsAlbum(p.has('album'));
      setIsSongs(p.has('account') || p.has('songs'));
      setIsUat(p.has('uat'));
      setResultPaymentId(p.get('paymentId'));
      setStudio(readStudio());
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => {
    fetchMe().then(
      m => {
        setRequireLogin(m.requireLogin);
        setUser(m.user);
      },
      () => setUser(null),
    );
  }, []);
  // Dang nhap xong: gom bai tren trinh duyet nay vao tai khoan, album dung thu vien tren server
  useEffect(() => {
    if (!user) return;
    fetchSongs(readMine()).then(list => setMine(list.map(o => o.id)), () => {});
  }, [user?.email]);

  useEffect(() => {
    document.body.dataset.page = !orderId && !isStarted && !isAlbum && !isSongs && !isUat && !resultPaymentId ? 'home' : 'studio';
  }, [orderId, isStarted, isAlbum, isSongs, isUat, resultPaymentId]);

  useEffect(() => {
    if (MOCK) { setPaymentEnabled(false); return; }
    let active = true;
    void getPaymentReadiness().then(r => { if (active) { setPaymentEnabled(r.enabled); setPaymentSimulated(!!r.simulated); setPaymentEnv(r.environment ?? ''); } }).catch(() => { if (active) setPaymentEnabled(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!paymentResult || MOCK || resultPaymentId) return;
    let active = true;
    const check = async () => {
      try {
        const result = await getPaymentStatus(paymentResult.paymentId, paymentResult.orderId);
        if (!active) return;
        // Khach da sang trang khac (trang chu, bai khac): khong keo ve bai dang thanh toan
        if (viewingRef.current !== result.orderId) {
          if (result.status !== 'PENDING' && result.status !== 'CREATED') dropPendingPayment();
          else window.setTimeout(check, POLL_MS * 3);
          return;
        }
        const paymentOrder = await getOrder(result.orderId);
        if (!active) return;
        setOrder(paymentOrder);
        if (result.status === 'PAID') {
          setPaymentResult(null);
          setPaymentMessage(`Đã xác nhận thanh toán ${result.amountVnd.toLocaleString('vi-VN')}đ · Mã giao dịch: ${result.txnRef}. Sản phẩm đã mở khoá.`);
          try { sessionStorage.removeItem(PAYMENT_KEY); } catch { /* ignore storage restrictions */ }
          history.replaceState(null, '', qs(`order=${result.orderId}`));
        } else if (['PENDING', 'CREATED'].includes(result.status)) {
          setPaymentMessage(`Đang chờ thanh toán ${result.amountVnd.toLocaleString('vi-VN')}đ · Mã đơn: ${result.txnRef}. Hạn thanh toán: ${new Date(result.expiresAt).toLocaleString('vi-VN')}. Tự cập nhật khi VNPAY gửi kết quả.`);
          window.setTimeout(check, POLL_MS * 3);
        } else {
          setPaymentMessage(`Thanh toán không thành công (${result.status}) · ${result.amountVnd.toLocaleString('vi-VN')}đ · Mã giao dịch: ${result.txnRef}. Bạn có thể thử lại.`);
        }
      } catch {
        if (active) setPaymentMessage('Đăng nhập lại để kiểm tra trạng thái thanh toán.');
      }
    };
    void check();
    return () => { active = false; };
  }, [paymentResult, passcode, resultPaymentId]);

  useEffect(() => {
    setDenied(null);
    if (!orderId) return;
    let stop = false;
    const tick = async () => {
      try {
        const o = await getOrder(orderId);
        if (stop) return;
        setOrder(o);
        if (o.status === 'running' || o.acoustic?.status === 'running' || o.regens.some(g => g.status === 'running')) window.setTimeout(tick, POLL_MS);
      } catch (e) {
        if (stop) return;
        // Khong co quyen / khong co bai: dung hoi lai, hien man bao (khong quay vong "Dang sang tac" mai)
        if (e instanceof OrderAccessError) setDenied(e.status);
        else window.setTimeout(tick, POLL_MS * 2);
      }
    };
    void tick();
    return () => { stop = true; };
  }, [orderId, pollKey]);
  // Dang nhap (hoac doi tai khoan) khi dang o man "Chua mo duoc": hoi lai don
  useEffect(() => {
    if (denied === 403 && user) setPollKey(k => k + 1);
  }, [user?.email]);


  // Xuong MV da an tu v1.8: goi phim khong con ban kem
  const hasFilm = false;

  const pay = async (p: Purchase): Promise<PaymentAttemptView | void> => {
    if (!order) return;
    setPayError(null);
    try {
      if (MOCK) {
        setOrder(await unlockOrder(order.id, p, passcode));
        if (p.acoustic) setPollKey(k => k + 1);
        return;
      }
      if (!paymentEnabled) throw new Error('Thanh toán VNPAY TEST hiện chưa được kích hoạt.');
      const products: ('song' | 'download' | 'acoustic' | 'karaoke' | 'slideshow' | 'sing')[] = ['song'];
      if (p.download) products.push('download');
      if (p.acoustic) products.push('acoustic');
      if (p.karaoke) products.push('karaoke');
      if (p.slideshow) products.push('slideshow');
      if (p.sing) products.push('sing');
      const attempt = await createPayment(order.id, p.chosen, products, passcode, p.bankCode, p.forceNew);
      sessionStorage.setItem(PAYMENT_KEY, JSON.stringify({paymentId: attempt.paymentId, orderId: attempt.orderId}));
      setPaymentResult({paymentId: attempt.paymentId, orderId: attempt.orderId});
      if (p.bankCode === 'VNPAYQR' && attempt.qrContent) return attempt;
      location.assign(attempt.paymentUrl);
    } catch (e) {
      setPayError(e instanceof Error ? e.message : String(e));
    }
  };

  const payDownload = async (bankCode?: 'VNPAYQR') => {
    if (!order) return;
    setPayError(null);
    try {
      if (MOCK) {
        setOrder(await buyDownload(order.id, passcode));
        return;
      }
      if (!paymentEnabled) throw new Error('Thanh toán VNPAY TEST hiện chưa được kích hoạt.');
      const attempt = await createPayment(order.id, order.chosen ?? 0, ['download'], passcode, bankCode);
      sessionStorage.setItem(PAYMENT_KEY, JSON.stringify({paymentId: attempt.paymentId, orderId: attempt.orderId}));
      location.assign(attempt.paymentUrl);
    } catch (e) {
      setPayError(e instanceof Error ? e.message : String(e));
    }
  };

  const payKaraoke = async (bankCode?: 'VNPAYQR') => {
    if (!order) return;
    setPayError(null);
    try {
      if (MOCK) {
        setOrder(await buyKaraoke(order.id, passcode));
        return;
      }
      if (!paymentEnabled) throw new Error('Thanh toán VNPAY TEST hiện chưa được kích hoạt.');
      const attempt = await createPayment(order.id, order.chosen ?? 0, ['karaoke'], passcode, bankCode);
      sessionStorage.setItem(PAYMENT_KEY, JSON.stringify({paymentId: attempt.paymentId, orderId: attempt.orderId}));
      location.assign(attempt.paymentUrl);
    } catch (e) {
      setPayError(e instanceof Error ? e.message : String(e));
    }
  };

  /** Mua them 1 san pham video sau khi da mo khoa. */
  const payVideo = async (product: 'slideshow' | 'sing', bankCode?: 'VNPAYQR') => {
    if (!order) return;
    setPayError(null);
    try {
      if (MOCK) {
        setOrder(await (product === 'sing' ? buySing : buySlideshow)(order.id));
        return;
      }
      if (!paymentEnabled) throw new Error('Thanh toán VNPAY TEST hiện chưa được kích hoạt.');
      const attempt = await createPayment(order.id, order.chosen ?? 0, [product], passcode, bankCode);
      sessionStorage.setItem(PAYMENT_KEY, JSON.stringify({paymentId: attempt.paymentId, orderId: attempt.orderId}));
      location.assign(attempt.paymentUrl);
    } catch (e) {
      setPayError(e instanceof Error ? e.message : String(e));
    }
  };

  // Tao lai: loi tra ve cho Result hien canh nut
  const regen = async (mode: RegenMode) => {
    if (!order) return;
    setOrder(await startRegen(order.id, mode, passcode));
    setPollKey(k => k + 1);
  };

  // Doi ban gui di sau khi mo khoa; loi thi bo qua (van giu ban cu)
  const pick = async (take: string) => {
    if (!order?.unlocked || order.pick === take) return;
    try {
      setOrder(await pickTake(order.id, take, passcode));
    } catch {
      /* giu ban cu */
    }
  };

  const openAlbum = () => {
    history.pushState(null, '', qs(order ? `order=${order.id}&album=1` : 'album=1'));
    setIsSongs(false);
    setIsAlbum(true);
    window.scrollTo({top: 0});
  };

  const closeAlbum = () => {
    history.pushState(null, '', order ? qs(`order=${order.id}`) : qs('start=1'));
    setIsAlbum(false);
    if (!order) {
      setIsStarted(true);
      setPath('entry');
    }
    window.scrollTo({top: 0});
  };

  const openStudio = (takeIdx: number) => {
    if (!order) return;
    history.pushState(null, '', qs(`order=${order.id}&studio=1&take=${takeIdx}`));
    setMvError(null);
    setStudio({takeIdx, mvId: null, tier: 'amateur'});
    window.scrollTo({top: 0});
  };

  const makeMv = async (req: MvRequest, tier: MvTier) => {
    if (!order) return;
    setIsMvStarting(true);
    setMvError(null);
    try {
      const {id} = await createMv(order, req, passcode);
      history.replaceState(null, '', qs(`order=${order.id}&mv=${id}&take=${req.takeIdx}&tier=${tier}`));
      setStudio({takeIdx: req.takeIdx, mvId: id, tier});
    } catch (e) {
      setMvError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsMvStarting(false);
    }
  };

  const closeStudio = () => {
    if (order) history.pushState(null, '', qs(`order=${order.id}`));
    setStudio(null);
    window.scrollTo({top: 0});
  };

  const submit = async (a: Answers, code: string, turnstile = '') => {
    setPasscode(code);
    setAnswers(a);
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const {id} = await createOrder(a, code, turnstile, replaces);
      setReplaces('');
      history.replaceState(null, '', qs(`order=${id}`));
      setOrder(null);
      setPayError(null);
      setMine(addMine(id));
      setFreshId(id);
      setOrderId(id);
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsSubmitting(false);
    }
  };

  const start = (p?: StartPrefill) => {
    // Bai moi: form trong, chi giu dip/nguoi nhan khach chon san o trang chu
    setReplaces('');
    setAnswers({...EMPTY_ANSWERS, ...(p?.occ ? {occ: p.occ} : {}), ...(p?.rel ? {rel: p.rel} : {})});
    setIsStarted(true);
    // Chon dip/nguoi nhan o trang chu: vao thang bang hoi viet loi; con lai hoi "đã có lời chưa?"
    const next: StartPath = p?.occ || p?.rel ? 'write' : 'entry';
    setPath(next);
    history.pushState(null, '', qs(next === 'write' ? 'start=write' : 'start=1'));
    window.scrollTo({top: 0});
  };

  /** Tu man loi vao sang studio hoac bang hoi (form trong). */
  const goPath = (next: StartPath) => {
    if (next === 'own' || !answers.occ) setAnswers(EMPTY_ANSWERS);
    setSubmitError(null);
    setPath(next);
    history.pushState(null, '', qs(`start=${next}`));
    window.scrollTo({top: 0});
  };

  const goHome = () => {
    dropPendingPayment();
    history.pushState(null, '', MOCK ? '?mock=1' : location.pathname);
    setOrderId(null);
    setOrder(null);
    setStudio(null);
    setIsAlbum(false);
    setIsSongs(false);
    setIsStarted(false);
    window.scrollTo({top: 0});
  };

  /** Trang tai khoan: thu vien bai hat tren server (thay trang "Bai hat cua ban" luu tren trinh duyet). */
  const openSongs = () => {
    history.pushState(null, '', qs('account=1'));
    setIsSongs(true);
    setIsAlbum(false);
    setStudio(null);
    setOrderId(null);
    setOrder(null);
    window.scrollTo({top: 0});
  };

  /** Mo 1 bai tu danh sach (dang tao thi ve man cho). */
  const openSong = (id: string) => {
    dropPendingPayment(id);
    history.pushState(null, '', qs(`order=${id}`));
    setIsSongs(false);
    setOrder(null);
    setPayError(null);
    setOrderId(id);
    window.scrollTo({top: 0});
  };

  /** Bai moi: form trong. `keep` = bai loi, mo lai bang hoi voi noi dung cu de sua va gui lai. */
  const reset = (keep = false) => {
    // Don mo tu danh sach/link/tai lai trang: bo nho trong, lay cau tra loi server gui kem don loi
    dropPendingPayment();
    const kept = keep ? (order?.answers ? {...EMPTY_ANSWERS, ...order.answers} : answers) : EMPTY_ANSWERS;
    setReplaces(keep && order?.status === 'failed' ? order.id : '');
    const next: StartPath = keep ? (kept.studio ? 'own' : 'write') : 'entry';
    history.replaceState(null, '', qs(next === 'entry' ? 'start=1' : `start=${next}`));
    setPath(next);
    setAnswers(kept);
    setOrderId(null);
    setOrder(null);
    setStudio(null);
    setIsAlbum(false);
    setIsSongs(false);
    setIsStarted(true);
  };

  /** `stay` = giu nguyen man dang mo (doi email o man "Chua mo duoc"). */
  const signOut = async (stay = false) => {
    await logout().catch(() => {});
    try {
      localStorage.removeItem(MINE_KEY);
    } catch {
      /* trinh duyet chan luu */
    }
    setMine([]);
    setUser(null);
    if (!stay) goHome();
  };

  const isHome = !orderId && !isStarted && !isAlbum && !isSongs;
  // Cac man ben trong bat buoc dang nhap (v3.2); trang chu chi mo cua so khi khach bam "Dang nhap"
  const showGate = user === null && ((requireLogin && !isHome) || gateAsked);
  const chatUser = user && !MOCK ? user : null;
  const chat = useChatUnread(chatUser, chatOpen);
  const openChat = (s?: ShareSong) => {
    setShare(s ?? null);
    setChatOpen(true);
  };
  const ctx = {
    user: user ?? null,
    openAccount: openSongs,
    openGate: (o?: {kind?: GateKind; title?: string; then?: () => void}) => setGateReq(o ?? {}),
    openChat: chatUser ? openChat : null,
    unread: chat.unread,
    convCount: chat.convs.length,
  };

  return (
    <Account.Provider value={ctx}>
      <SongsNav.Provider value={user ? openSongs : null}>{page()}</SongsNav.Provider>
      {chatUser && !isHome && (
        <div className="studio" style={{minHeight: 0}}>
          <Chat
            user={chatUser}
            open={chatOpen}
            convs={chat.convs}
            refresh={chat.refresh}
            share={share}
            ids={mine}
            onOpen={() => setChatOpen(true)}
            onClose={() => {
              setChatOpen(false);
              setShare(null);
            }}
            onShareDone={() => setShare(null)}
            onMake={() => {
              setChatOpen(false);
              reset();
            }}
            onLogout={() => {
              setChatOpen(false);
              void signOut();
            }}
          />
        </div>
      )}
      {user && user.termsOk === false && !showGate && (
        <div className="studio" style={{minHeight: 0}}>
          <TermsPrompt user={user} onUser={setUser} />
        </div>
      )}
      {showGate && (
        // .studio boc ngoai de CSS v32 (scoped .studio) ap dung; cua so la position: fixed nen khung cao 0
        <div className="studio" style={{minHeight: 0}}>
        <Gate
          ids={mine}
          kind={gateReq?.kind}
          title={gateReq?.title}
          onDone={u => {
            const then = gateReq?.then;
            setUser(u);
            setGateReq(null);
            if (then) window.setTimeout(then, 60);
          }}
          onHome={() => {
            setGateReq(null);
            if (requireLogin) goHome();
          }}
          onClose={requireLogin && !isHome ? undefined : () => setGateReq(null)}
        />
        </div>
      )}
    </Account.Provider>
  );

  function page() {
    if (resultPaymentId) {
      return (
        <PaymentResult
          paymentId={resultPaymentId}
          onOpenOrder={id => {
            setResultPaymentId(null);
            setPaymentResult(null);
            try { sessionStorage.removeItem(PAYMENT_KEY); } catch { /* ignore storage restrictions */ }
            setOrderId(id);
            setOrder(null);
            history.pushState(null, '', qs(`order=${id}`));
          }}
          onHome={() => {
            setResultPaymentId(null);
            goHome();
          }}
          onAlbum={openAlbum}
        />
      );
    }
    if (isSongs) {
      if (!user) return <div className="studio" />;
      return (
        <AccountPage user={user} ids={mine} onUser={setUser} onOpen={openSong} onNew={() => reset()} onLogout={() => void signOut()} onHome={goHome} onAlbum={openAlbum} />
      );
    }
    if (isAlbum) {
      return <AlbumStudio orderIds={mine} passcode={passcode} onHome={goHome} onSong={closeAlbum} onNewSong={() => reset()} />;
    }
    if (!orderId && isUat && (paymentEnv === 'test' || paymentEnv === 'local')) {
      const startUat = async () => {
        setUatBusy(true);
        setUatError(null);
        try {
          const created = await createTestFixtureOrder(passcode);
          setOrderId(created.id);
          setOrder(null);
          setIsUat(false);
          setMine(addMine(created.id));
          history.pushState(null, '', qs(`order=${created.id}`));
        } catch (e) {
          setUatError(e instanceof Error ? e.message : String(e));
        } finally {
          setUatBusy(false);
        }
      };
      return (
        <StudioShell onHome={goHome} onAlbum={openAlbum}>
          <section className="step on" style={{maxWidth: 560, margin: '36px auto', padding: '0 16px'}}>
            <div className="paywall" style={{background: '#fbf6ee', color: '#1b1d28'}}>
              <p className="pk dark">CHẾ ĐỘ KIỂM THỬ UAT · SANDBOX</p>
              <h3>Tạo đơn hàng mẫu Solsong</h3>
              <p className="note">Tạo nhanh đơn hàng có sẵn bài hát mẫu, ảnh bìa, lời bài hát và bản nghe thử 40 giây để kiểm thử thanh toán VNPAY Sandbox mà không gọi API tạo nhạc trả phí.</p>
              <label style={{display: 'block', margin: '14px 0 6px', fontWeight: 600, color: '#1b1d28'}}>
                Mã truy cập kiểm thử
                <input
                  type="password"
                  value={passcode}
                  onChange={e => setPasscode(e.target.value)}
                  placeholder="Nhập mã truy cập TEST..."
                  style={{marginTop: 6}}
                />
              </label>
              <button className="btn primary big wide" disabled={uatBusy || !passcode.trim()} onClick={() => void startUat()} style={{marginTop: 10}}>
                {uatBusy ? 'Đang tạo đơn hàng mẫu…' : 'Tạo đơn hàng mẫu UAT'}
              </button>
              {uatError && <p className="err" role="alert" style={{marginTop: 10}}>{uatError}</p>}
              <p className="note" style={{marginTop: 12}}>Quyền sở hữu đơn hàng được cấp tự động cho phiên trình duyệt này, không hiển thị token trên URL và không phát sinh giao dịch thật.</p>
            </div>
          </section>
        </StudioShell>
      );
    }
    if (!orderId && !isStarted) return <Home onStart={start} onAlbum={openAlbum} onMine={user ? openSongs : mine.length ? () => setGateReq({kind: 'acct', then: openSongs}) : undefined} />;
    if (!orderId && path === 'entry') {
      return <Entry onOwn={() => goPath('own')} onWrite={() => goPath('write')} onHome={goHome} onAlbum={openAlbum} />;
    }
    if (!orderId && path === 'own') {
      return (
        <OwnStudio
          initial={answers.studio ? answers : undefined}
          user={user}
          ids={mine}
          onUser={setUser}
          onSwitch={() => void signOut(true)}
          needPass={needPass}
          passcode={passcode}
          onSubmit={(a, code, ts) => void submit(a, code, ts)}
          isSubmitting={isSubmitting}
          submitError={submitError}
          onEntry={() => goPath('entry')}
          onHome={goHome}
          onAlbum={openAlbum}
        />
      );
    }
    if (!orderId) {
      return (
        <Wizard
          key={`${answers.occ}|${answers.rel}`}
          initial={{...answers, email: answers.email || user?.email || ''}}
          user={user}
          ids={mine}
          onUser={setUser}
          onSwitch={() => void signOut(true)}
          needPass={needPass}
          initialPass={passcode}
          onSubmit={submit}
          isSubmitting={isSubmitting}
          submitError={submitError}
          onHome={goHome}
          onAlbum={openAlbum}
        />
      );
    }
    if (denied) {
      return (
        <NoAccess
          status={denied}
          user={user}
          onLogin={() => setGateReq({kind: 'acct'})}
          onSwitch={() => void signOut(true).then(() => setGateReq({kind: 'acct'}))}
          onMine={openSongs}
          onNew={() => reset()}
          onHome={goHome}
          onAlbum={openAlbum}
        />
      );
    }
    if (order?.status === 'ready' && studio) {
      return (
        <MvStudio
          order={order}
          takeIdx={studio.takeIdx}
          mvId={studio.mvId}
          tier={studio.tier}
          hasFilm={hasFilm}
          onCreate={makeMv}
          isCreating={isMvStarting}
          createError={mvError}
          passcode={passcode}
          onPasscode={setPasscode}
          onBack={closeStudio}
          onHome={goHome}
          onNewMv={() => openStudio(studio.takeIdx)}
        />
      );
    }
    if (order?.status === 'ready') {
      return (
        <Result
          order={order}
          onPay={pay}
          onBuyDownload={payDownload}
          onBuyKaraoke={payKaraoke}
          onBuySlideshow={bank => payVideo('slideshow', bank)}
          onBuySing={bank => payVideo('sing', bank)}
          onPick={take => void pick(take)}
          onRegen={regen}
          payError={payError}
          paymentEnabled={paymentEnabled}
          paymentSimulated={paymentSimulated}
          paymentMessage={paymentMessage}
          onNew={() => reset()}
          onHome={goHome}
          onAlbum={openAlbum}
        />
      );
    }
    // Mo bai co san (tai khoan, album, link): dang tai thi khong hien man "Dang sang tac" (nhay roi bien mat)
    if (!order && orderId !== freshId) {
      return (
        <StudioShell onHome={goHome} onAlbum={openAlbum}>
          <section className="step wait on" aria-busy="true" aria-label="Đang mở bài hát">
            <div className="w-wrap">
              <div className="w-eq" aria-hidden="true">
                <WaveMark width={130} height={100} barClass={kind => kind} />
              </div>
            </div>
          </section>
        </StudioShell>
      );
    }
    return <Waiting order={order} story={answers.lyricsMode === 'own' ? parseOwnLyrics(answers.ownLyrics ?? '').flatMap(s => s.lines).join('\n') :`${answers.memories}. ${answers.qualities}`} onRetry={() => reset(true)} onHome={goHome} onAlbum={openAlbum} />;
  }
}
