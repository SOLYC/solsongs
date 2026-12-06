"""Sinh src/web/v32.css tu ref/solsongs-v3.2.html: phan CSS "Tro chuyen" va "Dang nhap & tai khoan".

Moi selector duoc boc trong `.studio` (giong studio.css) de khong dung toi trang chu.
Bien mau cua v3.2 khac studio.css (vd --gold, --bad) nen dat lai tren `.v32` (lop goc cua cac khoi moi).
Chay: python -X utf8 tools/gen_v32_css.py
"""
import io
import re

SRC = 'ref/solsongs-v3.2.html'
OUT = 'src/web/v32.css'
START = '/* ================= V3.1 · TRÒ CHUYỆN ================= */'
END = '</style>'

VARS = ('--night:#141a2b;--plum:#2B1E3F;--gold:#FFC63D;--pink:#F0506E;--violet:#7A5AF8;--cream:#fbf6ee;'
        '--ink:#1d2a44;--muted:#6f7486;--line:#eadfce;--orange:#e47a35;--orange2:#c95a1e;--ok:#3fbf7f;--bad:#ff8a8a')


def prefix(sel: str) -> str:
    out = []
    for part in sel.split(','):
        p = part.strip()
        if not p:
            continue
        if p.startswith('body'):
            out.append(p)  # body.locked: giu nguyen
        elif p == '#vAcct' or p.startswith('#vAcct '):
            out.append('.studio .acct-page' + p[len('#vAcct'):])
        else:
            out.append('.studio ' + p)
    return ','.join(out)


def walk(css: str) -> str:
    res = []
    i = 0
    while i < len(css):
        j = css.find('{', i)
        if j < 0:
            break
        head = css[i:j].strip()
        if head.startswith('@keyframes'):
            depth, k = 0, j
            while True:
                if css[k] == '{':
                    depth += 1
                elif css[k] == '}':
                    depth -= 1
                    if depth == 0:
                        break
                k += 1
            res.append(css[i:k + 1].strip())
            i = k + 1
        elif head.startswith('@media'):
            depth, k = 0, j
            while True:
                if css[k] == '{':
                    depth += 1
                elif css[k] == '}':
                    depth -= 1
                    if depth == 0:
                        break
                k += 1
            res.append(head + '{' + walk(css[j + 1:k]) + '}')
            i = k + 1
        else:
            k = css.find('}', j)
            head = re.sub(r'/\*.*?\*/', '', head, flags=re.S).strip()
            res.append(prefix(head) + css[j:k + 1])
            i = k + 1
    return '\n'.join(res)


html = io.open(SRC, encoding='utf-8').read()
a = html.index(START)
b = html.index(END, a)
css = re.sub(r'/\*.*?\*/', '', html[a:b], flags=re.S)
body = walk(css)
header = ('/* Sinh boi tools/gen_v32_css.py tu ref/solsongs-v3.2.html (tro chuyen, dang nhap, tai khoan). Khong sua tay:\n'
          '   sua o cuoi file app.css/studio.css hoac chay lai script. */\n')
io.open(OUT, 'w', encoding='utf-8', newline='\n').write(header + '.studio .v32{' + VARS + '}\n' + body + '\n')
print(OUT, len(body))
