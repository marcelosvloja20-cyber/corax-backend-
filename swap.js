// CORΛX Swap — cotação real + execução honesta.
//
// Decisão do dono (2026-12-06): CRX fica para outro momento. O foco
// agora são as moedas mais negociadas: USDC, USDT, BTC, ETH, SOL, KDA, POL.
//
// Duas camadas, separadas de propósito:
//
//   1) COTAÇÃO (implementada e verificável): preços ao vivo via
//      CoinGecko (API pública; chave gratuita opcional via
//      COINGECKO_API_KEY aumenta o limite) e, para pares na Solana,
//      cotação real do agregador Jupiter (lite-api, sem chave).
//      Para pares EVM (ETH/USDC/USDT na Ethereum), com a chave
//      ONEINCH_API_KEY configurada a cotação vem da Swap API v6
//      da 1inch — agregador escolhido pelo dono em 2026-12-06.
//      Sem a chave, a cotação EVM volta para a estimativa por
//      preço (CoinGecko). A cotação NUNCA inventa taxa ou preço.
//
//   2) EXECUÇÃO (não implementada nesta sessão, por decisão de
//      segurança): nenhum swap move fundos reais aqui. A execução
//      real exige assinatura na carteira do usuário (Web3Connect) e,
//      para EVM, uma chave de agregador (1inch/0x). O servidor nunca
//      guarda chave privada. POST /swap/execute responde 501 e
//      explica o que falta — nunca finge que executou.
//
// Redes (não dá para tratar as 6 como o mesmo token):
//   USDC / USDT — primário Ethereum (ERC-20); USDC e USDT também
//     existem na Solana (usados nas cotações Jupiter).
//   ETH — Ethereum, nativo.
//   BTC — Bitcoin, nativo. Não é token ERC-20: trocar BTC por outra
//     moeda exige BTC embrulhado (WBTC) ou bridge — "em breve".
//   SOL — Solana, nativo.
//   KDA — Kadena, nativo. Não há DEX EVM/Solana para KDA: exige DEX
//     da Kadena (ex. eckoDEX) ou bridge — "em breve".

const oneinch = require("./oneinch");
const COINGECKO_API_URL =
  process.env.COINGECKO_API_URL ||
  "https://api.coingecko.com/api/v3";
// Chave gratuita da CoinGecko (opcional): aumenta o limite de
// chamadas em relação ao IP compartilhado sem chave. Vai no
// Render como COINGECKO_API_KEY (nunca no chat). Sem a chave, o
// comportamento é o mesmo de antes (API pública sem chave).
const COINGECKO_API_KEY = process.env.COINGECKO_API_KEY || "";
const JUPITER_API_URL =
  process.env.JUPITER_API_URL || "https://lite-api.jup.ag/swap/v1";

// Preços CoinGecko: cache de 5 min para não estourar o rate limit
// da API pública gratuita (o IP compartilhado do Render toma 429
// com folga; 60 s era pouco). Se o CoinGecko falhar, NÃO martela de
// novo a cada requisição: espera-se COINGECKO_BACKOFF_MS antes de
// tentar de novo, servindo cache velho ou o fallback Coinbase.
const PRICE_CACHE_TTL_MS = 5 * 60 * 1000;
const COINGECKO_BACKOFF_MS = 60 * 1000;
const COINBASE_API_URL =
  process.env.COINBASE_API_URL || "https://api.coinbase.com/v2";
// Símbolos com preço spot em USD na Coinbase (sem chave). KDA não
// está lá — para KDA só CoinGecko (ou cache anterior) serve.
const COINBASE_SYMBOLS = ["USDC", "USDT", "BTC", "ETH", "SOL", "POL"];
let priceCache = { at: 0, data: null };
let lastCoinGeckoFailureAt = 0;
let lastCoinGeckoError = null;

