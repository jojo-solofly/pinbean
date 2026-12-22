/**
 * 拼豆 Q 版中转服务（Cloudflare Worker）
 *
 * 作用：收买家的照片 + 兑换码 → 校验码（一次性）→ 调画图接口出 Q 版 → 把图返回给网页。
 * 照片只在内存里过一遍，不落盘、不存储。
 *
 * 需要绑定：
 *   KV 命名空间 CODES   —— 存兑换码状态（用 tools/upload_codes.py 写入）
 *   环境变量/Secret：
 *     PROVIDER        "ark"（火山引擎豆包 Seedream，默认）| "dashscope"（阿里通义万相）
 *     API_KEY         画图接口密钥
 *     ARK_MODEL       默认 "doubao-seedream-4-0-20260415"；省钱可换 5.0-flash（以方舟控制台“模型列表”里的名字为准）
 *     ALLOW_ORIGIN    网页所在域名，例如 "https://pindou.example.com"；本地测试可填 "*"
 *     DAILY_CAP       每天最多出图张数（防止异常刷量），默认 200
 *     ADMIN_TOKEN     补码口令（Secret）。自动造码：浏览器打开 /admin/new?token=口令&n=50  （导入已有码：/admin/add?token=口令&codes=PQ-xxxx,PQ-yyyy）
 */

const PROMPT_Q = [
  '把照片里的人物画成可爱的二头身Q版卡通头像：大头小身，头部占画面高度的三分之二，正面朝向镜头，大眼睛，圆脸，',
  '粗黑色描边，纯白色背景，色块平涂，没有渐变、阴影和高光，整幅图颜色不超过10种，适合做像素拼豆图纸。',
  '保留人物的发型、发色、肤色、眼镜、帽子、衣服颜色等辨识特征；如果照片里有宠物或手里拿着的物品也一并保留并画成同样风格。只画人物，不要文字。'
].join('');

export default {
  async fetch(req, env) {
    const cors = corsHeaders(env);
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const url = new URL(req.url);

    if (url.pathname === '/health') return json({ ok: true }, cors);

    // 补码 / 查码（浏览器直接打开即可）
    if (url.pathname.startsWith('/admin/')) {
      if (!env.ADMIN_TOKEN || url.searchParams.get('token') !== env.ADMIN_TOKEN) return json({ ok: false, reason: 'forbidden' }, cors, 403);
      if (url.pathname === '/admin/add') {
        const uses = parseInt(url.searchParams.get('uses') || '2', 10);
        const list = (url.searchParams.get('codes') || '').split(/[\s,]+/).map(norm).filter(c => c.length >= 6);
        let added = 0;
        for (const c of list) { if (!(await env.CODES.get('code:' + c))) { await env.CODES.put('code:' + c, JSON.stringify({ uses })); added++; } }
        return json({ ok: true, added, total: list.length }, cors);
      }
      if (url.pathname === '/admin/issue') {
        // 发货工具用：每调用一次现造一个新码并入库，返回纯文本（只有码本身）。永不枯竭。
        const uses = parseInt(url.searchParams.get('uses') || '2', 10);
        const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let c;
        do { const b = Array.from(crypto.getRandomValues(new Uint8Array(8))).map(x => A[x % A.length]).join(''); c = `PQ-${b.slice(0, 4)}-${b.slice(4)}`; } while (await env.CODES.get('code:' + norm(c)));
        await env.CODES.put('code:' + norm(c), JSON.stringify({ uses, made: Date.now(), via: 'issue' }));
        return new Response(c, { headers: { 'Content-Type': 'text/plain; charset=utf-8', ...cors } });
      }
      if (url.pathname === '/admin/new') {
        // 自动造码：/admin/new?token=口令&n=50&uses=2  → 生成并入库，返回纯文本列表（一行一个）
        const n = Math.min(500, parseInt(url.searchParams.get('n') || '50', 10));
        const uses = parseInt(url.searchParams.get('uses') || '2', 10);
        const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const out = [];
        while (out.length < n) {
          const b = Array.from(crypto.getRandomValues(new Uint8Array(8))).map(x => A[x % A.length]).join('');
          const c = `PQ-${b.slice(0, 4)}-${b.slice(4)}`;
          if (await env.CODES.get('code:' + norm(c))) continue;
          await env.CODES.put('code:' + norm(c), JSON.stringify({ uses, made: Date.now() })); out.push(c);
        }
        return new Response(out.join('\n') + '\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8', ...cors } });
      }
      if (url.pathname === '/admin/check') {
        const st = await codeState(env, url.searchParams.get('code'));
        return json({ ok: st.ok, left: st.left, reason: st.reason }, cors);
      }
    }

    if (url.pathname === '/check' && req.method === 'POST') {
      // 只查码是否有效（不消耗）
      const { code } = await req.json().catch(() => ({}));
      const st = await codeState(env, code);
      return json({ ok: st.ok, left: st.left, reason: st.reason }, cors);
    }

    if (url.pathname === '/qify' && req.method === 'POST') {
      try {
        const form = await req.formData();
        const code = form.get('code');
        const file = form.get('photo');
        if (!file || typeof file === 'string') return json({ ok: false, reason: 'no_photo' }, cors, 400);
        if (file.size > 4 * 1024 * 1024) return json({ ok: false, reason: 'too_large' }, cors, 413);

        const st = await codeState(env, code);
        if (!st.ok) return json({ ok: false, reason: st.reason }, cors, 403);

        // 每日上限
        const day = new Date().toISOString().slice(0, 10);
        const used = parseInt((await env.CODES.get('daily:' + day)) || '0', 10);
        if (used >= parseInt(env.DAILY_CAP || '200', 10)) return json({ ok: false, reason: 'daily_cap' }, cors, 429);

        const bytes = new Uint8Array(await file.arrayBuffer());
        const b64 = toBase64(bytes);
        const mime = file.type || 'image/jpeg';

        let imageUrlOrB64;
        if ((env.PROVIDER || 'ark') === 'ark') imageUrlOrB64 = await callArk(env, b64, mime);
        else imageUrlOrB64 = await callDashscope(env, b64, mime);

        // 成功后才扣码、计数
        await consumeCode(env, code, st);
        await env.CODES.put('daily:' + day, String(used + 1), { expirationTtl: 60 * 60 * 48 });

        return json({ ok: true, image: imageUrlOrB64, left: st.left - 1 }, cors);
      } catch (e) {
        return json({ ok: false, reason: 'provider_error', detail: String(e.message || e).slice(0, 300) }, cors, 502);
      }
    }
    return new Response('not found', { status: 404, headers: cors });
  }
};

