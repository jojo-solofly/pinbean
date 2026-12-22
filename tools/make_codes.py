#!/usr/bin/env python3
"""生成兑换码。
用法:  python3 make_codes.py 500 [--prefix PD] [--uses 2]
  PD 开头 = 直转图纸（只校验哈希，不限次数）
  PQ 开头 = Q 版（--uses 为可生成 Q 版的次数，默认 2），同时会生成 kv_bulk_*.json 供上传到 Worker 的 KV
输出:
  codes_YYYYMMDD.txt   一行一个码，直接上传到闲鱼自动发货工具当"卡密"
  codes.json           只含哈希，打进网页；网页里看不到明文码
注意: 每次运行都会把新码追加进 codes.json（不会覆盖旧码），旧码继续有效。
"""
import sys, json, secrets, hashlib, os, datetime, string

HERE = os.path.dirname(os.path.abspath(__file__))
STATE = os.path.join(HERE, 'codes.json')
ALPHABET = ''.join(c for c in string.ascii_uppercase + string.digits if c not in 'O0I1')  # 去掉易混淆字符

def new_code(prefix):
    body = ''.join(secrets.choice(ALPHABET) for _ in range(8))
    return f"{prefix}-{body[:4]}-{body[4:]}"

def norm(code):
    return ''.join(ch for ch in code.upper() if ch.isalnum())

def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 100
    prefix = 'PD'
    if '--prefix' in sys.argv:
        prefix = sys.argv[sys.argv.index('--prefix') + 1].upper()
    if os.path.exists(STATE):
        state = json.load(open(STATE, encoding='utf-8'))
    else:
        state = {'salt': secrets.token_hex(16), 'hashes': []}
    salt = state['salt']
    existing = set(state['hashes'])
    codes = []
    while len(codes) < n:
        c = new_code(prefix)
        h = hashlib.sha256((salt + norm(c)).encode()).hexdigest()
        if h in existing:
            continue
        existing.add(h); state['hashes'].append(h); codes.append(c)
    json.dump(state, open(STATE, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    uses = int(sys.argv[sys.argv.index('--uses') + 1]) if '--uses' in sys.argv else 2
    if prefix == 'PQ':
        kv = [{'key': 'code:' + norm(c), 'value': json.dumps({'uses': uses})} for c in codes]
        kvp = os.path.join(HERE, f"kv_bulk_{datetime.date.today():%Y%m%d}_{len(codes)}.json")
        json.dump(kv, open(kvp, 'w'), ensure_ascii=False)
        print(f"KV 导入文件 → {kvp}   上传命令: npx wrangler kv bulk put {os.path.basename(kvp)} --binding CODES --remote")
    out = os.path.join(HERE, f"codes_{prefix}_{datetime.date.today():%Y%m%d}_{len(codes)}.txt")
    with open(out, 'w', encoding='utf-8') as f:
        f.write('\n'.join(codes) + '\n')
    print(f"生成 {len(codes)} 个码 → {out}")
    print(f"哈希已写入 {STATE}（累计 {len(state['hashes'])} 个）。接下来运行 build.py 重新打包网页。")

if __name__ == '__main__':
    main()