const TOKENS = {
  USDC: {
    symbol: "USDC",
    name: "USD Coin",
    chain: "ethereum",
    coingeckoId: "usd-coin",
    decimals: 6,
    solanaMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  },
  USDT: {
    symbol: "USDT",
    name: "Tether",
    chain: "ethereum",
    coingeckoId: "tether",
    decimals: 6,
    solanaMint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
  },
  BTC: {
    symbol: "BTC",
    name: "Bitcoin",
    chain: "bitcoin",
    coingeckoId: "bitcoin",
    decimals: 8,
    solanaMint: null,
  },
  ETH: {
    symbol: "ETH",
    name: "Ether",
    chain: "ethereum",
    coingeckoId: "ethereum",
    decimals: 18,
    solanaMint: null,
  },
  SOL: {
    symbol: "SOL",
    name: "Solana",
    chain: "solana",
    coingeckoId: "solana",
    decimals: 9,
    solanaMint: "So11111111111111111111111111111111111111112",
  },
  KDA: {
    symbol: "KDA",
    name: "Kadena",
    chain: "kadena",
    coingeckoId: "kadena",
    decimals: 12,
    solanaMint: null,
  },
  // POL é a moeda nativa da Polygon — a antiga MATIC migrou para
  // POL em set/2024. O id atual no CoinGecko é
  // "polygon-ecosystem-token" (o antigo "matic-network" parou de
  // refletir o POL negociado). Aceita "MATIC" como apelido de
  // entrada (alias abaixo), mas o símbolo oficial é POL.
  POL: {
    symbol: "POL",
    name: "Polygon (ex-MATIC)",
    chain: "polygon",
    coingeckoId: "polygon-ecosystem-token",
    decimals: 18,
    solanaMint: null,
  },
};

// Apelidos aceitos na entrada: MATIC -> POL (nome antigo, ainda
// muito usado pelo público brasileiro).
const SYMBOL_ALIASES = { MATIC: "POL" };
function normalizeSymbol(symbol) {
  const s = String(symbol || "").toUpperCase();
  return SYMBOL_ALIASES[s] || s;
}

function tokenList() {
  return Object.values(TOKENS).map((t) => ({
    symbol: t.symbol,
    name: t.name,
    chain: t.chain,
    decimals: t.decimals,
    status: "quote_available",
  }));
}

// Fallback de preços spot USD na Coinbase (sem chave), para quando
// o CoinGecko devolve 429. Retorna só os símbolos que responderam;
// nunca inventa preço que não veio da fonte.
async function getCoinbasePrices() {
  const entries = await Promise.all(
    COINBASE_SYMBOLS.map(async (symbol) => {
      try {
        const res = await fetch(
          `${COINBASE_API_URL}/prices/${symbol}-USD/spot`,
          { signal: AbortSignal.timeout(8000) }
        );
        if (!res.ok) return null;
        const body = await res.json();
        const amount = Number(body?.data?.amount);
        return Number.isFinite(amount) && amount > 0 ? [symbol, amount] : null;
      } catch {
        return null;
      }
    })
  );
  const prices = {};
  for (const e of entries) if (e) prices[e[0]] = e[1];
  return prices;
}

