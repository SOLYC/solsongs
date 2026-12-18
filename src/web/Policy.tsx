// Trang /chinh-sach/<slug>: 7 chinh sach cua cong ty (noi dung trong src/content/policies), giao dien trang chu (.home.ab) nhu /ve-chung-toi.
import {Fragment, type ReactNode} from 'react';
import {PageNav, SolycLegal} from './Solyc';
import {POLICIES, type Block, type Policy, parseMd, policyHref, updatedOf} from './policies';

/** **dam** va dia chi email/duong dan trong mot dong chu. */
function inline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*)/).map((part, i) => {
    const bold = /^\*\*(.+)\*\*$/.exec(part);
    const body = bold ? bold[1] : part;
    const pieces = body.split(/([\w.+-]+@[\w-]+(?:\.[\w-]+)+|solsong\.ai\b)/).map((p, j) => {
      if (/^[\w.+-]+@/.test(p)) return <a key={j} href={`mailto:${p}`}>{p}</a>;
      if (p === 'solsong.ai') return <a key={j} href="/">{p}</a>;
      return <Fragment key={j}>{p}</Fragment>;
    });
    return bold ? <b key={i}>{pieces}</b> : <Fragment key={i}>{pieces}</Fragment>;
  });
}

function BlockView({b}: {b: Block}) {
  switch (b.t) {
    case 'h1':
      return null; // tieu de da o phan dau trang
    case 'h2':
      return <h2>{inline(b.text)}</h2>;
    case 'h3':
      return <h4>{inline(b.text)}</h4>;
    case 'p':
      return <p>{inline(b.text)}</p>;
    case 'meta':
      return (
        <div className="pl-doc-meta">
          {b.lines.map((l, i) => (
            <div key={i}>{inline(l)}</div>
          ))}
        </div>
      );
    case 'ul':
    case 'ol': {
      const L = b.t;
      return (
        <L>
          {b.items.map((it, i) => (
            <li key={i}>{inline(it)}</li>
          ))}
        </L>
      );
    }
    case 'table':
      return (
        <div className="pl-table">
          <table>
            <thead>
              <tr>
                {b.head.map((h, i) => (
                  <th key={i} style={{textAlign: b.align[i]}}>
                    {inline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j} style={{textAlign: b.align[j]}}>
                      {inline(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export function PolicyPage({policy, onHome, onCreate}: {policy: Policy | null; onHome: () => void; onCreate: () => void}) {
  const p = policy ?? POLICIES[0];
  const blocks = parseMd(p.md);
  const updated = updatedOf(p.md);
  document.title = `${p.title} — Solsong`;
  return (
    <main className="home ab pl">
      <PageNav onHome={onHome} onCreate={onCreate} />
      <header className="ab-hero pl-hero">
        <div className="k">Chính sách &amp; điều khoản</div>
        <h1>{p.title}</h1>
        {updated && <p>Cập nhật ngày {updated}</p>}
      </header>
      <div className="ab-body pl-body">
        <nav className="pl-side" aria-label="Các chính sách">
          <h3>Chính sách</h3>
          {POLICIES.map(x => (
            <a key={x.slug} href={policyHref(x.slug)} className={x.slug === p.slug ? 'on' : undefined} aria-current={x.slug === p.slug ? 'page' : undefined}>
              {x.short}
            </a>
          ))}
        </nav>
        <article className="ab-card pl-doc">
          {!policy && <p className="pl-miss">Không tìm thấy trang này. Dưới đây là Chính sách website.</p>}
          {blocks.map((b, i) => (
            <BlockView key={i} b={b} />
          ))}
        </article>
      </div>
      <footer className="h-foot">
        <div className="h-wrap">
          <SolycLegal short />
        </div>
      </footer>
    </main>
  );
}
