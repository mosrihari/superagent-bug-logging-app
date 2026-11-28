import AutoRefresh from "../AutoRefresh"
import "../memory/memory.css"
import "./live.css"

export const dynamic = "force-dynamic"
export const metadata = { title: "Live memory · Bug & Enhancement Board" }

const BRAIN_URL = process.env.BRAIN_URL ?? ""
const BUG_UI_TOKEN = process.env.BUG_UI_TOKEN ?? ""

type Feed = { n: number; t: number; kind: string; text: string }
type Worker = { id: string; task: string; status: string; ticket: string; merged: boolean; threads: string[]; pr: string }
type Live = { now: number; feed: Feed[]; totals: { in: number; passed: number; router: number; stopped: number }; workers: Worker[] }

// What each log line means, in words a viewer understands.
const KIND: Record<string, { label: string; cls: string }> = {
  event: { label: "Message in", cls: "k-in" },
  pass: { label: "Straight to worker", cls: "k-pass" },
  code: { label: "Rule", cls: "k-code" },
  model: { label: "Filter", cls: "k-filter" },
  router: { label: "Router", cls: "k-router" },
  reply: { label: "Reply sent", cls: "k-reply" },
  worker: { label: "Worker", cls: "k-worker" },
}
const SOURCE = (id: string) =>
  id.startsWith("tg:") ? { name: "Telegram chat", cls: "src-tg" }
  : id.startsWith("gh:") ? { name: `PR #${id.slice(3)}`, cls: "src-gh" }
  : id.startsWith("bugui:") ? { name: `Board card ${id.slice(6)}`, cls: "src-board" }
  : { name: id, cls: "src-other" }

/** A compact, recording-friendly view of the memory as it changes: who owns which conversation, the
 *  running totals, and each decision as it happens. Refreshes every 2 seconds. */
export default async function LivePage() {
  let data: Live | null = null
  let problem = ""
  if (!BRAIN_URL) problem = "BRAIN_URL is not set in bug-ui/.env.local."
  else {
    try {
      const r = await fetch(`${BRAIN_URL}/memory`, { headers: { "x-bugui-token": BUG_UI_TOKEN }, cache: "no-store" })
      if (r.ok) data = await r.json()
      else problem = `The brain answered ${r.status}.`
    } catch {
      problem = `The brain at ${BRAIN_URL} is not reachable.`
    }
  }
  if (!data) return (
    <div className="mem"><AutoRefresh seconds={2} />
      <section className="mem-offline"><span className="mem-live off" aria-hidden /> <strong>Brain offline.</strong> {problem}</section>
    </div>
  )

  const open = data.workers.filter(w => w.status === "running" && !w.merged)
  const feed = [...data.feed].reverse().slice(0, 15)
  const now = data.now
  const t = data.totals
  return (
    <div className="mem live">
      <AutoRefresh seconds={2} />
      <header className="live-head">
        <p className="mem-eyebrow"><span className="mem-live" aria-hidden /> Live memory · updates every 2 s</p>
        <h1>What the agent remembers, right now</h1>
      </header>

      <section className="live-totals">
        <div><span>Messages in</span><b>{t.in}</b></div>
        <div className="pass"><span>Straight to a worker</span><b>{t.passed}</b><em>no Router</em></div>
        <div className="router"><span>Router turns</span><b>{t.router}</b></div>
        <div className="stop"><span>Stopped early</span><b>{t.stopped}</b><em>noise</em></div>
      </section>

      <section className="mem-card live-owners">
        <h2 className="mem-h2">Who owns which conversation</h2>
        <p className="mem-sub">A message on one of these goes straight to its worker. Anything else is new work for the Router.</p>
        {open.length === 0 && <p className="live-empty">No open work. The next request starts a new worker.</p>}
        {open.map(w => (
          <div key={w.id} className="live-worker">
            <div className="live-worker-head">
              <span className="live-wid">{w.id}</span>
              <span className="live-ticket">{w.ticket}</span>
              <span className="live-task">{w.task}</span>
            </div>
            <div className="live-chips">
              {w.threads.map(th => { const s = SOURCE(th); return <span key={th} className="live-chip"><i className={`dotkey ${s.cls}`} />{s.name}</span> })}
            </div>
          </div>
        ))}
      </section>

      <section className="mem-card live-feed">
        <h2 className="mem-h2">What just happened</h2>
        <ol>
          {feed.map(e => {
            const k = KIND[e.kind] ?? { label: e.kind, cls: "" }
            const fresh = now - e.t < 8
            return (
              <li key={e.n} className={fresh ? "fresh" : ""}>
                <time suppressHydrationWarning>{new Date(e.t * 1000).toLocaleTimeString("en-GB")}</time>
                <span className={`live-kind ${k.cls}`}>{k.label}</span>
                <span className="live-text">{e.text}</span>
              </li>
            )
          })}
        </ol>
      </section>
    </div>
  )
}