// Preços USD ao vivo via CoinGecko (sem chave), com fallback Coinbase
// e cache. Retorna { prices, source, fetchedAt, cached, stale?, missing? }.
// `prices` pode vir parcial (ex.: sem KDA quando só o fallback
// respondeu) — o chamador confere o símbolo que precisa e, se faltar,
// cai para o agregador ou erro honesto. Só lança se nada respondeu
// e não há cache nenhum.
async function getPrices() {
  const now = Date.now();
  if (priceCache.data) {
    const age = now - priceCache.at;
    const partial = (priceCache.data.missing || []).length > 0;
    // Completo vale por 5 min; parcial só por 1 min (para o KDA
    // voltar assim que o CoinGecko aceitar de novo).
    if (age < PRICE_CACHE_TTL_MS && (!partial || age < COINGECKO_BACKOFF_MS)) {
      return { ...priceCache.data, cached: true };
    }
  }
  const inBackoff =
    lastCoinGeckoFailureAt > 0 &&
    now - lastCoinGeckoFailureAt < COINGECKO_BACKOFF_MS;
  if (!inBackoff) {
    const ids = Object.values(TOKENS)
      .map((t) => t.coingeckoId)
      .join(",");
    const url = `${COINGECKO_API_URL}/simple/price?ids=${encodeURIComponent(
      ids
    )}&vs_currencies=usd`;
    try {
      const res = await fetch(url, {
        headers: COINGECKO_API_KEY
          ? { "x-cg-demo-api-key": COINGECKO_API_KEY }
          : undefined,
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        throw new Error(`CoinGecko retornou HTTP ${res.status}`);
      }
      const body = await res.json();
      const prices = {};
      for (const t of Object.values(TOKENS)) {
        const p = body[t.coingeckoId];
        if (!p || typeof p.usd !== "number") {
          throw new Error(`CoinGecko não retornou preço para ${t.symbol}`);
        }
        prices[t.symbol] = p.usd;
      }
      const data = {
        prices,
        source: "CoinGecko",
        fetchedAt: new Date().toISOString(),
      };
      priceCache = { at: now, data };
      lastCoinGeckoFailureAt = 0;
      lastCoinGeckoError = null;
      return { ...data, cached: false };
    } catch (e) {
      lastCoinGeckoFailureAt = Date.now();
      lastCoinGeckoError = e.message;
    }
  }
  // CoinGecko falhou (ou está em backoff): fallback Coinbase,
  // completando com o cache anterior o que o fallback não tem
  // (ex.: KDA). Marca stale quando usa qualquer coisa vencida.
  const fallback = await getCoinbasePrices();
  const stale = priceCache.data;
  const prices = { ...(stale ? stale.prices : {}), ...fallback };
  const missing = Object.keys(TOKENS).filter((s) => !(s in prices));
  if (Object.keys(prices).length === 0) {
    throw new Error(lastCoinGeckoError || "CoinGecko indisponível");
  }
  const data = {
    prices,
    source:
      Object.keys(fallback).length > 0
        ? "Coinbase (fallback; CoinGecko indisponível)"
        : stale.source,
    fetchedAt: new Date().toISOString(),
    missing,
    priceError: lastCoinGeckoError,
  };
  if (stale || missing.length > 0) data.stale = true;
  // Cacheia o parcial por pouco tempo: o suficiente para não
  // martelar as fontes a cada requisição, sem travar preço velho.
  priceCache = { at: Date.now(), data };
  return { ...data, cached: false };
}

// Cotação real do Jupiter (Solana, sem chave) para pares
// SOL <-> USDC/USDT na Solana. Retorna valores em unidades da moeda.
async function getJupiterQuote(from, to, amount) {
  const fromToken = TOKENS[from];
  const toToken = TOKENS[to];
  const inAmount = oneinch.toBaseUnits(amount, fromToken.decimals);
  if (inAmount === "0") throw new Error("Valor inválido para cotação Jupiter");
  const url =
    `${JUPITER_API_URL}/quote?inputMint=${fromToken.solanaMint}` +
    `&outputMint=${toToken.solanaMint}&amount=${inAmount}&slippageBps=50`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) {
    throw new Error(`Jupiter retornou HTTP ${res.status}`);
  }
  const body = await res.json();
  const outAmount = Number(body.outAmount) / 10 ** toToken.decimals;
  if (!Number.isFinite(outAmount) || outAmount <= 0) {
    throw new Error("Jupiter retornou cotação inválida");
  }
  return {
    estimatedOutput: outAmount,
    priceImpactPct: body.priceImpactPct ?? null,
    routePlan: (body.routePlan || []).map((r) => ({
      label: r.swapInfo?.label || null,
      percent: r.percent,
    })),
    slippageBps: 50,
  };
}

