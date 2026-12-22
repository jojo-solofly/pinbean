#!/usr/bin/env python3
"""把色板和兑换码哈希打进网页，输出 dist/index.html
用法: python3 build.py [--no-code]
"""
import json, os, sys, shutil

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(ROOT, 'site', 'index.html')
DIST = os.path.join(ROOT, 'dist')
PAL = os.path.join(ROOT, 'site', 'palette.json')
CODES = os.path.join(HERE, 'codes.json')

def main():
    html = open(SRC, encoding='utf-8').read()
    palette = json.load(open(PAL, encoding='utf-8'))
    if os.path.exists(CODES):
        codes = json.load(open(CODES, encoding='utf-8'))
    else:
        codes = {'salt': 'none', 'hashes': []}
    require = 'false' if '--no-code' in sys.argv else 'true'
    cfg_path = os.path.join(HERE, 'config.json')
    cfg = json.load(open(cfg_path, encoding='utf-8')) if os.path.exists(cfg_path) else {}
    urls = cfg.get('q_worker_urls') or ([cfg['q_worker_url']] if cfg.get('q_worker_url') else [])
    html = html.replace('__Q_WORKERS__', json.dumps([u.rstrip('/') for u in urls]))
    html = html.replace('__PALETTE_JSON__', json.dumps(palette, ensure_ascii=False).replace('<', '\\u003c'))
    html = html.replace('__CODES_JSON__', json.dumps(codes).replace('<', '\\u003c'))
    html = html.replace('__REQUIRE_CODE__', require)
    os.makedirs(DIST, exist_ok=True)
    out = os.path.join(DIST, 'index.html')
    open(out, 'w', encoding='utf-8').write(html)
    print(f"→ {out}  色板 {len(palette['colors'])} 色，兑换码 {len(codes['hashes'])} 个，需要兑换码: {require}")

if __name__ == '__main__':
    main()
