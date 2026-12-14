"""AXIOM IPC — message-passing structure and latency.

Only what was observed is reported. Probe tier: every MsgSend() is bracketed
by IPC_SEND/IPC_DONE in the client and every receive/reply by IPC_RECV/
IPC_REPLY in the server, matched by message sequence number. Kernel tier:
counts of COMM-class events (SND_MESSAGE, REC_MESSAGE, REPLY_MESSAGE, ...)
and the SEND/REPLY/RECEIVE-blocked time of each probe thread.
"""
from __future__ import annotations

from typing import Any

from .model import Model
from .scheduler import KernelView
from .stats import describe


def analyze_ipc(m: Model, kv: KernelView) -> dict[str, Any]:
    clients = m.of_kind("ipc_client")
    servers = m.of_kind("ipc_server")
    srv_by_seq = {i.key: i for i in servers}
    chid = None
    for e in m.trace.events:
        if e.type in (6, 8):
            chid = e.arg0
            break
    mech = m.trace.meta.get("ipc_mechanism", "unknown")
    nodes, edges, messages = [], [], []
    if not clients and not servers:
        return {"mechanism": mech, "nodes": [], "edges": [], "messages": [], "kernel": {}}

    client_srcs = sorted({c.src for c in clients})
    server_srcs = sorted({s.src for s in servers})
    for s in client_srcs + server_srcs:
        src = m.src(s)
        nodes.append({"id": f"t{s}", "kind": "thread", "src": s, "label": src["name"], "prio": src.get("prio"),
                      "role": "client" if s in client_srcs else "server"})
    ch_id = f"ch{chid}"
    nodes.append({"id": ch_id, "kind": "channel", "label": f"chid {chid}", "chid": chid})

    for s in client_srcs:
        mine = [c for c in clients if c.src == s]
        matched = [c for c in mine if c.key in srv_by_seq]
        q = [srv_by_seq[c.key].t0 - c.t0 for c in matched]        # send -> server receive
        edges.append({"from": f"t{s}", "to": ch_id, "kind": "send", "messages": len(mine),
                      "rtt": describe(c.dur for c in mine), "send_to_receive": describe(q)})
    for s in server_srcs:
        mine = [x for x in servers if x.src == s]
        edges.append({"from": ch_id, "to": f"t{s}", "kind": "receive", "messages": len(mine),
                      "service": describe(x.dur for x in mine)})
    for c in clients:
        sv = srv_by_seq.get(c.key)
        messages.append([c.key, c.src, c.t0, c.t1, sv.src if sv else None, sv.t0 if sv else None,
                         sv.t1 if sv else None])

    kernel: dict[str, Any] = {}
    if kv.available:
        kernel["comm_event_counts"] = kv.comm_counts
        blocked = []
        for s in client_srcs + server_srcs:
            ti = kv.thread_for_src(m.src(s))
            if ti is None:
                continue
            tot: dict[str, int] = {}
            for a, b, st, _cpu in kv.by_thread.get(ti, []):
                if st in ("SEND", "REPLY", "RECEIVE"):
                    tot[st] = tot.get(st, 0) + (b - a)
            blocked.append({"src": s, "name": m.src(s)["name"], "blocked_ns": tot})
        kernel["blocked"] = blocked
    return {"mechanism": mech, "chid": chid, "nodes": nodes, "edges": edges,
            "messages_columns": ["msg", "client_src", "send", "done", "server_src", "recv", "reply"],
            "messages": messages, "kernel": kernel}
