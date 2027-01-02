// CORΛX — rota do QR do lojista. Só cotação + montagem do QR:
// nenhum valor passa pelo servidor, nada é guardado (sem cadastro,
// sem banco). O endereço do lojista vai na resposta e não é salvo.
//
// Correção 2027-01-02: /qr/charge retornava 503 no Render com
// /swap/prices OK — a AwesomeAPI (fonte única do dólar) falha a
// partir do IP do Render (bloqueio/429/timeout de datacenter) e o
// Promise.all derrubava a rota inteira, com erro engolido.
// Agora: 4 fontes de câmbio em paralelo (primeira válida vence,
// igual à API do MACRO), fallback de preço da stable (Coinbase)
// se o CoinGecko falhar, último câmbio bom por até 15 min
// declarado, e log do erro no servidor. Sem nenhuma fonte,
// 503 honesto — nunca inventar câmbio.
const express = require("express");
const { getPrices } = require("./swap");
const { buildCharge } = require("./qr");

const router = express.Router();

const TIMEOUT_MS = 4000;
const CACHE_MS = 60_000;
const ULTIMO_BOM_MS = 15 * 60_000;

function fetchJson(url, fetchImpl = fetch) {
  return fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) }).then((res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status} em ${new URL(url).hostname}`);
    return res.json();
  });
}

function validaDolar(v) {
  const n = Number(v);
  // Sanidade: dólar fora de R$ 3–10 é fonte quebrada, não cotação.
  if (!(n > 3 && n < 10)) throw new Error(`dólar fora da faixa de sanidade: ${v}`);
  return n;
}

// Fontes de USD/BRL, todas públicas sem chave.
const FONTES_DOLAR = [
  {
    nome: "AwesomeAPI (dólar comercial)",
    url: "https://economia.awesomeapi.com.br/json/last/USD-BRL",
    extrai: (b) => validaDolar(b && b.USDBRL && b.USDBRL.bid),
  },
  {
    nome: "Frankfurter/BCE",
    url: "https://api.frankfurter.dev/v1/latest?base=USD&symbols=BRL",
    extrai: (b) => validaDolar(b && b.rates && b.rates.BRL),
  },
  {
    nome: "ExchangeRate-API",
    url: "https://open.er-api.com/v6/latest/USD",
    extrai: (b) => validaDolar(b && b.rates && b.rates.BRL),
  },
  {
    // PTAX do Banco Central: só dia útil, volta até 7 dias.
    nome: "Banco Central (PTAX)",
    url: null, // montada em buscaPtax
    extrai: (b) => validaDolar(b && b.value && b.value[0] && b.value[0].cotacaoVenda),
  },
];

async function buscaPtax(fetchImpl) {
  for (let volta = 0; volta < 7; volta++) {
    const d = new Date(Date.now() - volta * 86_400_000);
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const url =
      "https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/" +
      `CotacaoDolarDia(dataCotacao=@dataCotacao)?@dataCotacao='${mm}-${dd}-${d.getUTCFullYear()}'&$top=1&$format=json`;
    const body = await fetchJson(url, fetchImpl);
    if (body && Array.isArray(body.value) && body.value.length) return body;
  }
  throw new Error("PTAX sem cotação nos últimos 7 dias");
}

let dolarCache = { at: 0, data: null };
async function getUsdBrl(fetchImpl = fetch) {
  if (dolarCache.data && Date.now() - dolarCache.at < CACHE_MS) return dolarCache.data;
  const tentativas = FONTES_DOLAR.map(async (fonte) => {
    const body = fonte.url ? await fetchJson(fonte.url, fetchImpl) : await buscaPtax(fetchImpl);
    return { usdBrl: fonte.extrai(body), fonteDolar: fonte.nome };
  });
  try {
    const data = await Promise.any(tentativas);
    dolarCache = { at: Date.now(), data };
    return data;
  } catch (e) {
    const motivos = (e.errors || [e]).map((x) => x.message).join(" | ");
    console.error("[qr] câmbio indisponível em todas as fontes:", motivos);
    // Último câmbio bom recente, declarado — melhor que derrubar
    // a cobrança por blip de fonte; vencido, erro honesto.
    if (dolarCache.data && Date.now() - dolarCache.at < ULTIMO_BOM_MS) {
      return { ...dolarCache.data, fonteDolar: `${dolarCache.data.fonteDolar} (último valor, ${new Date(dolarCache.at).toISOString()})` };
    }
    throw new Error("câmbio indisponível em todas as fontes");
  }
}

// Preço da stable em US$: CoinGecko (getPrices) primeiro; se cair
// ou faltar a moeda, Coinbase spot público. Nunca assumir 1,00.
async function getCoinPriceUsd(coin, fetchImpl = fetch) {
  try {
    const prices = await getPrices();
    const p = prices && prices.prices && prices.prices[coin];
    if (p > 0) return { coinPriceUsd: p, fonteMoeda: "CoinGecko", fetchedAt: prices.fetchedAt };
    throw new Error(`CoinGecko sem ${coin}`);
  } catch (e) {
    console.error("[qr] preço CoinGecko falhou, tentando Coinbase:", e.message);
    const body = await fetchJson(
      `https://api.coinbase.com/v2/prices/${coin}-USD/spot`, fetchImpl);
    const p = Number(body && body.data && body.data.amount);
    if (!(p > 0.9 && p < 1.1)) throw new Error(`Coinbase sem preço são de ${coin}`);
    return { coinPriceUsd: p, fonteMoeda: "Coinbase", fetchedAt: new Date().toISOString() };
  }
}

// GET /qr/charge?brl=100&coin=USDT&address=0x...&network=polygon
router.get("/charge", async (req, res) => {
  try {
    const coin = String(req.query.coin || "USDT").toUpperCase();
    const [preco, dolar] = await Promise.all([getCoinPriceUsd(coin), getUsdBrl()]);
    const charge = buildCharge({
      brl: req.query.brl,
      coin,
      network: String(req.query.network || "polygon").toLowerCase(),
      address: String(req.query.address || ""),
      coinPriceUsd: preco.coinPriceUsd,
      usdBrl: dolar.usdBrl,
      fonteDolar: dolar.fonteDolar,
      fetchedAt: preco.fetchedAt,
    });
    if (charge.erro) return res.status(400).json({ success: false, message: charge.erro });
    // qr.js rotula a fonte da moeda como CoinGecko; corrige se foi fallback.
    if (preco.fonteMoeda !== "CoinGecko") {
      charge.fonte = `${preco.fonteMoeda} (${coin}/US$) + ${dolar.fonteDolar}`;
    }
    res.json({ success: true, charge });
  } catch (e) {
    console.error("[qr] /charge 503:", e.message);
    res.status(503).json({ success: false, message: "Cotação indisponível agora. Tente de novo em instantes." });
  }
});

module.exports = router;
module.exports.getUsdBrl = getUsdBrl;
module.exports.FONTES_DOLAR = FONTES_DOLAR;
