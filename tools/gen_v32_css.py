"""Sinh src/web/v32.css tu ref/solsongs-v3.2.html: phan CSS "Tro chuyen" va "Dang nhap & tai khoan".

Moi selector duoc boc trong `.studio` (giong studio.css) de khong dung toi trang chu.
Bien mau cua v3.2 khac studio.css (vd --gold, --bad) nen dat lai tren `.v32` (lop goc cua cac khoi moi).
Chay: python -X utf8 tools/gen_v32_css.py
"""
import io
import re

SRC = 'ref/solsongs-v3.4-v3.html'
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


# ── Studio "Hat loi cua ban" + man loi vao (v3.2, tu "/* chung */" den "/* chờ */") ──
# Boc trong `.studio .v32s` (lop goc cua Entry/OwnStudio) de khong dung bang hoi cu (.wiz, .chip... cua v1.6.1).
OUT2 = 'src/web/v32studio.css'
S_START = '/* chung */'
S_END = '/* chờ */'
SKIP = ('.rec', '.recbtn', '.timer', '.hint', '.consent', '.profile', '.pgrid')  # "Giong cua toi": khong lam


def prefix_s(sel: str) -> str:
    out = []
    for part in sel.split(','):
        p = part.strip()
        if not p:
            continue
        if p == '.wrap':
            out.append('.studio .v32s')
        else:
            out.append('.studio .v32s ' + p)
    return ','.join(out)


a2 = html.index(S_START)
b2 = html.index(S_END, a2)
css2 = re.sub(r'/\*.*?\*/', '', html[a2:b2], flags=re.S)
css2 = css2.replace('@keyframes fade', '@keyframes v32-fade').replace('animation:fade ', 'animation:v32-fade ')
css2 = css2.replace('@keyframes pulse', '@keyframes v32-pulse').replace('animation:pulse ', 'animation:v32-pulse ')
rules = []
for r in walk(css2).split('\n'):
    rules.append(r)
body2 = '\n'.join(rules)
# walk() da them ".studio " o dau; doi sang ".studio .v32s "
body2 = body2.replace('.studio .wrap{', '.studio .v32s{')
body2 = re.sub(r'\.studio (?!\.v32s)', '.studio .v32s ', body2)
body2 = '\n'.join(l for l in body2.split('\n') if not any(('.v32s ' + k + '{') in l or ('.v32s ' + k + ' ') in l or ('.v32s ' + k + '.') in l or ('.v32s ' + k + ':') in l for k in SKIP))
# Cac dong @media cua v3.2 cho man loi vao + studio (chi lay luat thuoc cac khoi nay)
MQ = {
    '980px': '.wiz{grid-template-columns:1fr}.rail{position:static}.chapters,.poster{display:none}.entry{grid-template-columns:1fr}.how{grid-template-columns:1fr 1fr}',
    '640px': '.wrap{padding:18px 14px 40px}.qcard{padding:24px 18px 20px;border-radius:24px;min-height:0}.grid2,.sum{grid-template-columns:1fr}.keys{grid-template-columns:repeat(6,1fr)}.door{min-height:0;padding:24px}.how{grid-template-columns:1fr}',
}
mq_css = ''
for w, rules in MQ.items():
    mq_css += '@media(max-width:%s){%s}\n' % (w, ''.join(prefix_s(r.split('{')[0]) + '{' + r.split('{', 1)[1] + '}' for r in rules.split('}') if r.strip()))
header2 = ('/* Sinh boi tools/gen_v32_css.py tu ref/solsongs-v3.2.html (man loi vao + studio "Hat loi cua ban"). Khong sua tay. */\n')
io.open(OUT2, 'w', encoding='utf-8', newline='\n').write(header2 + '.studio .v32s{' + VARS + '}\n' + body2 + '\n' + mq_css + '\n')
print(OUT2, len(body2))