// Classifica a rota de um par. "quote_only" = dá para cotar de
// verdade, mas a execução ainda exige carteira + agregador.
// "bridge_required" = exige bridge/DEX de outra rede; cotação por
// preço USD é só uma estimativa, não uma rota executável.
function classifyRoute(from, to) {
  const f = TOKENS[from];
  const t = TOKENS[to];
  if (from === to) return null;
  if (from === "SOL" || to === "SOL") {
    if ((from === "SOL" && (to === "USDC" || to === "USDT")) ||
        (to === "SOL" && (from === "USDC" || from === "USDT"))) {
      return {
        type: "solana_dex",
        network: "solana",
        execution: "quote_only",
        aggregator: "Jupiter",
        status: "quote_available",
        note:
          "Cotação real do Jupiter na Solana (USDC/USDT na Solana). " +
          "A execução exige assinatura na carteira do usuário — ainda não habilitada.",
      };
    }
    return {
      type: "bridge_required",
      network: "solana <-> ethereum",
      execution: "not_available",
      aggregator: null,
      status: "bridge_required",
      note:
        "SOL para moedas de outra rede exige bridge cross-chain. " +
        "Cotação abaixo é só uma estimativa por preço em USD.",
    };
  }
  if (from === "BTC" || to === "BTC") {
    return {
      type: "bridge_required",
      network: "bitcoin <-> ethereum",
      execution: "not_available",
      aggregator: null,
      status: "bridge_required",
      note:
        "BTC é nativo da rede Bitcoin, não é token ERC-20. Trocar BTC " +
        "exige BTC embrulhado (WBTC) ou bridge (ex. THORChain). " +
        "Cotação abaixo é só uma estimativa por preço em USD.",
    };
  }
  if (from === "KDA" || to === "KDA") {
    return {
      type: "bridge_required",
      network: "kadena",
      execution: "not_available",
      aggregator: null,
      status: "bridge_required",
      note:
        "KDA é nativo da Kadena e não tem DEX nas redes EVM/Solana. " +
        "Trocar KDA exige DEX da Kadena (ex. eckoDEX) ou bridge. " +
        "Cotação abaixo é só uma estimativa por preço em USD.",
    };
  }
  if (from === "POL" || to === "POL") {
    const other = from === "POL" ? to : from;
    if (other === "USDC" || other === "USDT") {
      return {
        type: "dex_aggregator_polygon",
        network: "polygon",
        execution: "quote_only",
        aggregator: oneinch.isConfigured()
          ? "1inch"
          : "1inch (chave de API pendente — ver .env.example)",
        status: "quote_available",
        note:
          "Cotação real na Polygon (chain 137) via 1inch para POL/USDC/USDT na Polygon. " +
          "A execução exige assinatura na carteira do usuário — ainda não habilitada.",
      };
    }
    return {
      type: "bridge_required",
      network: "polygon <-> ethereum",
      execution: "not_available",
      aggregator: null,
      status: "bridge_required",
      note:
        "POL é nativo da Polygon; trocar POL por ETH (Ethereum) ou por " +
        "moedas de outra rede exige bridge cross-chain. " +
        "Cotação abaixo é só uma estimativa por preço em USD.",
    };
  }
  // ETH / USDC / USDT entre si: mesma rede, Ethereum.
  // Agregador EVM escolhido pelo dono (2026-12-06): 1inch.
  return {
    type: "dex_aggregator",
    network: "ethereum",
    execution: "quote_only",
    aggregator: oneinch.isConfigured()
      ? "1inch"
      : "1inch (chave de API pendente — ver .env.example)",
    status: "quote_available",
    note:
      "Cotação por preços reais (CoinGecko); com ONEINCH_API_KEY " +
      "configurada, a cotação vem da Swap API v6 da 1inch. A execução " +
      "via agregador DEX exige chave de API e assinatura na carteira — ainda não habilitada.",
  };
}

