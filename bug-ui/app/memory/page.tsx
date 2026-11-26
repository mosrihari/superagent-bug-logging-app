import AutoRefresh from "../AutoRefresh"
import MemoryView, { type MemoryData } from "./MemoryView"
import "./memory.css"

export const dynamic = "force-dynamic"
export const metadata = { title: "Router memory · Bug & Enhancement Board" }

const BRAIN_URL = process.env.BRAIN_URL ?? ""
const BUG_UI_TOKEN = process.env.BUG_UI_TOKEN ?? ""

/** The Router's two memories, read from the brain's /memory: the durable state graph (state.json) and the
 *  conversation in the model's window (the Agent SDK session, measured from its transcripts). */
export default async function MemoryPage() {
  let data: MemoryData | null = null
  let problem = ""
  if (!BRAIN_URL) {
    problem = "BRAIN_URL is not set in bug-ui/.env.local, so this page has nothing to read."
  } else {
    try {
      const r = await fetch(`${BRAIN_URL}/memory`, { headers: { "x-bugui-token": BUG_UI_TOKEN }, cache: "no-store" })
      if (r.ok) data = await r.json()
      else problem = `The brain answered ${r.status}. If it is 404, restart the brain so it picks up the /memory endpoint.`
    } catch {
      problem = `The brain at ${BRAIN_URL} is not reachable. Start it, and this page fills in by itself.`
    }
  }
  return (
    <div className="mem">
      <AutoRefresh seconds={5} />
      {data ? <MemoryView data={data} /> : (
        <section className="mem-offline">
          <span className="mem-live off" aria-hidden /> <strong>Brain offline.</strong> {problem}
        </section>
      )}
    </div>
  )
}
