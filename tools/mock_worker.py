# 本地模拟 Q 版服务：/check 返回剩余次数，/qify 返回一张“Q版”（其实是把上传图做卡通化滤镜），用于联调网页
import json, io, base64, re
from http.server import BaseHTTPRequestHandler, HTTPServer
from PIL import Image, ImageFilter, ImageOps
LEFT={'PQTEST1234':2}
class H(BaseHTTPRequestHandler):
    def _cors(self): self.send_header('Access-Control-Allow-Origin','*'); self.send_header('Access-Control-Allow-Headers','Content-Type')
    def do_OPTIONS(self): self.send_response(204); self._cors(); self.end_headers()
    def _json(self,o,code=200):
        b=json.dumps(o).encode(); self.send_response(code); self._cors(); self.send_header('Content-Type','application/json'); self.send_header('Content-Length',len(b)); self.end_headers(); self.wfile.write(b)
    def do_POST(self):
        if self.path=='/check':
            d=json.loads(self.rfile.read(int(self.headers['Content-Length']))); c=''.join(ch for ch in d.get('code','').upper() if ch.isalnum())
            return self._json({'ok':LEFT.get(c,0)>0,'left':LEFT.get(c,0)})
        if self.path=='/qify':
            body=self.rfile.read(int(self.headers['Content-Length'])); bd=re.search(r'boundary=(.+)',self.headers['Content-Type']).group(1).encode()
            parts={}
            for part in body.split(b'--'+bd)[1:-1]:
                hdr,_,val=part.partition(b'\r\n\r\n'); name=re.search(rb'name="([^"]+)"',hdr).group(1).decode(); parts[name]=val.rstrip(b'\r\n')
            c=''.join(ch for ch in parts.get('code',b'').decode().upper() if ch.isalnum())
            class F: pass
            f={'photo':F()}; f['photo'].file=io.BytesIO(parts['photo'])
            if LEFT.get(c,0)<=0: return self._json({'ok':False,'reason':'used_up'},403)
            im=Image.open(io.BytesIO(f['photo'].file.read())).convert('RGB')
            im=ImageOps.posterize(im,3).filter(ImageFilter.SMOOTH_MORE)  # 假装是 Q 版
            bg=Image.new('RGB',(1024,1024),'white'); im.thumbnail((900,900)); bg.paste(im,((1024-im.width)//2,(1024-im.height)//2))
            buf=io.BytesIO(); bg.save(buf,'PNG'); LEFT[c]-=1
            return self._json({'ok':True,'image':'data:image/png;base64,'+base64.b64encode(buf.getvalue()).decode(),'left':LEFT[c]})
        self._json({'ok':False},404)
    def log_message(self,*a): pass
HTTPServer(('127.0.0.1',8787),H).serve_forever()
