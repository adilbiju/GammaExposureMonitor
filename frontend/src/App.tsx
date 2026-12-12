import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, Link2, LoaderCircle, RefreshCw, Search, Unplug } from "lucide-react";
import type { Layout } from "plotly.js";
import Plot from "react-plotly.js";
import { connectMcp, disconnectMcp, getGex, getStatus } from "./api";
import type { ConnectionStatus, ContractExposure, GexResponse } from "./types";

const CALL_COLOR = "#61a9e5";
const PUT_COLOR = "#e77f78";
const SPOT_COLOR = "#a5e5c9";
const GRID_COLOR = "#272e36";
const CHART_MONO = "DM Mono, monospace";
const DISPLAY_MONEYNESS_RANGE = 0.10;

const plotConfig = {
  responsive: true,
  displaylogo: false,
  modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d"] as never,
};

const chartLayout: Partial<Layout> = {
  autosize: true,
  paper_bgcolor: "transparent",
  plot_bgcolor: "transparent",
  margin: { l: 64, r: 20, t: 16, b: 48 },
  font: { color: "#a8b4c1", family: CHART_MONO, size: 11 },
  hoverlabel: { bgcolor: "#202932", bordercolor: "#3b4855", font: { color: "#eff2f5", family: CHART_MONO } },
  modebar: { bgcolor: "transparent", color: "#a8b4c1", activecolor: SPOT_COLOR },
  showlegend: false,
};

const strikeAxis = { gridcolor: GRID_COLOR, zeroline: false, tickprefix: "$", nticks: 8, automargin: true };
const exposureAxis = { gridcolor: GRID_COLOR, zerolinecolor: "#68747f", tickformat: "$.2s", nticks: 7, automargin: true };

function chartMarker(value: number, color: string, dash: "dot" | "dash") {
  return { type: "line" as const, x0: value, x1: value, y0: 0, y1: 1, yref: "paper" as const, line: { color, width: 1.5, dash } };
}

function compactMoney(value: number): string {
  const absolute = Math.abs(value);
  const sign = value < 0 ? "−" : value > 0 ? "+" : "";
  if (absolute >= 1e9) return `${sign}$${(absolute / 1e9).toFixed(2)}B`;
  if (absolute >= 1e6) return `${sign}$${(absolute / 1e6).toFixed(1)}M`;
  if (absolute >= 1e3) return `${sign}$${(absolute / 1e3).toFixed(1)}K`;
  return `${sign}$${absolute.toFixed(0)}`;
}

function price(value: number | null): string {
  return value == null ? "—" : `$${value.toFixed(2)}`;
}

function shortExpiry(value: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(
    new Date(`${value}T12:00:00`),
  );
}

function heatColor(value: number, maximum: number): string {
  if (!value || !maximum) return "rgba(255, 255, 255, 0.025)";
  const intensity = Math.min(1, Math.abs(value) / maximum);
  const alpha = 0.10 + intensity * 0.52;
  return value > 0 ? `rgba(53, 132, 203, ${alpha})` : `rgba(189, 67, 64, ${alpha})`;
}

function Stat({ label, value, subtext, tone }: { label: string; value: string; subtext?: string; tone?: "positive" | "negative" }) {
  return (
    <div className="stat-cell">
      <span className="label">{label}</span>
      <span className={`stat-value ${tone ?? ""}`}>{value}</span>
      {subtext && <span className="stat-subtext">{subtext}</span>}
    </div>
  );
}

