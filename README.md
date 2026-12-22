# pinbean · 照片变拼豆图纸（Q 版）

一个全自动的数字商品小项目：买家在闲鱼下单 → 自动收到兑换码 → 打开网页上传照片 → AI 生成 Q 版卡通 → 自动出 MARD 色号拼豆图纸（含用量表）。卖家不参与任何环节。

在线：https://pinbean.top

## 组成
| 目录 | 作用 |
|---|---|
| `site/` | 纯前端页面（裁剪、网格、MARD 色板匹配、卡通描边模式、图纸/用量表导出） |
| `worker/worker.js` | Cloudflare Worker：兑换码校验、调用火山引擎 Seedream 做图生图、用量计数、补码接口 |
| `tools/` | 兑换码生成、页面打包、端到端自测、本地模拟服务 |

## 技术点
- 颜色匹配用 CIEDE2000，Lab 空间 k-means 限色
- "卡通模式"按格子内深色占比保留黑描边，避免小图糊成一团
- Q 版生成后自动裁到主体、自动切 52×52
- 兑换码在前端先做 SHA-256 本地校验，再到服务端二次校验；无 crypto.subtle 时有纯 JS 回退
- 整套月成本 ≈ 域名 + 每张图约 0.2 元 API 费，其余 Cloudflare 免费额度

## 部署（简版）
1. Cloudflare 建 Worker `pindou-q`，绑定 KV `CODES`，环境变量：`API_KEY`（火山引擎）、`ARK_MODEL`、`ALLOW_ORIGIN`、`DAILY_CAP`、`ADMIN_TOKEN`
2. `python3 tools/make_codes.py 50 --prefix PQ --uses 2` 生成兑换码，导入 KV 并导入闲管家卡密库
3. `python3 tools/build.py` 打包 `dist/index.html`，部署为静态 Worker 并绑定域名

密钥、兑换码、管理地址都不在仓库里（见 `.gitignore`）。

色板数据来源：HansBug/pindou-color-data (MIT)、makebead/craft-color-codes (CC-BY-4.0)。
