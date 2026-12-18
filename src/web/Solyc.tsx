// Thong tin chu so huu (Cong ty TNHH Solyc Spaces): khoi phap ly o chan trang chu, dai mong cuoi studio/trang nghe,
// va trang /ve-chung-toi; thanh tren cung dung chung voi /khieu-nai (Claim.tsx). Mockup: mockups/chan-trang-ve-chung-toi.html. Thong tin cong ty chep nguyen van, dung sua.
import {WaveMark} from './StudioShell';
import './home.css';

export const ABOUT_PATH = '/ve-chung-toi';
export const CLAIM_PATH = '/khieu-nai';
const COPYRIGHT = 'Copyright© Solyc Spaces Company. All Reserved.';
export const CO = {
  name: 'CÔNG TY TNHH SOLYC SPACES',
  license:
    'Giấy phép kinh doanh số: 0111656654 cấp ngày 12/10/2026 tại Phòng đăng ký kinh doanh và tài chính doanh nghiệp - Sở Tài chính Thành phố Hà Nội',
  address: 'Trụ sở chính: Tầng 07 tòa nhà Kim Khí Thăng Long, số 01 phố Lương Yên, Phường Hai Bà Trưng, Thành phố Hà Nội, Việt Nam',
  hotline: '085 769 31 86',
  tel: 'tel:+84857693186',
  email: 'hello@solyc.net',
};

export const pageHref = (path: string) => (new URLSearchParams(location.search).has('mock') ? `${path}?mock=1` : path);
const aboutHref = () => pageHref(ABOUT_PATH);

function SolycMark({word, cls = ''}: {word?: boolean; cls?: string}) {
  return (
    <>
      <img className={`sy-m ${cls}`} src="/brand/solyc-mark.svg" alt={word ? '' : 'Solyc'} />
      {word && <img className="sy-w" src="/brand/solyc-wordmark.svg" alt="SOLYC" />}
    </>
  );
}

/** Khoi phap ly cuoi chan trang chu (nen toi .h-foot). */
export function SolycLegal({short}: {short?: boolean}) {
  if (short) {
    return (
      <div className="h-legal">
        <div className="h-copy2">
          <span>{COPYRIGHT}</span>
          <span>Lời, nhạc và hình được tạo với sự hỗ trợ của AI.</span>
        </div>
      </div>
    );
  }
  return (
    <div className="h-legal">
      <a className="h-solyc" href={aboutHref()} aria-label="Về Solyc">
        <SolycMark word />
      </a>
      <div className="h-co">
        <b>{CO.name}</b> · {CO.license.replace('Giấy phép kinh doanh số:', 'Giấy phép kinh doanh số')}
        <br />
        {CO.address}
        <br />
        Hotline: <a href={CO.tel}>{CO.hotline}</a> · Email: <a href={`mailto:${CO.email}`}>{CO.email}</a>
      </div>
      <div className="h-copy2">
        <span>{COPYRIGHT}</span>
        <span>Lời, nhạc và hình được tạo với sự hỗ trợ của AI.</span>
      </div>
    </div>
  );
}

/** Dai mong cuoi cac trang studio, ket qua, trang nghe /s/ /a/. */
export function LegalStrip() {
  return (
    <footer className="sy-strip">
      <SolycMark />
      <span>{COPYRIGHT}</span>
      <span className="dot" aria-hidden="true">·</span>
      <a href={aboutHref()}>Về chúng tôi</a>
      <span className="dot" aria-hidden="true">·</span>
      <a href={pageHref(CLAIM_PATH)}>Khiếu nại</a>
      <span className="dot" aria-hidden="true">·</span>
      <a href={pageHref('/chinh-sach/dieu-kien-dich-vu')}>Điều khoản</a>
      <span className="dot" aria-hidden="true">·</span>
      <a href={pageHref('/chinh-sach/chinh-sach-bao-mat')}>Bảo mật</a>
    </footer>
  );
}

