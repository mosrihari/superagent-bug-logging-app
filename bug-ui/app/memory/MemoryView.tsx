"use client"
import { useMemo, useRef, useState } from "react"

/** Shape of the brain's GET /memory (agent/brain.py, memory_view). */
export type MemoryData = {
  now: number
  window: number
  sessions: { id: string; calls: { t: string; tokens: number }[]; compactions: number }[]
  state: { bytes: number; triggers: number; threads: number; workers: number; spill: number; log: number;
           restarts: number; queued: number; inbox: number }
  growth: { triggers: number[]; threads: number[]; workers: number[] }
  threads: { id: string; subscribers: string[]; triggers: number }[]
  workers: { id: string; task: string; status: string; ticket: string; merged: boolean; threads: string[] }[]
}

const tok = (n: number) => n >= 1000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, "")}K` : `${n}`
const kb = (b: number) => b >= 1024 * 1024 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`
const when = (d: Date) => d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })

export default function MemoryView({ data }: { data: MemoryData }) {
  const s = data.sessions
  const cur = s.length ? s[s.length - 1] : null
  const now = cur ? cur.calls[cur.calls.length - 1].tokens : 0
  const fixed = cur ? cur.calls[0].tokens : 0
  const compactions = s.reduce((a, x) => a + x.compactions, 0)
  const turns = s.reduce((a, x) => a + x.calls.length, 0)
  const perTurn = cur && cur.calls.length > 1 ? (now - fixed) / (cur.calls.length - 1) : 0
  const turnsLeft = perTurn > 0 ? Math.floor((data.window - now) / perTurn) : null

  return (
    <div className="mem-page">
      <header className="mem-head">
        <div>
          <p className="mem-eyebrow"><span className="mem-live" aria-hidden /> Live from the brain · refreshes every 5 s</p>
          <h1>Router memory</h1>
          <p className="mem-lede">
            The Router remembers in two places. <b>state.json</b> is the durable graph of triggers, threads and workers:
            it survives every restart and decides routing in code. The <b>conversation</b> is what sits in the model&rsquo;s
            window: a new one each time the brain starts, growing with every batch.
          </p>
        </div>
      </header>

      <section className="mem-hero">
        <div className="mem-card mem-window">
          <div className="mem-card-label">Conversation in the model&rsquo;s window, now</div>
          <div className="mem-big">{tok(now)}<span> tokens of {tok(data.window)}</span></div>
          <WindowBar fixed={fixed} convo={now - fixed} window={data.window} />
          <p className="mem-note">
            {compactions === 0
              ? <>Auto-compaction has <b>never run</b>: 0 compactions in {s.length} sessions and {turns} model turns. </>
              : <>{compactions} compaction{compactions === 1 ? "" : "s"} so far. </>}
            {turnsLeft !== null && <>At about +{tok(Math.round(perTurn))} a turn, this session has room for roughly {turnsLeft.toLocaleString("en-GB")} more turns.</>}
          </p>
        </div>
        <div className="mem-card mem-durable">
          <div className="mem-card-label">Durable memory · state.json</div>
          <div className="mem-tiles">
            <Tile label="File size" value={kb(data.state.bytes)} />
            <Tile label="Triggers" value={data.state.triggers} />
            <Tile label="Threads" value={data.state.threads} />
            <Tile label="Workers" value={data.state.workers} />
            <Tile label="Spilled texts" value={data.state.spill} />
            <Tile label="Restarts survived" value={data.state.restarts} />
          </div>
          <p className="mem-note">Reloaded at every start. Nothing here is ever summarised. It only grows.</p>
        </div>
      </section>

      <section className="mem-card">
        <ContextChart sessions={s} window={data.window} />
      </section>

      <section className="mem-steps">
        <Step n="1" title="Every start, a fresh window">The brain opens a new SDK session, so the window drops back to the fixed part (prompt and tool definitions, about {tok(fixed)}). The old conversation is not reloaded; state.json is.</Step>
        <Step n="2" title="Each batch is appended">The Router&rsquo;s prompt restates the workers and the new events, and its replies stay in the session. That is the slope inside each session.</Step>
        <Step n="3" title="Long text is spilled, not inlined">A message over 160 characters goes into the prompt as its head plus a pointer; the rest waits in state.json behind an id the Router can <code>read()</code>.</Step>
      </section>

      <section className="mem-card">
        <GrowthPanels growth={data.growth} />
      </section>

      <section className="mem-card">
        <SubscriptionGraph threads={data.threads} workers={data.workers} />
      </section>
    </div>
  )
}

