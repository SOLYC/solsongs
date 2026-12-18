import {StudioShell} from './StudioShell';
import type {User} from './account';

/**
 * Khong mo duoc bai (mockups/khong-mo-duoc-bai.html): 403 = bai cua trinh duyet/tai khoan khac, 404 = khong co bai.
 * Thay cho man "Dang sang tac" quay vong mai. Khong hien ma loi ky thuat.
 */
export function NoAccess({status, user, onLogin, onSwitch, onMine, onNew, onHome, onAlbum}: {
  status: 403 | 404;
  /** undefined = dang hoi server, null = chua dang nhap */
  user: User | null | undefined;
  onLogin: () => void;
  /** Dang xuat roi mo cua so dang nhap, giu nguyen bai dang mo */
  onSwitch: () => void;
  onMine: () => void;
  onNew: () => void;
  onHome: () => void;
  onAlbum: () => void;
}) {
  const gift = (
    <p className="na-hint">
      Bạn được tặng bài hát này? Hãy mở <b>link nghe</b> mà người tặng gửi cho bạn.
    </p>
  );
  return (
    <StudioShell onHome={onHome} onAlbum={onAlbum}>
      <section className="step wait on">
        <div className="w-wrap">
          {status === 404 ? (
            <>
              <div className="na-ico" aria-hidden="true">🎵</div>
              <p className="ch light">KHÔNG TÌM THẤY</p>
              <h1 className="q">Không tìm thấy <span>bài hát</span></h1>
              <p className="sub">Đường link có thể bị sai hoặc thiếu ký tự. Kiểm tra lại link, hoặc tạo một bài hát mới.</p>
              <div className="na-acts">
                <button className="btn primary" onClick={onNew}>Tạo bài hát mới</button>
                <button className="btn ghost" onClick={onHome}>Về trang chủ</button>
              </div>
            </>
          ) : user ? (
            <>
              <div className="na-ico" aria-hidden="true">🔒</div>
              <p className="ch light">CHƯA MỞ ĐƯỢC</p>
              <h1 className="q">Bài hát này thuộc <span>tài khoản khác</span></h1>
              <p className="sub">
                Bạn đang đăng nhập bằng <b>{user.email}</b>. Nếu bài được tạo bằng email khác, hãy đăng nhập bằng email đó.
              </p>
              <div className="na-acts">
                <button className="btn primary" onClick={onSwitch}>Đăng nhập bằng email khác</button>
                <button className="btn ghost" onClick={onMine}>Bài hát của tôi</button>
              </div>
              {gift}
            </>
          ) : (
            <>
              <div className="na-ico" aria-hidden="true">🔒</div>
              <p className="ch light">CHƯA MỞ ĐƯỢC</p>
              <h1 className="q">Bài hát này đang ở <span>trình duyệt khác</span></h1>
              <p className="sub">Đăng nhập bằng email bạn đã dùng khi tạo bài để mở lại bài hát.</p>
              <div className="na-acts">
                <button className="btn primary" onClick={onLogin} disabled={user === undefined}>Đăng nhập để mở bài</button>
                <button className="btn ghost" onClick={onNew}>Tạo bài hát mới</button>
              </div>
              {gift}
            </>
          )}
        </div>
      </section>
    </StudioShell>
  );
}