/** Thanh tren cung cua cac trang thong tin (/ve-chung-toi, /khieu-nai). */
export function PageNav({onHome, onCreate}: {onHome: () => void; onCreate: () => void}) {
  return (
    <nav className="ab-nav">
      <a
        className="h-logo light"
        href="/"
        onClick={e => {
          e.preventDefault();
          onHome();
        }}>
        <WaveMark width={38} height={29} />
        <span className="wm">Solsong</span>
      </a>
      <span className="sp" />
      <a
        className="lk"
        href="/"
        onClick={e => {
          e.preventDefault();
          onHome();
        }}>
        Trang chủ
      </a>
      <a className="lk" href="/huong-dan.html">Hướng dẫn</a>
      <button className="cta" onClick={onCreate}>Tạo bài hát</button>
    </nav>
  );
}

/** Trang /ve-chung-toi (giao dien trang chu, .home). */
export function About({onHome, onCreate}: {onHome: () => void; onCreate: () => void}) {
  return (
    <main className="home ab">
      <PageNav onHome={onHome} onCreate={onCreate} />
      <header className="ab-hero">
        <div className="k">Về chúng tôi</div>
        <h1>
          Mỗi khoảnh khắc, <em>một khúc ca.</em>
        </h1>
        <p>
          Solsong biến câu chuyện của bạn thành một bài hát tặng riêng người thân: kể vài kỷ niệm, chọn giai điệu, và trong vài phút có
          một bài hát hoàn chỉnh để gửi đi.
        </p>
      </header>
      <div className="ab-body">
        <section className="ab-card">
          <h3>Solsong là gì</h3>
          <h2>Một món quà bằng âm nhạc, viết cho đúng một người.</h2>
          <p>
            Chúng tôi tin những điều khó nói thành lời thì dễ nói hơn bằng một bài hát. Solsong giúp bất kỳ ai, không cần biết nhạc, cũng có
            thể tặng người thân một bài hát mang tên, kỷ niệm và lời nhắn của riêng họ.
          </p>
          <p>Solsong là sản phẩm của Công ty TNHH Solyc Spaces, phát triển tại Hà Nội.</p>
        </section>
        <div className="ab-two">
          <section className="ab-card">
            <h3>Điều chúng tôi giữ</h3>
            <ul className="vals">
              <li>
                <span aria-hidden="true">♪</span>
                <div>
                  <b>Riêng cho một người</b>Mỗi bài viết từ câu chuyện bạn kể, không dùng lại cho ai khác.
                </div>
              </li>
              <li>
                <span aria-hidden="true">🔒</span>
                <div>
                  <b>Dữ liệu của bạn là của bạn</b>Chỉ dùng để tạo bài hát; bạn xem, tải về hoặc xoá được bất cứ lúc nào.
                </div>
              </li>
              <li>
                <span aria-hidden="true">✦</span>
                <div>
                  <b>Minh bạch về AI</b>Lời, nhạc và hình được tạo với sự hỗ trợ của AI, và chúng tôi nói rõ điều đó.
                </div>
              </li>
            </ul>
          </section>
          <section className="ab-co" aria-label="Chủ sở hữu">
            <div className="brand">
              <SolycMark word />
            </div>
            <h3>Chủ sở hữu</h3>
            <p className="name">{CO.name}</p>
            <dl>
              <dt aria-hidden="true">§</dt>
              <dd>{CO.license}</dd>
              <dt aria-hidden="true">⌂</dt>
              <dd>{CO.address}</dd>
              <dt aria-hidden="true">☎</dt>
              <dd>
                Hotline: <a href={CO.tel}>{CO.hotline}</a>
              </dd>
              <dt aria-hidden="true">✉</dt>
              <dd>
                Email: <a href={`mailto:${CO.email}`}>{CO.email}</a>
              </dd>
            </dl>
            <div className="ab-contact">
              <a href={CO.tel}>Gọi hotline</a>
              <a className="ghost" href={`mailto:${CO.email}`}>
                Gửi email
              </a>
            </div>
          </section>
        </div>
      </div>
      <footer className="h-foot">
        <div className="h-wrap">
          <SolycLegal short />
        </div>
      </footer>
    </main>
  );
}
