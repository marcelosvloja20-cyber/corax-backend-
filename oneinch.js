// CORΛX — cliente da 1inch Swap API v6 (agregador EVM escolhido).
//
// Decisão do dono (2026-12-06): agregador EVM é a 1inch (plano dev
// gratuito, melhor preço no varejo via Pathfinder; 0x só ganharia em
// trades acima de US$ 10 mil via RFQ e não tem plano gratuito).
//
// Escopo desta sessão: SÓ cotação e preparação de transação.
// Nenhuma execução aqui: o servidor nunca envia transação nem
// guarda chave privada. A execução real exige assinatura na
// carteira do usuário (Web3Connect) — ver POST /swap/execute (501).
//
// Segurança da chave:
// - A chave é lida SOMENTE de ONEINCH_API_KEY (ambiente/Render).
// - Nunca inventar valor, nunca commitar, nunca expor no frontend.
// - Sem chave, o cliente responde "não configurada" e o swap cai
//   de volta para a cotação CoinGecko — sem quebrar nada.
//
// Docs: https://portal.1inch.dev (criar app, plano Dev gratuito)
// API: GET https://api.1inch.dev/swap/v6.0/{chainId}/quote
//      GET https://api.1inch.dev/swap/v6.0/{chainId}/swap
// Auth: Authorization: Bearer <ONEINCH_API_KEY>

const ONEINCH_API_URL =
  process.env.ONEINCH_API_URL || "https://api.1inch.dev/swap/v6.0";
const CHAIN_ID = 1; // Ethereum mainnet (padrão)

// Endereços por rede. A moeda nativa usa o endereço reservado
// 0xEeee... (padrão da 1inch para a moeda nativa da rede).
// 137 = Polygon: POL nativo (ex-MATIC), USDC nativo da Polygon
// (0x3c49... é o USDC emitido pela Circle na Polygon, diferente
// do USDC.e bridged) e USDT na Polygon.
const TOKEN_ADDRESSES = {
  ETH: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
  USDC: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  USDT: "0xdAC17F958D2ee523a2206206994597C13D831EC7",
};
const CHAIN_TOKEN_ADDRESSES = {
  1: TOKEN_ADDRESSES,
  137: {
    POL: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
    USDC: "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359",
    USDT: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F",
  },
};

// Converte um valor em unidades da moeda para unidades-base
// (ex.: 1000 POL com 18 decimais -> "1000000000000000000000").
// Feito com matemática de string (BigInt): String(Math.round(
// amount * 10**decimals)) quebra para valores grandes, porque o
// JS formata >= 1e21 em notação científica ("1e+21") e a 1inch
// rejeita com 400 "amount should be positive integer string".
// Ex.: 1000 POL caía nesse erro; a cotação sobrevivia só pelo
// fallback de preço. Arredonda para baixo nas casas além do
// suportado (trunca, nunca arredonda para cima).
function toBaseUnits(amount, decimals) {
  const [intPart, fracPart = ""] = String(amount).split(".");
  const frac = (fracPart + "0".repeat(decimals)).slice(0, decimals);
  const digits = (intPart.replace(/^0+(?=\d)/, "") + frac).replace(/^0+(?=\d)/, "");
  return BigInt(digits === "" ? "0" : digits).toString();
}

function isConfigured() {
  return Boolean(process.env.ONEINCH_API_KEY);
}

function apiKey() {
  return process.env.ONEINCH_API_KEY || "";
}

async function oneInchFetch(path, chainId = CHAIN_ID) {
  const res = await fetch(`${ONEINCH_API_URL}/${chainId}${path}`, {
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(10000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = body.description || body.message || `HTTP ${res.status}`;
    const err = new Error(`1inch retornou ${res.status}: ${detail}`);
    err.status = res.status;
    if (res.status === 401) {
      err.message =
        "Chave ONEINCH_API_KEY inválida ou sem acesso à Swap API — verifique a chave no portal.1inch.dev";
    }
    if (res.status === 429) {
      err.message =
        "Limite de chamadas da 1inch atingido (plano Dev) — tente novamente em instantes";
    }
    throw err;
  }
  return body;
}

// Cotação real da 1inch para pares EVM (ETH/USDC/USDT).
// amount: valor em unidades da moeda (ex. 0.1 ETH).
// Retorna { estimatedOutput, dstAmount, protocols, ... } em unidades.
async function getQuote(from, to, amount, decimals, chainId = CHAIN_ID) {
  if (!isConfigured()) {
    const err = new Error("ONEINCH_API_KEY não configurada");
    err.status = 503;
    err.code = "ONEINCH_NOT_CONFIGURED";
    throw err;
  }
  const addresses = CHAIN_TOKEN_ADDRESSES[chainId] || {};
  const src = addresses[from];
  const dst = addresses[to];
  if (!src || !dst) {
    const err = new Error(
      `1inch: par ${from}->${to} não suportado na rede ${chainId} (cadeia ${chainId}: ${Object.keys(addresses).join(", ")})`
    );
    err.status = 400;
    throw err;
  }
  const srcAmount = toBaseUnits(amount, decimals[from]);
  const body = await oneInchFetch(
    `/quote?src=${src}&dst=${dst}&amount=${srcAmount}`,
    chainId
  );
  const dstAmount = Number(body.dstAmount) / 10 ** decimals[to];
  if (!Number.isFinite(dstAmount) || dstAmount <= 0) {
    throw new Error("1inch retornou cotação inválida");
  }
  return {
    estimatedOutput: dstAmount,
    dstAmount: body.dstAmount,
    protocols: body.protocols || null,
  };
}

// Prepara a transação de swap (calldata) para o usuário assinar
// na carteira. NÃO envia nada à rede: devolve só o objeto `tx`
// (to/data/value) para o Web3Connect assinar. Sem endereço de
// origem, não dá para montar a transação — erro claro.
// Uso futuro, quando a execução via carteira estiver ligada.
async function buildSwapTx(from, to, amount, decimals, fromAddress, slippage = 1, chainId = CHAIN_ID) {
  if (!isConfigured()) {
    const err = new Error("ONEINCH_API_KEY não configurada");
    err.status = 503;
    err.code = "ONEINCH_NOT_CONFIGURED";
    throw err;
  }
  if (!fromAddress || !/^0x[0-9a-fA-F]{40}$/.test(fromAddress)) {
    const err = new Error(
      "Endereço da carteira do usuário é obrigatório para montar o swap (a assinatura é dele, nunca do servidor)"
    );
    err.status = 400;
    throw err;
  }
  const addresses = CHAIN_TOKEN_ADDRESSES[chainId] || {};
  const src = addresses[from];
  const dst = addresses[to];
  if (!src || !dst) {
    const err = new Error(
      `1inch: par ${from}->${to} não suportado na rede ${chainId} (cadeia ${chainId}: ${Object.keys(addresses).join(", ")})`
    );
    err.status = 400;
    throw err;
  }
  const srcAmount = toBaseUnits(amount, decimals[from]);
  const body = await oneInchFetch(
    `/swap?src=${src}&dst=${dst}&amount=${srcAmount}` +
      `&from=${fromAddress}&slippage=${slippage}&disableEstimate=true`,
    chainId
  );
  return {
    tx: body.tx, // { to, data, value } — para assinar na carteira
    dstAmount: body.dstAmount,
    toToken: body.toToken,
    fromToken: body.fromToken,
  };
}

module.exports = {
  CHAIN_ID,
  TOKEN_ADDRESSES,
  CHAIN_TOKEN_ADDRESSES,
  isConfigured,
  toBaseUnits,
  getQuote,
  buildSwapTx,
};
