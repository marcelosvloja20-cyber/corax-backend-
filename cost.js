// CORΛX — Custo total na tela (anti-spread), 2027-01-02.
// Diferencial 2 da fila de M.: mostrar o custo INTEIRO antes de
// qualquer execução — cotação, custo implícito (spread/impacto da
// rota), taxa CORΛX e rede — com fonte e horário. Quem vive de
// spread escondido não publica essa tela; a CORΛX publica porque
// não guarda saldo nem vende a moeda.
//
// Regras de honestidade (não negociáveis):
// - Nenhum número inventado. Sem preço de referência, o custo
//   implícito vem null e a tela diz "indisponível".
// - Taxa CORΛX: política do dono 2026-12-11 (0,05% lançamento,
//   depois 0,25%), charged=false enquanto execução = 501.
// - Taxa de rede (gas) só entra quando a fonte a informar
//   (1inch/Jupiter na execução). Na cotação atual ela é null —
//   a tela mostra "rede: calculada na assinatura", nunca chuta.
// - Comparativo com nacionais: só taxa publicada, datada e com
//   fonte (DIFERENCIAL-MERCADO-2027-01-01.md). É referência de
//   custo sobre o mesmo valor, não promessa de preço.

const { feeBreakdown } = require("./fees");

// Referências publicadas (conferidas 2026-12-22/26, ver
// DIFERENCIAL-MERCADO-2027-01-01.md). Atualizar ou tirar do ar
// se a fonte mudar — publicidade comparativa só com número datado.
const REFERENCIAS = [
  {
    nome: "Compra rápida (referência nacional)",
    percent: 2.0,
    nota: "Ex.: compra rápida 2% vs 0,70% no livro (Mercado Bitcoin, tabela lida em dez/2026).",
  },
  {
    nome: "Livro de ofertas (referência nacional)",
    percent: 0.7,
    nota: "Taxa taker inicial publicada (Mercado Bitcoin, dez/2026); exige cadastro e saldo na casa.",
  },
];

// quote: objeto de getQuote() em swap.js
// { from,to,amount,estimatedOutput,fromPriceUsd,toPriceUsd,source,fetchedAt,... }
// opts: { networkFeeUsd } — só quando a fonte informar de verdade.
function totalCost(quote, opts = {}) {
  if (!quote || !(quote.amount > 0) || !(quote.estimatedOutput > 0)) {
    return null;
  }
  const { from, to, amount, estimatedOutput } = quote;

  // Saída "justa" pelo preço de referência (CoinGecko): quanto
  // sairia sem spread/impacto nenhum.
  const temReferencia =
    Number.isFinite(quote.fromPriceUsd) && quote.fromPriceUsd > 0 &&
    Number.isFinite(quote.toPriceUsd) && quote.toPriceUsd > 0;
  const referenciaSaida = temReferencia
    ? (amount * quote.fromPriceUsd) / quote.toPriceUsd
    : null;

  // Custo implícito da rota = referência − saída cotada.
  // Pode vir levemente negativo (rota melhor que a referência);
  // mostra como veio, sem maquiar.
  const implicito = referenciaSaida == null
    ? null
    : {
        amount: referenciaSaida - estimatedOutput,
        percent: ((referenciaSaida - estimatedOutput) / referenciaSaida) * 100,
        currency: to,
        note: "Diferença entre o preço de referência e a saída cotada (spread + impacto da rota).",
      };

  const taxa = feeBreakdown(estimatedOutput, { currency: to, charged: false });

  const rede = Number.isFinite(opts.networkFeeUsd)
    ? { usd: opts.networkFeeUsd, note: "Taxa de rede informada pela fonte." }
    : { usd: null, note: "Taxa de rede calculada na assinatura — ainda não incluída." };

  // Total conhecido hoje: implícito + taxa CORΛX (rede fora, declarado).
  const totalConhecidoPercent = implicito == null
    ? null
    : implicito.percent + taxa.percent;

  const valorUsd = temReferencia ? amount * quote.fromPriceUsd : null;
  const comparativo = valorUsd == null
    ? []
    : REFERENCIAS.map((r) => ({
        ...r,
        custoUsd: (valorUsd * r.percent) / 100,
        fonteData: "dez/2026",
      }));

  return {
    from, to, amount,
    voceRecebe: estimatedOutput,
    recebeLiquidoAposTaxaCorax: taxa.netOutput,
    referencia: referenciaSaida == null ? null : {
      saidaJusta: referenciaSaida,
      fromPriceUsd: quote.fromPriceUsd,
      toPriceUsd: quote.toPriceUsd,
      fonte: "CoinGecko",
    },
    custoImplicito: implicito,
    taxaCorax: taxa,
    taxaRede: rede,
    totalConhecidoPercent,
    comparativo,
    fonteCotacao: quote.source || null,
    fetchedAt: quote.fetchedAt || null,
    execucao: "em_breve",
    aviso:
      "Cotação real, execução em breve — nenhum valor é movimentado. " +
      "Taxa CORΛX ainda não cobrada.",
  };
}

module.exports = { totalCost, REFERENCIAS };