async function getQuote(from, to, amount) {
  from = normalizeSymbol(from);
  to = normalizeSymbol(to);
  if (!TOKENS[from] || !TOKENS[to]) {
    const err = new Error(
      "Moeda inválida. Suportadas: USDC, USDT, BTC, ETH, SOL, KDA, POL (MATIC)."
    );
    err.status = 400;
    throw err;
  }
  if (from === to) {
    const err = new Error("As moedas de origem e destino são iguais.");
    err.status = 400;
    throw err;
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    const err = new Error("Informe um valor maior que zero.");
    err.status = 400;
    throw err;
  }
  const route = classifyRoute(from, to);
  // Preços podem falhar (ex.: 429 do CoinGecko no plano gratuito).
  // Nesse caso, pares com agregador próprio (1inch/Jupiter) ainda
  // conseguem cotar sem os preços em USD; pares que dependem só da
  // estimativa por preço continuam falhando de forma honesta.
  let prices = null;
  let pricesError = null;
  try {
    prices = await getPrices();
    // Preço parcial (fallback) pode não ter o par pedido (ex.: KDA
    // sem CoinGecko). Nesse caso trata como indisponível: agregador
    // próprio ainda cota; senão, erro honesto — nunca número inventado.
    if (!prices.prices || prices.prices[from] == null || prices.prices[to] == null) {
      pricesError = `Preço em USD indisponível para ${from}/${to} no momento`;
      prices = null;
    }
  } catch (e) {
    pricesError = e.message;
  }
  if (!prices) {
    if (route.type.startsWith("dex_aggregator") && oneinch.isConfigured()) {
      try {
        const decimals = {};
        for (const t of Object.values(TOKENS)) decimals[t.symbol] = t.decimals;
        const inch = await oneinch.getQuote(
          from, to, amount, decimals,
          route.type === "dex_aggregator_polygon" ? 137 : 1
        );
        return {
          from,
          to,
          amount,
          rate: inch.estimatedOutput / amount,
          estimatedOutput: inch.estimatedOutput,
          outputUsd: null,
          fromPriceUsd: null,
          toPriceUsd: null,
          source: "1inch",
          fetchedAt: new Date().toISOString(),
          cached: false,
          pricesUnavailable: pricesError,
          route,
          oneinch: {
            configured: true,
            dstAmount: inch.dstAmount,
            protocols: inch.protocols,
          },
        };
      } catch (e) {
        const err = new Error(
          `Preços indisponíveis (${pricesError}) e a 1inch falhou (${e.message}). Tente novamente em instantes.`
        );
        err.status = e.status || 502;
        throw err;
      }
    }
    if (route.type === "solana_dex") {
      try {
        const jup = await getJupiterQuote(from, to, amount);
        return {
          from,
          to,
          amount,
          rate: jup.estimatedOutput / amount,
          estimatedOutput: jup.estimatedOutput,
          outputUsd: null,
          fromPriceUsd: null,
          toPriceUsd: null,
          source: "Jupiter",
          fetchedAt: new Date().toISOString(),
          cached: false,
          pricesUnavailable: pricesError,
          route,
          jupiter: {
            priceImpactPct: jup.priceImpactPct,
            routePlan: jup.routePlan,
            slippageBps: jup.slippageBps,
          },
        };
      } catch (e) {
        const err = new Error(
          `Preços indisponíveis (${pricesError}) e o Jupiter falhou (${e.message}). Tente novamente em instantes.`
        );
        err.status = 502;
        throw err;
      }
    }
    const err = new Error(
      `Não foi possível buscar os preços ao vivo: ${pricesError}`
    );
    err.status = 502;
    throw err;
  }
  const fromUsd = prices.prices[from];
  const toUsd = prices.prices[to];
  const priceRate = fromUsd / toUsd;
  const estimatedByPrice = amount * priceRate;

  let quote = {
    from,
    to,
    amount,
    rate: priceRate,
    estimatedOutput: estimatedByPrice,
    outputUsd: amount * fromUsd,
    fromPriceUsd: fromUsd,
    toPriceUsd: toUsd,
    source: prices.source || "CoinGecko",
    fetchedAt: prices.fetchedAt,
    cached: prices.cached,
    stale: prices.stale || false,
    route,
  };

  // Pares Solana: cotação real do Jupiter tem precedência sobre a
  // estimativa por preço. Se o Jupiter falhar, volta a estimativa
  // e registra a falha — nunca inventa número.
  if (route.type === "solana_dex") {
    try {
      const jup = await getJupiterQuote(from, to, amount);
      quote = {
        ...quote,
        estimatedOutput: jup.estimatedOutput,
        rate: jup.estimatedOutput / amount,
        outputUsd: jup.estimatedOutput * toUsd,
        source: "Jupiter",
        jupiter: {
          priceImpactPct: jup.priceImpactPct,
          routePlan: jup.routePlan,
          slippageBps: jup.slippageBps,
        },
      };
    } catch (e) {
      quote.jupiterError = e.message;
    }
  }

  // Pares EVM (ETH/USDC/USDT na Ethereum): com ONEINCH_API_KEY
  // configurada, a cotação da 1inch tem precedência sobre a
  // estimativa por preço. Sem chave, registra o motivo e mantém a
  // estimativa CoinGecko. Se a 1inch falhar, registra o erro e
  // mantém a estimativa — a cotação nunca quebra por causa disso.
  if (route.type.startsWith("dex_aggregator")) {
    quote.oneinch = { configured: oneinch.isConfigured() };
    if (oneinch.isConfigured()) {
      try {
        const decimals = {};
        for (const t of Object.values(TOKENS)) decimals[t.symbol] = t.decimals;
        const inch = await oneinch.getQuote(
          from, to, amount, decimals,
          route.type === "dex_aggregator_polygon" ? 137 : 1
        );
        quote = {
          ...quote,
          estimatedOutput: inch.estimatedOutput,
          rate: inch.estimatedOutput / amount,
          outputUsd: inch.estimatedOutput * toUsd,
          source: "1inch",
          oneinch: {
            configured: true,
            dstAmount: inch.dstAmount,
            protocols: inch.protocols,
          },
        };
      } catch (e) {
        quote.oneinchError = e.message;
      }
    } else {
      quote.oneinchError = "ONEINCH_API_KEY não configurada";
    }
  }
  return quote;
}

module.exports = { TOKENS, tokenList, getPrices, classifyRoute, getQuote, normalizeSymbol };