function Tile({ label, value }: { label: string; value: string | number }) {
  return <div className="mem-tile"><div className="mem-tile-label">{label}</div><div className="mem-tile-value">{value}</div></div>
}

function Step({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return <div className="mem-step"><span className="mem-step-n">{n}</span><h3>{title}</h3><p>{children}</p></div>
}

/** One whole (the window) split into the fixed part, the conversation, and what is left. */
function WindowBar({ fixed, convo, window: win }: { fixed: number; convo: number; window: number }) {
  const pct = (v: number) => `${(100 * v) / win}%`
  return (
    <div>
      <div className="mem-bar" role="img" aria-label={`${tok(fixed)} fixed, ${tok(convo)} conversation, ${tok(win - fixed - convo)} free`}>
        <span className="seg fixed" style={{ width: pct(fixed) }} />
        <span className="seg convo" style={{ width: pct(Math.max(convo, 0)) }} />
        <span className="seg free" />
      </div>
      <div className="mem-bar-keys">
        <span><i className="key fixed" />Fixed: prompt and tools <b>{tok(fixed)}</b></span>
        <span><i className="key convo" />Conversation <b>{tok(convo)}</b></span>
        <span><i className="key free" />Free <b>{tok(win - fixed - convo)}</b></span>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ context per model turn, all sessions
function ContextChart({ sessions, window: win }: { sessions: MemoryData["sessions"]; window: number }) {
  const [full, setFull] = useState(false)
  const [hover, setHover] = useState<number | null>(null)
  const ref = useRef<SVGSVGElement>(null)
  const W = 960, H = 300, L = 56, R = 28, T = 22, B = 46, GAP = 2

  const { pts, segs, N } = useMemo(() => {
    const pts: { x: number; tokens: number; base: number; si: number; j: number; t: string; n: number }[] = []
    const segs: { start: number; end: number; base: number; t: string; n: number; compactions: number }[] = []
    let x = 0
    sessions.forEach((s, si) => {
      const start = x
      s.calls.forEach((c, j) => { pts.push({ x, tokens: c.tokens, base: s.calls[0].tokens, si, j, t: c.t, n: s.calls.length }); x++ })
      segs.push({ start, end: x - 1, base: s.calls[0].tokens, t: s.calls[0].t, n: s.calls.length, compactions: s.compactions })
      x += GAP
    })
    return { pts, segs, N: Math.max(1, x - GAP - 1) }
  }, [sessions])

  if (!pts.length) return <><h2 className="mem-h2">Context per Router turn</h2><p className="empty">No Router sessions recorded yet.</p></>

  const sx = (i: number) => L + (i / N) * (W - L - R)
  const peak = Math.max(...pts.map(p => p.tokens))
  const yMax = full ? win : Math.max(10000, Math.ceil((peak * 1.15) / 10000) * 10000)
  const step = full ? 50000 : yMax > 60000 ? 20000 : 10000
  const sy = (v: number) => T + (1 - v / yMax) * (H - T - B)
  const ticks: number[] = []
  for (let v = 0; v <= yMax; v += step) ticks.push(v)
  const last = pts[pts.length - 1]
  const hp = hover !== null ? pts[hover] : null

  function move(e: React.MouseEvent) {
    const r = ref.current!.getBoundingClientRect()
    const vx = ((e.clientX - r.left) / r.width) * W
    let best = 0
    pts.forEach((p, i) => { if (Math.abs(sx(p.x) - vx) < Math.abs(sx(pts[best].x) - vx)) best = i })
    setHover(best)
  }

  return (
    <>
      <div className="mem-chart-head">
        <div>
          <h2 className="mem-h2">Context per Router turn, across every session</h2>
          <p className="mem-sub">Tokens the model read on each turn, taken from the SDK&rsquo;s own usage records. Each block is one brain start.</p>
        </div>
        <div className="mem-toggle" role="group" aria-label="Vertical scale">
          <button className={!full ? "on" : ""} onClick={() => setFull(false)}>Zoom to data</button>
          <button className={full ? "on" : ""} onClick={() => setFull(true)}>Full {tok(win)} window</button>
        </div>
      </div>
      <div className="mem-legend">
        <span><i className="key fixed" />Fixed part (system prompt + tool definitions)</span>
        <span><i className="key convo" />Conversation so far</span>
      </div>
      <div className="mem-plot">
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="mem-svg" onMouseMove={move} onMouseLeave={() => setHover(null)}
             role="img" aria-label={`Router context per turn across ${sessions.length} sessions; now ${tok(last.tokens)} tokens`}>
          {ticks.map(v => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={sy(v)} y2={sy(v)} className="grid" />
              <text x={L - 8} y={sy(v) + 4} className="tick" textAnchor="end">{tok(v)}</text>
            </g>
          ))}
          {full && <text x={W - R} y={sy(win) - 6} className="ann" textAnchor="end">Context window {tok(win)}: the SDK compacts as the conversation nears this</text>}
          {segs.map((g, i) => {
            const x0 = sx(g.start) - 3, x1 = sx(g.end) + 3
            const sp = pts.filter(p => p.si === i)
            const top = sp.map(p => `L${sx(p.x)},${sy(p.tokens)}`).join("")
            return (
              <g key={i}>
                <rect x={x0} width={x1 - x0} y={sy(g.base)} height={sy(0) - sy(g.base)} className="band-fixed" rx={2} />
                <path d={`M${x0},${sy(g.base)}L${x0},${sy(sp[0].tokens)}${top}L${x1},${sy(sp[sp.length - 1].tokens)}L${x1},${sy(g.base)}Z`} className="band-convo" />
                <path d={`M${x0},${sy(sp[0].tokens)}${top}L${x1},${sy(sp[sp.length - 1].tokens)}`} className="line" />
                <text x={(x0 + x1) / 2} y={H - B + 18} className="tick" textAnchor="middle">#{i + 1}</text>
                {i > 0 && <line x1={x0 - (sx(GAP) - sx(0)) / 2 - 1} x2={x0 - (sx(GAP) - sx(0)) / 2 - 1} y1={T} y2={H - B} className="restart" />}
                {g.compactions > 0 && <text x={(x0 + x1) / 2} y={T + 10} className="ann" textAnchor="middle">compacted</text>}
              </g>
            )
          })}
          <text x={(L + W - R) / 2} y={H - 8} className="axis-title" textAnchor="middle">Router sessions, one per brain start (hairlines are restarts)</text>
          <circle cx={sx(last.x) + 3} cy={sy(last.tokens)} r={5} className="dot now" />
          <text x={sx(last.x) - 6} y={sy(last.tokens) - 12} className="label" textAnchor="end">now {tok(last.tokens)}</text>
          {hp && (
            <g pointerEvents="none">
              <line x1={sx(hp.x)} x2={sx(hp.x)} y1={T} y2={H - B} className="cross" />
              <circle cx={sx(hp.x)} cy={sy(hp.tokens)} r={5} className="dot" />
            </g>
          )}
        </svg>
        {hp && (
          <div className="mem-tip" style={{ left: `${(sx(hp.x) / W) * 100}%`, top: `${(sy(hp.tokens) / H) * 100}%` }}>
            <div className="tip-title">Session #{hp.si + 1} · turn {hp.j + 1} of {hp.n}</div>
            <div className="tip-muted">{when(new Date(hp.t))}</div>
            <div className="tip-row"><span>In the window</span><b>{hp.tokens.toLocaleString("en-GB")}</b></div>
            <div className="tip-row"><span>Fixed part</span><b>{hp.base.toLocaleString("en-GB")}</b></div>
            <div className="tip-row"><span>Conversation</span><b>+{(hp.tokens - hp.base).toLocaleString("en-GB")}</b></div>
            <div className="tip-row"><span>Of the window</span><b>{((100 * hp.tokens) / win).toFixed(1)}%</b></div>
          </div>
        )}
      </div>
      <details className="mem-table">
        <summary>Show as a table</summary>
        <table>
          <thead><tr><th>Session</th><th>Started</th><th>Turns</th><th>First turn</th><th>Last turn</th><th>Grew by</th><th>Compactions</th></tr></thead>
          <tbody>{segs.map((g, i) => {
            const sp = pts.filter(p => p.si === i), lastTok = sp[sp.length - 1].tokens
            return <tr key={i}><td>#{i + 1}</td><td suppressHydrationWarning>{when(new Date(g.t))}</td><td>{g.n}</td><td>{g.base.toLocaleString("en-GB")}</td>
              <td>{lastTok.toLocaleString("en-GB")}</td><td>+{(lastTok - g.base).toLocaleString("en-GB")}</td><td>{g.compactions}</td></tr>
          })}</tbody>
        </table>
      </details>
    </>
  )
}

// ------------------------------------------------------------- state.json growth, three small multiples
function GrowthPanels({ growth }: { growth: MemoryData["growth"] }) {
  const [hoverT, setHoverT] = useState<number | null>(null)
  const series: [string, number[], string][] = [
    ["Triggers", growth.triggers, "every message that came in"],
    ["Threads", growth.threads, "conversations a message can belong to"],
    ["Workers", growth.workers, "one per ticket"],
  ]
  const all = series.flatMap(s => s[1])
  if (!all.length) return <><h2 className="mem-h2">What state.json remembers</h2><p className="empty">Nothing recorded yet.</p></>
  const t0 = Math.min(...all), t1 = Math.max(...all), span = Math.max(1, t1 - t0)
  const yMax = Math.max(5, Math.ceil(Math.max(...series.map(s => s[1].length)) / 5) * 5)
  const W = 300, H = 150, L = 30, R = 34, T = 14, B = 26
  const sx = (t: number) => L + ((t - t0) / span) * (W - L - R)
  const sy = (v: number) => T + (1 - v / yMax) * (H - T - B)
  const days: number[] = []
  const d = new Date(t0 * 1000); d.setHours(0, 0, 0, 0)
  for (let x = d.getTime() / 1000 + 86400; x < t1; x += 86400) days.push(x)
  const labelDays = days.filter((_, i) => i % Math.ceil(days.length / 3 || 1) === 0)

  return (
    <>
      <h2 className="mem-h2">What state.json remembers, over time</h2>
      <p className="mem-sub">Cumulative counts. They never shrink, because routing in code needs the whole graph. Hover to compare the three at one moment.</p>
      <div className="mem-multiples">
        {series.map(([name, ts, hint]) => {
          let path = `M${sx(t0)},${sy(0)}`
          ts.forEach((t, i) => { path += `H${sx(t)}V${sy(i + 1)}` })
          path += `H${sx(t1)}`
          const at = hoverT === null ? ts.length : ts.filter(t => t <= hoverT).length
          return (
            <figure key={name} className="mem-mini">
              <figcaption><b>{name}</b> <span>{hint}</span></figcaption>
              <svg viewBox={`0 0 ${W} ${H}`} className="mem-svg"
                   onMouseMove={e => { const r = e.currentTarget.getBoundingClientRect(); const vx = ((e.clientX - r.left) / r.width) * W
                     setHoverT(Math.min(t1, Math.max(t0, t0 + ((vx - L) / (W - L - R)) * span))) }}
                   onMouseLeave={() => setHoverT(null)} role="img" aria-label={`${name}: ${ts.length}`}>
                {[0, yMax / 2, yMax].map(v => <g key={v}><line x1={L} x2={W - R} y1={sy(v)} y2={sy(v)} className="grid" />
                  <text x={L - 6} y={sy(v) + 4} className="tick" textAnchor="end">{v}</text></g>)}
                {labelDays.map(x => <text key={x} x={sx(x)} y={H - 8} className="tick" textAnchor="middle" suppressHydrationWarning>
                  {new Date(x * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</text>)}
                <path d={`${path}V${sy(0)}Z`} className="band-convo" />
                <path d={path} className="line" />
                <circle cx={sx(t1)} cy={sy(ts.length)} r={4} className="dot" />
                <text x={sx(t1) + 8} y={sy(ts.length) + 4} className="label">{ts.length}</text>
                {hoverT !== null && <g pointerEvents="none">
                  <line x1={sx(hoverT)} x2={sx(hoverT)} y1={T} y2={H - B} className="cross" />
                  <circle cx={sx(hoverT)} cy={sy(at)} r={4} className="dot" />
                </g>}
              </svg>
              <div className="mem-mini-read" suppressHydrationWarning>
                {hoverT === null ? <>{ts.length} in total</> : <><b>{at}</b> by {when(new Date(hoverT * 1000))}</>}
              </div>
            </figure>
          )
        })}
      </div>
    </>
  )
}

// ------------------------------------------------------- thread → worker subscriptions (the routing memory)
const SOURCES: Record<string, { name: string; cls: string }> = {
  "tg:": { name: "Telegram chat", cls: "src-tg" },
  "gh:": { name: "GitHub pull request", cls: "src-gh" },
  "bugui:": { name: "Board card", cls: "src-board" },
}
const sourceOf = (id: string) => Object.entries(SOURCES).find(([p]) => id.startsWith(p))?.[1] ?? { name: "Other", cls: "src-other" }
const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s)

function SubscriptionGraph({ threads, workers }: { threads: MemoryData["threads"]; workers: MemoryData["workers"] }) {
  const [focus, setFocus] = useState<string | null>(null)
  const order = Object.keys(SOURCES)
  const ts = [...threads].sort((a, b) => {
    const ia = order.findIndex(p => a.id.startsWith(p)), ib = order.findIndex(p => b.id.startsWith(p))
    return ia - ib || a.id.localeCompare(b.id, undefined, { numeric: true })
  })
  const ws = [...workers].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
  const W = 960, ROW = 40, PW = 300, TOP = 8
  const H = Math.max(ts.length, ws.length, 1) * ROW + TOP * 2
  const ty = (i: number) => TOP + (H - TOP * 2 - ts.length * ROW) / 2 + i * ROW + ROW / 2
  const wy = (i: number) => TOP + (H - TOP * 2 - ws.length * ROW) / 2 + i * ROW + ROW / 2
  const wIndex = Object.fromEntries(ws.map((w, i) => [w.id, i]))
  const edges = ts.flatMap((t, i) => t.subscribers.filter(s => s in wIndex).map(s => ({ t: t.id, w: s, y1: ty(i), y2: wy(wIndex[s]) })))
  const lit = (e: { t: string; w: string }) => focus === null || focus === e.t || focus === e.w
  const tf = ts.find(t => t.id === focus), wf = ws.find(w => w.id === focus)
  const free = ts.filter(t => !t.subscribers.length).length

  return (
    <>
      <h2 className="mem-h2">Who follows what: the subscriptions that route in code</h2>
      <p className="mem-sub">
        A message on a thread with a worker goes straight to that worker, with no Router call. A <b>free</b> thread
        ({free} now) sends its next message to the Filter and Router as new work. Hover a thread or a worker.
      </p>
      <div className="mem-legend">
        {Object.values(SOURCES).map(s => <span key={s.cls}><i className={`dotkey ${s.cls}`} />{s.name}</span>)}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mem-svg mem-graph" onMouseLeave={() => setFocus(null)}
           role="img" aria-label={`${ts.length} threads, ${ws.length} workers, ${edges.length} subscriptions`}>
        {edges.map((e, i) => {
          const x1 = PW, x2 = W - PW, mx = (x1 + x2) / 2
          return <path key={i} d={`M${x1},${e.y1}C${mx},${e.y1} ${mx},${e.y2} ${x2},${e.y2}`} className={`edge${focus && lit(e) ? " hot" : ""}${!lit(e) ? " dim" : ""}`} />
        })}
        {ts.map((t, i) => {
          const s = sourceOf(t.id), on = focus === t.id || (!!focus && edges.some(e => e.t === t.id && e.w === focus))
          return (
            <g key={t.id} onMouseEnter={() => setFocus(t.id)} className={`node${focus && !on ? " dim" : ""}`}>
              <rect x={0} y={ty(i) - 15} width={PW} height={30} rx={15} className={`pill${t.subscribers.length ? "" : " free"}`} />
              <circle cx={18} cy={ty(i)} r={5} className={`srcdot ${s.cls}`} />
              <text x={32} y={ty(i) + 4} className="node-id">{short(t.id, 24)}</text>
              <text x={PW - 14} y={ty(i) + 4} className="node-meta" textAnchor="end">
                {t.triggers} msg{t.triggers === 1 ? "" : "s"}{t.subscribers.length ? "" : " · free"}
              </text>
            </g>
          )
        })}
        {ws.map((w, i) => {
          const on = focus === w.id || (!!focus && edges.some(e => e.w === w.id && e.t === focus))
          const state = w.status === "running" ? "running" : w.merged ? `${w.status} · merged` : w.status
          return (
            <g key={w.id} onMouseEnter={() => setFocus(w.id)} className={`node${focus && !on ? " dim" : ""}`}>
              <rect x={W - PW} y={wy(i) - 15} width={PW} height={30} rx={15} className={`pill${w.status === "running" ? " running" : ""}`} />
              <text x={W - PW + 16} y={wy(i) + 4} className="node-id"><tspan fontWeight={700}>{w.id}</tspan>{w.ticket ? `  ${w.ticket}` : ""}</text>
              <text x={W - 14} y={wy(i) + 4} className="node-meta" textAnchor="end">{state}</text>
            </g>
          )
        })}
      </svg>
      <div className="mem-focus">
        {tf ? <><b>{tf.id}</b> · {sourceOf(tf.id).name} · {tf.triggers} message{tf.triggers === 1 ? "" : "s"} · {tf.subscribers.length
              ? <>followed by {tf.subscribers.join(", ")}</> : <>free: its next message becomes a new ticket</>}</>
          : wf ? <><b>{wf.id}</b> · {wf.ticket || "no ticket"} · {wf.status}{wf.merged ? ", PR merged" : ""} · &ldquo;{wf.task}&rdquo;</>
          : <span className="tip-muted">Hover a node to see what it holds.</span>}
      </div>
      <details className="mem-table">
        <summary>Show as a table</summary>
        <table>
          <thead><tr><th>Thread</th><th>Source</th><th>Messages</th><th>Followed by</th></tr></thead>
          <tbody>{ts.map(t => <tr key={t.id}><td><code>{t.id}</code></td><td>{sourceOf(t.id).name}</td><td>{t.triggers}</td><td>{t.subscribers.join(", ") || "nobody (free)"}</td></tr>)}</tbody>
        </table>
      </details>
    </>
  )
}