// ---------- 兑换码（KV 里存 { uses: 剩余次数 }）----------
function norm(c) { return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
async function codeState(env, code) {
  const n = norm(code);
  if (n.length < 6) return { ok: false, reason: 'bad_code' };
  const raw = await env.CODES.get('code:' + n);
  if (!raw) return { ok: false, reason: 'bad_code' };
  const rec = JSON.parse(raw);
  if (rec.uses <= 0) return { ok: false, reason: 'used_up', left: 0 };
  return { ok: true, left: rec.uses, key: 'code:' + n, rec };
}
async function consumeCode(env, code, st) {
  st.rec.uses -= 1; st.rec.last = Date.now();
  await env.CODES.put(st.key, JSON.stringify(st.rec));
}

// ---------- 画图接口 ----------
// 火山引擎方舟（豆包 Seedream 图生图）。接口为 OpenAI 兼容格式：POST /api/v3/images/generations
async function callArk(env, b64, mime) {
  const r = await fetch('https://ark.cn-beijing.volces.com/api/v3/images/generations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.API_KEY },
    body: JSON.stringify({
      model: env.ARK_MODEL || 'doubao-seedream-4-0-20260415',
      prompt: PROMPT_Q,
      image: `data:${mime};base64,${b64}`,
      size: '1024x1024',
      response_format: 'b64_json',
      watermark: false
    })
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || JSON.stringify(j).slice(0, 200));
  const d = j.data?.[0];
  if (d?.b64_json) return 'data:image/png;base64,' + d.b64_json;
  if (d?.url) return await urlToDataUrl(d.url);
  throw new Error('no image in response');
}

// 阿里云百炼 DashScope（通义万相 图像编辑/风格化）。异步任务：创建 → 轮询。
async function callDashscope(env, b64, mime) {
  const create = await fetch('https://dashscope.aliyuncs.com/api/v1/services/aigc/image2image/image-synthesis', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.API_KEY, 'X-DashScope-Async': 'enable' },
    body: JSON.stringify({
      model: env.DS_MODEL || 'wanx2.1-imageedit',
      input: { function: 'stylization_all', prompt: PROMPT_Q, base_image_url: `data:${mime};base64,${b64}` },
      parameters: { n: 1 }
    })
  });
  const cj = await create.json();
  const task = cj.output?.task_id;
  if (!task) throw new Error(cj.message || JSON.stringify(cj).slice(0, 200));
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 1500));
    const q = await fetch('https://dashscope.aliyuncs.com/api/v1/tasks/' + task, { headers: { Authorization: 'Bearer ' + env.API_KEY } });
    const qj = await q.json();
    const s = qj.output?.task_status;
    if (s === 'SUCCEEDED') return await urlToDataUrl(qj.output.results[0].url);
    if (s === 'FAILED') throw new Error(qj.output?.message || 'task failed');
  }
  throw new Error('timeout');
}

// ---------- 工具 ----------
async function urlToDataUrl(u) { const r = await fetch(u); if (!r.ok) throw new Error('fetch image ' + r.status); const ct = r.headers.get('content-type') || 'image/png'; return `data:${ct};base64,` + toBase64(new Uint8Array(await r.arrayBuffer())); }
function corsHeaders(env) {
  return { 'Access-Control-Allow-Origin': env.ALLOW_ORIGIN || '*', 'Access-Control-Allow-Methods': 'POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
}
function json(obj, cors, status = 200) { return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...cors } }); }
function toBase64(bytes) { let s = ''; const CH = 0x8000; for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH)); return btoa(s); }
