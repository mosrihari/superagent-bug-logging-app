"""Offline check of follow-up routing: same ticket while a PR is open, new ticket after it merges.
Models, the Bug UI and Worker sessions are stubbed; nothing touches the network or real state.
Run from agent/:  venv/Scripts/python.exe test_routing.py"""
import os, sys, tempfile
tmp = tempfile.mkdtemp()
os.environ.update(STATE_PATH=os.path.join(tmp, "state.json"), WORK_ROOT=os.path.join(tmp, "work"), BUG_UI_URL="",
                  TELEGRAM_TOKEN="", AGENT_GH_TOKEN="", GH_TEAM="mosrihari")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import brain as b
calls = []
b.bugui_update = lambda tid, **f: calls.append(("update", tid, f))
b.bugui_create = lambda kind, **f: (calls.append(("create", kind, f)), {"id": "ENH-2"})[1]
b.classify = lambda s, a, t: {"kind": "enhancement", "reason": "stub"}
woken = []; b.wake_worker = lambda w: woken.append(w)
d = b.st.d
d["workers"]["W3"] = {"id": "W3", "task": "Hello Srihari page", "kind": "enhancement", "ticket_id": "ENH-1",
    "threads": ["tg:1", "gh:2"], "policy": "normal", "status": "running", "started": b.now(), "reporter": "Srihari",
    "pr": "https://github.com/x/y/pull/2"}
d["threads"]["tg:1"] = {"id": "tg:1", "subscribers": ["W3"], "triggers": []}
d["threads"]["gh:2"] = {"id": "gh:2", "subscribers": ["W3"], "triggers": []}
d["inbox"]["W3"] = []

# 1. Telegram follow-up while PR open -> same Worker, recorded on ENH-1
b.intake("telegram", "tg:1", "Srihari", "make the card blue", ext="a")
assert woken == ["W3"] and d["queue"] == [], (woken, d["queue"])
assert ("update", "ENH-1", {"comment": "Follow-up from Srihari via telegram: make the card blue"}) in calls, calls
# 1b. GitHub PR comment while open -> also recorded
b.intake("github", "gh:2", "mosrihari", "add a test for it", ext="b")
assert any(c[1] == "ENH-1" and "via github" in c[2].get("comment", "") for c in calls)
print("1 ok: follow-ups while PR open stay on ENH-1 (telegram + github), recorded on board")

# 2. Merge -> W3 merged, leaves tg chat, keeps gh thread, merge notice still reaches W3
woken.clear(); calls.clear()
b.intake("github", "gh:2", "a teammate", "pull request #2 merged", ext="m2")
w = d["workers"]["W3"]
assert w["merged"] and w["threads"] == ["gh:2"] and d["threads"]["tg:1"]["subscribers"] == [] and woken == ["W3"]
assert not calls, calls   # merge notice is not a person's follow-up
print("2 ok: merge marks W3 merged, detaches tg chat, merge notice still delivered")

# 3. New request in chat after merge -> new ticket ENH-2 queued for the Router, not W3
woken.clear()
tid = b.intake("telegram", "tg:1", "Srihari", "Can you add one more endpoint saying hello apekshitha", ext="c")
assert woken == [] and d["queue"] == [tid] and "related" not in d["triggers"][tid], (woken, d["queue"])
assert not any(c[0] == "create" for c in calls), calls   # the ticket waits for the Router's start_worker
print("3 ok: post-merge request goes to the Router as new work (merged W3 is not even a related hint)")

# 4. Race: request reached W3 in the same batch as the merge -> W3 redirects it
d["queue"].clear(); calls.clear()
d["threads"]["tg:1"]["subscribers"].append("W3"); w["threads"].append("tg:1")
t2 = b.intake("telegram", "tg:1", "Srihari", "also add a goodbye page", ext="e")
assert b.brain_call("redirect", wid="W3", trigger=t2, reason="new after merge") == "ok"
assert b.brain_call("redirect", wid="W3", trigger=t2, reason="x") == "already redirected"
assert "W3" not in d["threads"]["tg:1"]["subscribers"]
b.route_new(t2, kind="enhancement", exclude="W3")
assert d["queue"] == [t2] and "REDIRECTED by W3" in b.inject_view(d["triggers"][t2])
print("4 ok: redirect hands the request to a new ticket, Router sees REDIRECTED")
print("router view:", b.router_view().splitlines()[1])

# 5. Board replies
b.run_worker = lambda *a, **k: None
b._mark_busy = lambda w: None
calls.clear(); d["queue"].clear()
w4 = b.do_start_worker("Goodbye page", "enhancement", "ENH-3", "tg:1", "normal").split()[1]
assert "bugui:ENH-3" in d["workers"][w4]["threads"], d["workers"][w4]["threads"]
b.brain_call("pr", wid=w4, number=7, url="https://github.com/x/y/pull/7")
woken.clear(); calls.clear()
b.intake("bugui", "bugui:ENH-3", "Srihari", "use a bigger font")
assert woken == [w4] and d["queue"] == [] and not any(c[0] == "update" for c in calls), (woken, calls)
print("5a ok: card reply while PR open goes to the same Worker, not double-recorded")
b.intake("github", "gh:7", "a teammate", "pull request #7 merged", ext="m7")
assert "bugui:ENH-3" not in d["workers"][w4]["threads"] and "tg:1" not in d["workers"][w4]["threads"]
woken.clear(); calls.clear()
t6 = b.intake("bugui", "bugui:ENH-3", "Srihari", "now add a contact page")
assert woken == [] and d["queue"] == [t6] and not any(c[0] == "create" for c in calls), (woken, d["queue"], calls)
print("5b ok: card reply after merge becomes a new ticket")
calls.clear(); b.send_reply("bugui:ENH-3", "On it: ENH-2.")
assert calls == [("update", "ENH-3", {"comment": "Agent: On it: ENH-2."})], calls
print("5c ok: Router reply on a board thread appears on the card")
d["queue"].clear()
b.intake("github", "gh:99", "a teammate", "pull request #99 merged", ext="m99")
assert d["queue"] == [] and d["triggers"][max(d["triggers"], key=lambda x: int(x[1:]))]["disposition"] == "dropped"
print("6 ok: merge of a PR no Worker owns is dropped, no model call")

