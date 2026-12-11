#!/usr/bin/env python3
"""
kaggle-stop-all.py — cancel EVERY running/queued Kaggle kernel session on
this account (not only ApexV's), to free the GPU and stop quota use.

Uses the same credentials as the kaggle CLI (KAGGLE_API_TOKEN / KGAT_ token,
~/.kaggle/access_token, or legacy ~/.kaggle/kaggle.json).

Never deletes anything. It only cancels sessions. Never exits non-zero, so it
can't break the workflow; it prints exactly what it found and did.

Limits (Kaggle's, not ours): this covers sessions the API can see — committed
/ "Save & Run" runs and API-pushed kernels. A notebook you have open in the
Kaggle editor (interactive session) is not exposed by the public API; stop
those from kaggle.com → "Active Events".
"""
import inspect, subprocess, sys, time

RUNNING = ("running", "queued", "new", "pending")


def log(msg):
    print(f"[kaggle-stop-all] {msg}", flush=True)


def status_of(api, ref):
    try:
        st = api.kernels_status(ref)
        s = getattr(st, "status", None) or (st.get("status") if isinstance(st, dict) else st)
        return str(getattr(s, "name", s)).lower()
    except Exception as e:
        return f"unknown ({str(e)[:80]})"


def cancel_via_cli(ref):
    try:
        help_txt = subprocess.run(["kaggle", "kernels", "-h"], capture_output=True, text=True, timeout=60).stdout
    except Exception:
        return False
    if "cancel" not in help_txt.lower():
        return False
    for cmd in (["kaggle", "kernels", "cancel", ref], ["kaggle", "kernels", "cancel", "-k", ref]):
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
        if r.returncode == 0:
            return True
    return False


def cancel_via_sdk(api, owner, slug):
    """Find whatever cancel RPC this kagglesdk version exposes and call it."""
    try:
        from kagglesdk.kernels.types import kernels_api_service as types_mod
    except Exception:
        types_mod = None
    with api.build_kaggle_client() as kc:
        client = kc.kernels.kernels_api_client
        methods = [m for m in dir(client) if "cancel" in m.lower() and callable(getattr(client, m))]
        for name in methods:
            req = None
            if types_mod is not None:
                for cname, cls in inspect.getmembers(types_mod, inspect.isclass):
                    if "cancel" in cname.lower() and cname.lower().endswith("request"):
                        req = cls(); break
            if req is None:
                continue
            for attr, val in (("user_name", owner), ("kernel_slug", slug), ("kernel_ref", f"{owner}/{slug}")):
                if hasattr(req, attr):
                    try: setattr(req, attr, val)
                    except Exception: pass
            try:
                getattr(client, name)(req)
                return True
            except Exception as e:
                log(f"  {name} failed: {str(e)[:120]}")
    return False


def main():
    try:
        from kaggle.api.kaggle_api_extended import KaggleApi
        api = KaggleApi(); api.authenticate()
    except Exception as e:
        log(f"could not authenticate with Kaggle ({str(e)[:150]}) — nothing cancelled"); return

    try:
        kernels = api.kernels_list(mine=True, page_size=100, sort_by="dateRun") or []
    except TypeError:
        kernels = api.kernels_list(mine=True, page_size=100) or []
    except Exception as e:
        log(f"could not list kernels ({str(e)[:150]})"); return

    refs = [getattr(k, "ref", None) or getattr(k, "kernel_ref", None) for k in kernels]
    refs = [r for r in refs if r]
    log(f"checking {len(refs)} kernel(s) on this account")

    active = []
    for ref in refs:
        st = status_of(api, ref)
        if any(x in st for x in RUNNING):
            active.append(ref); log(f"ACTIVE  {ref}  ({st})")
    if not active:
        log("✓ no running or queued Kaggle sessions"); return

    for ref in active:
        owner, slug = ref.split("/", 1)
        ok = cancel_via_cli(ref) or cancel_via_sdk(api, owner, slug)
        log(f"{'✓ cancel requested' if ok else '✗ could not cancel'}  {ref}")

    time.sleep(10)
    still = [r for r in active if any(x in status_of(api, r) for x in RUNNING)]
    if still:
        log("⚠ still running after cancel: " + ", ".join(still))
        log("  ApexV's own server also stops itself (STOP signal / 10-min idle / 75-min cap).")
        log("  Others: stop them at kaggle.com → profile → 'Active Events'.")
    else:
        log("✓ all sessions stopped")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        log(f"unexpected error: {e}")
    sys.exit(0)