export default function App() {
  const [symbolInput, setSymbolInput] = useState("SPY");
  const [symbol, setSymbol] = useState("SPY");
  const [data, setData] = useState<GexResponse | null>(null);
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [selectedExpirations, setSelectedExpirations] = useState<string[]>([]);
  const [chartMode, setChartMode] = useState<"strikes" | "profile" | "heatmap">("strikes");
  const [visibleSeries, setVisibleSeries] = useState({ call: true, put: true });
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tableQuery, setTableQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<"call" | "put">("call");
  const [chainExpiration, setChainExpiration] = useState("");
  const loadRequestId = useRef(0);

  const refreshStatus = useCallback(async () => {
    try {
      const next = await getStatus();
      setStatus(next);
      return next;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reach the backend.");
      return null;
    }
  }, []);

  const loadData = useCallback(async (ticker = symbol, expirations = selectedExpirations, silent = false) => {
    const requestId = ++loadRequestId.current;
    if (!silent) setLoading(true);
    setError(null);
    try {
      const result = await getGex(ticker, expirations.length ? expirations : undefined);
      if (requestId !== loadRequestId.current) return;
      setData(result);
      if (!expirations.length) setSelectedExpirations(result.selected_expirations);
    } catch (cause) {
      if (requestId !== loadRequestId.current) return;
      setError(cause instanceof Error ? cause.message : "Unable to load GEX data.");
    } finally {
      if (requestId === loadRequestId.current) setLoading(false);
    }
  }, [selectedExpirations, symbol]);

  useEffect(() => {
    void refreshStatus().then((next) => {
      if (next?.connected) void loadData("SPY", [], false);
      else setLoading(false);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!autoRefresh || !status?.connected) return;
    const timer = window.setInterval(() => void loadData(symbol, selectedExpirations, true), 60_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, loadData, selectedExpirations, status?.connected, symbol]);

  useEffect(() => {
    if (!status?.connecting) return;
    const timer = window.setInterval(async () => {
      const next = await refreshStatus();
      if (next?.connected) {
        window.clearInterval(timer);
        setConnecting(false);
        void loadData(symbol, [], false);
      } else if (next && !next.connecting) {
        window.clearInterval(timer);
        setConnecting(false);
        setError(next.detail || "Robinhood connection failed.");
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [loadData, refreshStatus, status?.connecting, symbol]);

  useEffect(() => {
    if (data?.selected_expirations.length && !data.selected_expirations.includes(chainExpiration)) {
      setChainExpiration(data.selected_expirations[0]);
    }
  }, [chainExpiration, data]);

  const submitSymbol = (event: FormEvent) => {
    event.preventDefault();
    const next = symbolInput.trim().toUpperCase();
    if (!next) return;
    setSymbol(next);
    setSelectedExpirations([]);
    setTableQuery("");
    setChainExpiration("");
    void loadData(next, [], false);
  };

  const chooseSymbol = (next: string) => {
    setSymbolInput(next);
    setSymbol(next);
    setSelectedExpirations([]);
    setTableQuery("");
    setChainExpiration("");
    void loadData(next, [], false);
  };

  const toggleExpiration = (expiration: string) => {
    const exists = selectedExpirations.includes(expiration);
    if (exists && selectedExpirations.length === 1) return;
    const next = exists ? selectedExpirations.filter((item) => item !== expiration) : [...selectedExpirations, expiration].sort();
    setSelectedExpirations(next);
    void loadData(symbol, next, false);
  };

  const handleConnect = async () => {
    setConnecting(true);
    setError(null);
    const popup = window.open("about:blank", "robinhood-oauth", "width=560,height=760");
    try {
      const next = await connectMcp();
      setStatus(next);
      if (next.authorization_url && popup) popup.location.href = next.authorization_url;
      else popup?.close();
      if (next.connected) {
        setConnecting(false);
        void loadData(symbol, [], false);
      }
    } catch (cause) {
      popup?.close();
      setConnecting(false);
      setError(cause instanceof Error ? cause.message : "Robinhood connection failed.");
    }
  };

  const handleDisconnect = async () => {
    loadRequestId.current += 1;
    const next = await disconnectMcp();
    setStatus(next);
    setData(null);
    setLoading(false);
  };

  const activeChainExpiration = data?.selected_expirations.includes(chainExpiration)
    ? chainExpiration
    : data?.selected_expirations[0] ?? "";

  const displayedContracts = useMemo(() => {
    if (!data) return [];
    const minimumStrike = data.spot * (1 - DISPLAY_MONEYNESS_RANGE);
    const maximumStrike = data.spot * (1 + DISPLAY_MONEYNESS_RANGE);
    return data.contracts.filter(
      (contract) => contract.strike >= minimumStrike && contract.strike <= maximumStrike,
    );
  }, [data]);

  const displayedStrikeExposure = useMemo(() => {
    if (!data) return [];
    const minimumStrike = data.spot * (1 - DISPLAY_MONEYNESS_RANGE);
    const maximumStrike = data.spot * (1 + DISPLAY_MONEYNESS_RANGE);
    return data.strike_exposure.filter(
      (row) => row.strike >= minimumStrike && row.strike <= maximumStrike,
    );
  }, [data]);

  const visibleContracts = useMemo(() => {
    if (!data) return [];
    const query = tableQuery.trim().toLowerCase();
    return displayedContracts
      .filter((contract) => contract.option_type === typeFilter)
      .filter((contract) => contract.expiration === activeChainExpiration)
      .filter((contract) => !query || contract.expiration.includes(query) || contract.strike.toString().includes(query) || contract.option_type.includes(query))
      .slice(0, 240);
  }, [activeChainExpiration, data, displayedContracts, tableQuery, typeFilter]);

  const typeContractCount = useMemo(
    () => displayedContracts.filter((contract) => contract.option_type === typeFilter && contract.expiration === activeChainExpiration).length,
    [activeChainExpiration, displayedContracts, typeFilter],
  );

  const heatmap = useMemo(() => {
    if (!data) return { expirations: [] as string[], rows: [] as { strike: number; values: number[]; net: number; isSpot: boolean; isMaximum: boolean }[], maximum: 0 };

    const expirations = data.selected_expirations;
    const buckets = new Map<number, Map<string, number>>();
    for (const contract of data.contracts) {
      const strikeBucket = buckets.get(contract.strike) ?? new Map<string, number>();
      strikeBucket.set(contract.expiration, (strikeBucket.get(contract.expiration) ?? 0) + contract.gex);
      buckets.set(contract.strike, strikeBucket);
    }

    const strikes = [...buckets.keys()].sort((left, right) => left - right);
    if (!strikes.length) return { expirations, rows: [], maximum: 0 };
    const nearestIndex = strikes.reduce(
      (best, strike, index) => Math.abs(strike - data.spot) < Math.abs(strikes[best] - data.spot) ? index : best,
      0,
    );
    const rowCount = 15;
    const start = Math.max(0, Math.min(nearestIndex - Math.floor(rowCount / 2), strikes.length - rowCount));
    const visibleStrikes = strikes.slice(start, start + rowCount).reverse();
    const nearestStrike = strikes[nearestIndex];
    const rows = visibleStrikes.map((strike) => {
      const values = expirations.map((expiration) => buckets.get(strike)?.get(expiration) ?? 0);
      return { strike, values, net: values.reduce((sum, value) => sum + value, 0), isSpot: strike === nearestStrike, isMaximum: false };
    });
    const maximumRowIndex = rows.reduce(
      (largest, row, index) => Math.abs(row.net) > Math.abs(rows[largest].net) ? index : largest,
      0,
    );
    const markedRows = rows.map((row, index) => ({ ...row, isMaximum: index === maximumRowIndex }));
    const maximum = Math.max(0, ...markedRows.flatMap((row) => [...row.values, row.net]).map(Math.abs));
    return { expirations, rows: markedRows, maximum };
  }, [data]);

  const connected = Boolean(status?.connected);
  const positiveRegime = (data?.net_gex ?? 0) >= 0;
  const heatmapColumns = ["104px", ...heatmap.expirations.map(() => "minmax(88px, 1fr)"), "112px"].join(" ");

  return (
    <div className="terminal-shell">
      <header className="app-header">
        <div className="wordmark">GEX Monitor</div>
        <div className="header-right">
          {status && (connected ? (
            <button className="text-action" onClick={handleDisconnect}><Unplug size={16} /> Disconnect</button>
          ) : (
            <button className="primary-action" onClick={handleConnect} disabled={connecting}>
              {connecting ? <LoaderCircle className="spin" size={16} /> : <Link2 size={16} />}{connecting ? "Connecting" : "Connect feed"}
            </button>
          ))}
        </div>
      </header>

      <main className="workspace" aria-label="Gamma exposure">
        {connected && (
          <section className="control-bar" aria-label="Market data controls">
            <form className="symbol-control" onSubmit={submitSymbol}>
              <label className="control-label" htmlFor="ticker-symbol">Symbol</label>
              <div className="symbol-field">
                <input id="ticker-symbol" value={symbolInput} onChange={(event) => setSymbolInput(event.target.value.toUpperCase())} maxLength={8} />
                <button type="submit">Go</button>
              </div>
            </form>

            <div className="quick-control">
              <span className="control-label">Quick symbols</span>
              <div className="button-group" role="group" aria-label="Quick symbols">
                {["SPY", "QQQ", "IWM"].map((ticker) => <button key={ticker} className={symbol === ticker ? "active" : ""} aria-pressed={symbol === ticker} onClick={() => chooseSymbol(ticker)}>{ticker}</button>)}
              </div>
            </div>

            <div className="expiry-control">
              <span id="expiry-label" className="control-label">Expirations</span>
              <div className="expiry-list" role="group" aria-labelledby="expiry-label">
                {data?.expirations.map((expiration) => (
                  <label key={expiration} className={selectedExpirations.includes(expiration) ? "selected" : ""}>
                    <input type="checkbox" checked={selectedExpirations.includes(expiration)} onChange={() => toggleExpiration(expiration)} />
                    {shortExpiry(expiration)}
                  </label>
                ))}
                {!data && <span className="placeholder">—</span>}
              </div>
            </div>

            <div className="refresh-control">
              <label className="auto-control"><input type="checkbox" checked={autoRefresh} onChange={(event) => setAutoRefresh(event.target.checked)} />Auto refresh <span>60 s</span></label>
              <button className="refresh-button" onClick={() => void loadData(symbol, selectedExpirations, false)} disabled={loading} title="Refresh data">
                <RefreshCw className={loading ? "spin" : ""} size={16} /> Refresh
              </button>
            </div>
          </section>
        )}

        {error && <div className="error-row" role="alert"><CircleAlert size={16} />{error}</div>}

        {data && data.data_quality.excluded_contract_count > 0 && (
          <section className="quality-alert" role="status" aria-label="Market data quality adjustment">
            <div className="quality-summary">
              <CircleAlert size={16} />
              <div>
                <strong>Feed gamma adjustment</strong>
                <span>
                  {data.data_quality.excluded_contract_count} {data.data_quality.excluded_contract_count === 1 ? "contract was" : "contracts were"} excluded from aggregates · reported impact {compactMoney(data.data_quality.excluded_gex)}
                </span>
              </div>
            </div>
            <div className="quality-impact-grid">
              <div><span>Net GEX</span><b><del>{compactMoney(data.data_quality.raw_net_gex)}</del><i>→</i>{compactMoney(data.net_gex)}</b></div>
              <div><span>Call GEX</span><b><del>{compactMoney(data.data_quality.raw_total_call_gex)}</del><i>→</i>{compactMoney(data.total_call_gex)}</b></div>
              <div><span>Put GEX</span><b><del>{compactMoney(data.data_quality.raw_total_put_gex)}</del><i>→</i>{compactMoney(data.total_put_gex)}</b></div>
              <div><span>Call wall</span><b><del>{price(data.data_quality.raw_call_wall)}</del><i>→</i>{price(data.call_wall)}</b></div>
              <div><span>Put wall</span><b><del>{price(data.data_quality.raw_put_wall)}</del><i>→</i>{price(data.put_wall)}</b></div>
              <div><span>Largest |GEX|</span><b><del>{price(data.data_quality.raw_largest_gex_strike)}</del><i>→</i>{price(data.largest_gex_strike)}</b></div>
            </div>
          </section>
        )}

        {!connected && !loading ? (
          <section className="offline-panel">
            <Unplug aria-hidden="true" size={24} /><h2>No data feed connected</h2><p>Connect the Robinhood MCP to load equity quotes and options-chain data.</p>
            <button className="primary-action" onClick={handleConnect} disabled={connecting}>{connecting ? <LoaderCircle className="spin" size={16} /> : <Link2 size={16} />}{connecting ? "Waiting for authorization" : "Connect Robinhood"}</button>
          </section>
        ) : (
          <>
            <section className="market-strip" aria-label="Market snapshot">
              <div className="instrument-cell">
                <div className="instrument-name"><strong>{data?.symbol ?? symbol}</strong><span>Underlying</span></div>
                <div className="quote-line">
                  <div className="instrument-price">{data ? price(data.spot) : "—"}</div>
                  {data?.price_change_pct != null && <span title="Change from previous close" className={data.price_change_pct >= 0 ? "change-up" : "change-down"}>{data.price_change_pct >= 0 ? "+" : ""}{data.price_change_pct.toFixed(2)}%</span>}
                </div>
              </div>
              <Stat label="Net GEX" value={data ? compactMoney(data.net_gex) : "—"} tone={positiveRegime ? "positive" : "negative"} subtext="per 1% move" />
              <Stat label="Call GEX" value={data ? compactMoney(data.total_call_gex) : "—"} />
              <Stat label="Put GEX" value={data ? compactMoney(data.total_put_gex) : "—"} />
              <Stat label="Zero gamma" value={data ? price(data.zero_gamma) : "—"} subtext={data?.zero_gamma ? `${(((data.spot / data.zero_gamma) - 1) * 100).toFixed(2)}% spot vs. flip` : data ? "No crossing" : undefined} />
            </section>

            <section className="analysis-grid">
              <article className="data-panel chart-panel">
                <header className="panel-header">
                  <div><h2>{chartMode === "strikes" ? "Gamma exposure by strike" : chartMode === "profile" ? "Gamma exposure profile" : "Strike × expiry heatmap"}</h2></div>
                  <div className="view-tabs" role="group" aria-label="Chart view">
                    <button aria-pressed={chartMode === "strikes"} onClick={() => setChartMode("strikes")}>Strikes</button>
                    <button aria-pressed={chartMode === "profile"} onClick={() => setChartMode("profile")}>Spot profile</button>
                    <button aria-pressed={chartMode === "heatmap"} onClick={() => setChartMode("heatmap")}>Heatmap</button>
                  </div>
                </header>
                {data && chartMode !== "heatmap" && (
                  <div className="chart-legend" aria-label="Chart legend">
                    {chartMode === "strikes" ? (
                      (["call", "put"] as const).map((series) => (
                        <button
                          key={series}
                          aria-pressed={visibleSeries[series]}
                          onClick={() => setVisibleSeries((current) => ({ ...current, [series]: !current[series] }))}
                        >
                          <i className={`${series}-key`} /> {series === "call" ? "Calls" : "Puts"}
                        </button>
                      ))
                    ) : (
                      <><span><i className="call-key" /> Net GEX</span>{data.zero_gamma != null && <span><i className="flip-key" /> Gamma flip</span>}</>
                    )}
                    <span className="spot-key"><i /> Spot <b>{price(data.spot)}</b></span>
                  </div>
                )}
                <div className={`chart-area ${chartMode === "heatmap" ? "heatmap-mode" : ""}`}>
                  {data && chartMode === "strikes" && (
                    <Plot
                      data={[
                        { type: "bar", name: "Call", visible: visibleSeries.call || "legendonly", x: displayedStrikeExposure.map((row) => row.strike), y: displayedStrikeExposure.map((row) => row.call_gex), marker: { color: CALL_COLOR }, hovertemplate: "$%{x:.2f}<br>Call %{y:$.3s}<extra></extra>" },
                        { type: "bar", name: "Put", visible: visibleSeries.put || "legendonly", x: displayedStrikeExposure.map((row) => row.strike), y: displayedStrikeExposure.map((row) => row.put_gex), marker: { color: PUT_COLOR }, hovertemplate: "$%{x:.2f}<br>Put %{y:$.3s}<extra></extra>" },
                      ]}
                      layout={{
                        ...chartLayout,
                        barmode: "relative",
                        bargap: 0.24,
                        xaxis: { ...strikeAxis, title: { text: "Strike" } },
                        yaxis: { ...exposureAxis, title: { text: "GEX / 1% move" } },
                        shapes: [chartMarker(data.spot, SPOT_COLOR, "dot")],
                      }}
                      config={plotConfig} useResizeHandler style={{ width: "100%", height: "100%" }}
                    />
                  )}
                  {data && chartMode === "profile" && (
                    <Plot
                      data={[{ type: "scatter", mode: "lines", name: "Net GEX", x: data.gamma_profile.map((point) => point.spot), y: data.gamma_profile.map((point) => point.net_gex), line: { color: CALL_COLOR, width: 2 }, fill: "tozeroy", fillcolor: "rgba(97, 169, 229, 0.12)", hovertemplate: "$%{x:.2f}<br>%{y:$.3s}<extra></extra>" }]}
                      layout={{
                        ...chartLayout,
                        xaxis: { ...strikeAxis, title: { text: "Simulated spot" } },
                        yaxis: { ...exposureAxis, title: { text: "Net GEX / 1% move" } },
                        shapes: [
                          chartMarker(data.spot, SPOT_COLOR, "dot"),
                          ...(data.zero_gamma != null ? [chartMarker(data.zero_gamma, PUT_COLOR, "dash")] : []),
                        ],
                      }}
                      config={plotConfig} useResizeHandler style={{ width: "100%", height: "100%" }}
                    />
                  )}
                  {data && chartMode === "heatmap" && (
                    <div className="heatmap-shell">
                      <div className="heatmap-key">
                        <span>Net GEX · $ / 1% move</span>
                        <div className="heatmap-swatches"><span><i className="negative" /> Negative</span><span><i className="neutral" /> Low</span><span><i className="positive" /> Positive</span><span><i className="maximum" /> Max Net</span></div>
                      </div>
                      <div className="heatmap-scroll" role="region" aria-label="Strike and expiration heatmap" tabIndex={0}>
                        <div
                          className="heatmap-grid heatmap-heading"
                          style={{ gridTemplateColumns: heatmapColumns }}
                        >
                          <span>Strike</span>
                          {heatmap.expirations.map((expiration) => <span key={expiration}>{shortExpiry(expiration)}</span>)}
                          <span>Net</span>
                        </div>
                        <div className="heatmap-rows">
                          {heatmap.rows.map((row) => (
                            <div
                              key={row.strike}
                              className={`heatmap-grid heatmap-row ${row.isSpot ? "spot-row" : ""} ${row.isMaximum ? "maximum-row" : ""}`}
                              style={{ gridTemplateColumns: heatmapColumns }}
                            >
                              <div className="heatmap-strike">
                                <b>{row.strike.toFixed(2)}</b>
                                <span className="heatmap-row-labels">
                                  {row.isSpot && <small title={`Spot price ${price(data.spot)}`}>Spot</small>}
                                  {row.isMaximum && <small className="maximum-label">Max Net</small>}
                                </span>
                              </div>
                              {row.values.map((value, index) => (
                                <div
                                  key={`${row.strike}-${heatmap.expirations[index]}`}
                                  className="heatmap-cell"
                                  style={{ background: heatColor(value, heatmap.maximum) }}
                                  title={`${shortExpiry(heatmap.expirations[index])} · $${row.strike.toFixed(2)} · ${compactMoney(value)}`}
                                >
                                  {compactMoney(value)}
                                </div>
                              ))}
                              <div
                                className={`heatmap-cell heatmap-net ${row.isMaximum ? "maximum-net" : ""}`}
                                style={{ background: row.isMaximum ? undefined : heatColor(row.net, heatmap.maximum) }}
                                title={`Net at $${row.strike.toFixed(2)} · ${compactMoney(row.net)}${row.isMaximum ? " · Largest absolute net GEX shown" : ""}`}
                              >
                                {compactMoney(row.net)}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                      <div className="heatmap-foot"><span>Stronger color indicates larger absolute exposure</span><span>{heatmap.rows.length} strikes around spot</span></div>
                    </div>
                  )}
                  {!data && <div className="loading-state">{loading ? "Loading exposure data…" : "No exposure data"}</div>}
                </div>
              </article>

              <aside className="right-rail">
                <section className="data-panel levels-panel">
                  <header className="panel-header"><div><h2>Reference levels</h2></div></header>
                  <div className="level-table">
                    <div><span>Call wall</span><b className="call">{price(data?.call_wall ?? null)}</b></div>
                    <div><span>Put wall</span><b className="put">{price(data?.put_wall ?? null)}</b></div>
                    <div><span>Largest absolute GEX</span><b>{price(data?.largest_gex_strike ?? null)}</b></div>
                    <div><span>Gamma flip</span><b>{price(data?.zero_gamma ?? null)}</b></div>
                    <div className="spot-level"><span><i aria-hidden="true" /> Spot</span><b className="spot">{price(data?.spot ?? null)}</b></div>
                  </div>
                </section>
                <section className="data-panel regime-panel">
                  <header className="panel-header"><div><h2>Dealer regime</h2></div></header>
                  <div className="regime-body">
                    {data ? (
                      <>
                        <span className={`regime-status ${positiveRegime ? "positive" : "negative"}`}>{positiveRegime ? "Positive gamma" : "Negative gamma"}</span>
                        <p>{positiveRegime ? "Hedging flows may suppress realized volatility and pull price toward high open-interest strikes." : "Hedging flows may reinforce directional moves and increase realized volatility."}</p>
                      </>
                    ) : <p>Waiting for exposure data</p>}
                  </div>
                </section>
              </aside>
            </section>

            <section className="data-panel chain-panel">
              <header className="panel-header">
                <div><h2 id="chain-title">Options chain</h2></div>
                <div className="chain-tools">
                  <div className="view-tabs" role="group" aria-label="Option type">{(["call", "put"] as const).map((item) => <button key={item} aria-pressed={typeFilter === item} onClick={() => setTypeFilter(item)}>{item === "call" ? "Calls" : "Puts"}</button>)}</div>
                  <select className="chain-expiry-select" aria-label="Chain expiration filter" value={activeChainExpiration} onChange={(event) => setChainExpiration(event.target.value)}>
                    {data?.selected_expirations.map((expiration) => <option key={expiration} value={expiration}>{shortExpiry(expiration)}</option>)}
                  </select>
                  <label className="filter-field"><Search size={16} /><input value={tableQuery} onChange={(event) => setTableQuery(event.target.value)} aria-label="Filter options chain" placeholder="Filter chain" /></label>
                </div>
              </header>
              <div className="table-scroll" role="region" aria-labelledby="chain-title" tabIndex={0}>
                <table>
                  <thead><tr><th>Expiry</th><th>Type</th><th>Strike</th><th>Bid</th><th>Ask</th><th>IV</th><th>Gamma</th><th>Open interest</th><th>Volume</th><th>GEX / 1%</th></tr></thead>
                  <tbody>{visibleContracts.map((contract: ContractExposure) => (
                    <tr key={contract.id} className={contract.excluded_from_aggregates ? "excluded-contract" : ""}>
                      <td>{shortExpiry(contract.expiration)}</td><td><span className={`type-marker ${contract.option_type}`}>{contract.option_type === "call" ? "C" : "P"}</span></td><td className="strong">${contract.strike.toFixed(2)}</td><td>${contract.bid.toFixed(2)}</td><td>${contract.ask.toFixed(2)}</td><td>{(contract.implied_volatility * 100).toFixed(1)}%</td><td className={contract.excluded_from_aggregates ? "flagged-greek" : ""} title={contract.excluded_from_aggregates ? `Model gamma ${contract.model_gamma.toFixed(6)} · feed/model difference ${contract.gamma_discrepancy_ratio?.toFixed(1) ?? "extreme"}×` : undefined}>{contract.gamma.toFixed(5)}{contract.excluded_from_aggregates && <small>Flag</small>}</td><td>{contract.open_interest.toLocaleString()}</td><td>{contract.volume.toLocaleString()}</td><td className={contract.reported_gex >= 0 ? "number-positive" : "number-negative"} title={contract.excluded_from_aggregates ? "Reported exposure excluded from dashboard aggregates" : undefined}>{compactMoney(contract.reported_gex)}{contract.excluded_from_aggregates && <small>Excluded</small>}</td>
                    </tr>
                  ))}
                  {visibleContracts.length === 0 && <tr><td className="empty-table" colSpan={10}>{loading ? "Loading contracts…" : "No matching contracts"}</td></tr>}
                  </tbody>
                </table>
              </div>
              <footer className="panel-footer"><span>Showing {visibleContracts.length} of {typeContractCount} {typeFilter === "call" ? "calls" : "puts"}</span><span>{data?.calculation_note}</span></footer>
            </section>
          </>
        )}
      </main>
      {connected && <footer className="app-footer">Calls positive / puts negative</footer>}
    </div>
  );
}
