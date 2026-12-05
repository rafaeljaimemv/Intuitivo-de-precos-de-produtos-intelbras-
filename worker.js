// Servidor do app "Preços" (Cloudflare Worker). Consulta o Google Shopping via SerpApi.
// Variáveis a configurar no Cloudflare:  SERPAPI_KEY (segredo)  ·  APP_TOKEN (segredo, uma senha sua)  ·  ALLOWED_ORIGIN (opcional)
const num = (s) => { const m = String(s || "").match(/([\d.]+,\d{2}|\d+)/); if (!m) return null;
  const v = parseFloat(m[1].includes(",") ? m[1].replace(/\./g, "").replace(",", ".") : m[1]); return isFinite(v) ? v : null; };
const frete = (d) => { if (!d) return null; if (/gr[aá]tis|free/i.test(d)) return 0; return /R\$/.test(d) ? num(d) : null; };

export default {
  async fetch(req, env, ctx) {
    const cors = { "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*", "Access-Control-Allow-Headers": "x-app-token", "Access-Control-Allow-Methods": "GET,OPTIONS", "Vary": "Origin" };
    const json = (o, st = 200, extra = {}) => new Response(JSON.stringify(o), { status: st, headers: { "content-type": "application/json; charset=utf-8", ...cors, ...extra } });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (env.APP_TOKEN && req.headers.get("x-app-token") !== env.APP_TOKEN) return json({ erro: "Senha do app incorreta." }, 401);

    const u = new URL(req.url);
    if (u.pathname === "/img") {
      const src = u.searchParams.get("u") || "";
      let t; try { t = new URL(src); } catch (e) { return json({ erro: "Endereço da imagem inválido." }, 400); }
      if (t.protocol !== "https:" || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[)/.test(t.hostname)) return json({ erro: "Endereço não permitido." }, 400);
      let ir; try { ir = await fetch(t.href, { headers: { "user-agent": "Mozilla/5.0" }, cf: { cacheTtl: 86400, cacheEverything: true } }); } catch (e) { return json({ erro: "Falha ao baixar a imagem." }, 502); }
      const ct = ir.headers.get("content-type") || "";
      if (!ir.ok || !/^image\//i.test(ct)) return json({ erro: "Não é uma imagem." }, 502);
      const buf = await ir.arrayBuffer();
      if (buf.byteLength > 4000000) return json({ erro: "Imagem grande demais." }, 413);
      return new Response(buf, { headers: { "content-type": ct, "cache-control": "public, max-age=86400", ...cors } });
    }
    if (!env.SERPAPI_KEY) return json({ erro: "Servidor sem chave do SerpApi." }, 500);
    const q = (u.searchParams.get("q") || "").trim().slice(0, 100);
    const ib = u.searchParams.get("ib") === "1";
    if (q.length < 2) return json({ erro: "Digite o que procura." }, 400);

    const ck = new Request(u.origin + "/cache?" + new URLSearchParams({ q: q.toLowerCase(), ib: ib ? "1" : "0" }));
    const cache = typeof caches !== "undefined" ? caches.default : null;
    if (cache) { const hit = await cache.match(ck); if (hit) { const b = await hit.text(); return new Response(b, { headers: { "content-type": "application/json; charset=utf-8", ...cors, "x-cache": "HIT" } }); } }

    const api = new URL("https://serpapi.com/search.json");
    api.search = new URLSearchParams({ engine: "google_shopping", q, gl: "br", hl: "pt-br", google_domain: "google.com.br", sort_by: "1", api_key: env.SERPAPI_KEY }).toString();
    let r;
    try { r = await fetch(api); } catch (e) { return json({ erro: "Não consegui falar com o SerpApi." }, 502); }
    if (!r.ok) return json({ erro: "SerpApi respondeu " + r.status + (r.status === 429 ? " (limite de buscas do mês)" : "") }, 502);
    const d = await r.json();
    if (d.error && !d.shopping_results) return json({ erro: String(d.error) }, 502);

    let itens = (d.shopping_results || []).map((x) => ({
      t: x.title || "", s: x.source || "Loja", p: typeof x.extracted_price === "number" ? x.extracted_price : num(x.price),
      f: frete(x.delivery), l: x.link || x.product_link || "", img: x.thumbnail || "", n: x.rating || null,
    })).filter((x) => x.p > 0 && x.t);
    if (ib) itens = itens.filter((x) => /intelbras/i.test(x.t));
    itens.sort((a, b) => (a.p + (a.f || 0)) - (b.p + (b.f || 0)));
    const body = JSON.stringify({ q, total: itens.length, itens: itens.slice(0, 40), em: new Date().toISOString() });
    const res = new Response(body, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=3600", ...cors, "x-cache": "MISS" } });
    if (cache) ctx.waitUntil(cache.put(ck, new Response(body, { headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" } })));
    return res;
  },
};