# 7. Echo: the Router's own GitHub reply, posted with a GH_TEAM person's token, must not come back as
#    that person's follow-up (it used to resume finished Workers W5/W6 on PR #4).
b.AGENT_GH_TOKEN, b.AGENT_REPO = "stub", "x/y"
b.gh = lambda method, path, body=None: {"id": 555} if method == "POST" else {}
woken.clear(); n_before = len(d["triggers"])
b.send_reply("gh:7", "On it: ENH-4.")
assert b.intake("github", "gh:7", "mosrihari", "On it: ENH-4.", ext="c555") is None
assert len(d["triggers"]) == n_before and woken == [], (woken,)
assert b.intake("github", "gh:7", "mosrihari", "a real comment", ext="c556") is not None
b.AGENT_GH_TOKEN = ""
print("7 ok: the Router's own PR comment is skipped; a person's real comment still gets in")

# 8. A failed Router call puts its batch back on the queue instead of losing it (3 tries, then gives up)
import asyncio
class FailClient:
    def __init__(self, options): pass
    async def __aenter__(self): return self
    async def __aexit__(self, *a): pass
    async def query(self, prompt): raise RuntimeError("model down")
class Stop(Exception): pass
sleeps = []
async def fake_sleep(s):
    sleeps.append(s)
    if len(sleeps) > 12: raise Stop
real_sleep, real_client = asyncio.sleep, b.sdk.ClaudeSDKClient
b.asyncio.sleep, b.sdk.ClaudeSDKClient = fake_sleep, FailClient
d["queue"][:] = ["REPORT from W9: test"]
try:
    asyncio.run(b.router_loop_async())
except Stop:
    pass
finally:
    b.asyncio.sleep, b.sdk.ClaudeSDKClient = real_sleep, real_client
fails_logged = [e["text"] for e in d["log"] if "Router model call failed" in e["text"]]
assert len(fails_logged) == 3 and "Gave up" in fails_logged[-1] and d["queue"] == [], (fails_logged, d["queue"])
print("8 ok: a failed Router call retries its batch, then gives up after 3 tries")

# 9. Correlation adds context, never routes. Priya's login bug has W8 running; her NEW, different bug on a
#    new thread must reach the Router (not W8), with W8 shown as a possibly-related ticket.
b.classify = lambda s, a, t: {"kind": "bug", "reason": "stub"}
d["queue"].clear(); calls.clear()
w8 = b.do_start_worker("Fix login failing after an idle session (401)", "bug", "BUG-9", "tg:77", "normal").split()[1]
assert w8.startswith("W") and d["workers"][w8]["reporter"] == "", w8
d["workers"][w8]["reporter"] = "Priya"
woken.clear()
t9 = b.intake("bugui", "bugui:BUG-10", "Priya", "the dark mode button is invisible", ext="dm")
assert woken == [] and d["queue"] == [t9] and w8 not in d["threads"]["bugui:BUG-10"]["subscribers"], (woken, d["queue"])
view = b.inject_view(d["triggers"][t9])
assert "RELATED OPEN TICKETS" in view and f"[{w8}]" in view and "same reporter" in view, view
t10 = b.intake("telegram", "tg:88", "Arjun", "login fails after idle session with 401 again", ext="lg")
assert d["queue"] == [t9, t10] and "shared words" in b.inject_view(d["triggers"][t10])
print("9 ok: same reporter / shared words only add a RELATED hint; both messages go to the Router")

# 10. The Router decides. New work: start_worker creates the board ticket for that trigger.
calls.clear()
out = b.do_start_worker("Make the dark mode button visible", "bug", "", "bugui:BUG-10", "normal", trigger=t9)
assert out.endswith("on ticket ENH-2") and calls[0][0] == "create" and d["triggers"][t9]["ticket_id"] == "ENH-2", (out, calls)
#     Same failure: attach links it to W8 and records it on W8's card, with no new ticket.
calls.clear(); woken.clear()
assert b.do_attach(t10, w8) == "attached" and woken == [w8] and d["triggers"][t10]["disposition"] == "attached"
assert calls == [("update", "BUG-9", {"comment": "Linked by the agent: Arjun via telegram: login fails after idle session with 401 again"})], calls
assert d["workers"][w4]["merged"] and "refused" in b.do_attach(t10, w4)   # w4's PR merged in 5b
print("10 ok: start_worker makes the ticket; attach links a same-failure report and refuses a merged Worker")
print("all routing checks passed")
