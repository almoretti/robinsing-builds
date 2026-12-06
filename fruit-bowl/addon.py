"""The fruit bowl: an OpenSing add-on (docs/addons.md in the app says what an add-on is).

It is a store: a bowl of the host's own, kept on a cloud they rent, shared by their kitchens. The bowl itself is a
small worker with a doorman in front, which the host sets down themselves (README.md in this folder says how).
Each kitchen keeps its own bananas, and the bowl has them all:
- bananas this kitchen has that the bowl doesn't are put in, every two minutes and when one is peeled;
- the search also finds bananas that are only in the bowl;
- adding one of those takes it from the bowl (seconds) in place of peeling it (minutes), and it stays in this kitchen;
- and every banana in the bowl is brought to this kitchen by and by, so they are all on its shelf (opensing.keep).
Throwing a banana away is not passed on. Saved lists are not shared.

Signing in: the host shows the doorman their face in the browser, and the pass he hands back is kept in this computer's
keychain, with the bowl's address in the add-on's settings. The doorman decides how long a pass lasts, a month at
most; after that the host signs in again.
"""
import base64
import json
import logging
import secrets
import sys
import tempfile
import threading
import time
from pathlib import Path
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlsplit

import requests

from make import norm

# Everything a banana may have. Its skin (the original) is kept in the bowl but not taken out: only peeling it again
# needs it, and it is the largest file.
NAMES = ("backing.m4a", "lead.m4a", "bvox.m4a", "lyrics.json", "video.mp4", "graphics.cdg", "original")
_cloud = {"at": 0.0, "songs": []}
_here = set()  # the bananas this kitchen has, from the last look
_lock = threading.Lock()
_asked = set()  # bananas this kitchen has been asked to bring in, so each is asked for once
_wake = threading.Event()  # a banana was just peeled: don't wait for the next pass
me = None  # what OpenSing gave setup(): this add-on's settings, the keychain, and the party's address


def expires(token):
    """When a pass stops working, in seconds since 1970. 0 if it can't be read."""
    try:
        body = token.split(".")[1]
        return int(json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))["exp"])
    except (IndexError, KeyError, ValueError, TypeError):
        return 0


def saved():
    """(address, pass); ("", "") when the host hasn't signed in on this computer."""
    try:
        return me.settings.get("address", ""), me.secrets.get("pass")
    except Exception:  # no keychain on this computer
        return "", ""


def status():
    """For the card in Settings."""
    url, token = saved()
    at, until = urlsplit(url).netloc, expires(token)
    if not at:
        return {"text": "The bowl is ready. Say where yours is and sign in.", "hide": ["sign-out"]}
    if until > time.time():
        day = time.strftime("%d %B", time.localtime(until)).lstrip("0")
        return {"text": f"The doorman at {at} knows you until {day}.", "values": {"address": at}, "labels": {"sign-in": "Sign in again"}}
    return {"text": f"The doorman at {at} has forgotten your face. Sign in again.", "values": {"address": at},
            "attention": {"text": f"The doorman at {at} has forgotten your face. Sign in again, so this kitchen can reach the bowl.",
                          "action": "sign-in"}}


def ask(method, path, token=None, url=None, **more):
    """One request to the bowl. Without a pass that still works, or with an answer that isn't OK, it raises."""
    if not token:
        url, token = saved()
    if expires(token) < time.time():
        raise RuntimeError("the doorman has forgotten this kitchen")
    # The doorman answers a pass he doesn't accept by sending the browser to his desk: that isn't followed.
    r = requests.request(method, url + path, headers={"Cookie": f"CF_Authorization={token}"}, allow_redirects=False, **more)
    if r.status_code in (301, 302, 303, 307, 401, 403):
        raise RuntimeError("the doorman didn't accept this kitchen's pass")
    return r


def catalogue(fresh=60):
    """Everything in the bowl. Asked at most once a minute."""
    with _lock:
        if time.time() - _cloud["at"] > fresh:
            r = ask("GET", "/bananas", timeout=30)
            r.raise_for_status()
            _cloud.update(at=time.time(), songs=r.json())
        return _cloud["songs"]


def matches(songs, query, have=()):
    words = norm(query).split()
    hits = []
    for s in songs:
        text = norm(f"{s['title']} {s['artist']}").split()
        if words and s["id"] not in have and all(any(x.startswith(w) for x in text) for w in words):
            hits.append({"id": s["id"], "title": s["title"], "artist": s["artist"], "duration": s["duration"],
                         "kind": s["lyrics"] if s["lyrics"] in ("cdg", "video") else "audio"})
    return hits


def find(query, limit=20):
    """Bananas in the bowl that this kitchen doesn't have, whose title or artist has every word of the query."""
    if not saved()[0]:
        return []
    try:
        return matches(catalogue(), query, _here)[:limit]
    except Exception as e:  # no internet, or signed out: the search carries on without the bowl
        logging.warning("Fruit bowl: %s", e)
        return []


def fetch(song, folder, progress):
    """If the bowl has this one, takes its files into folder and returns what the helper reports when one is peeled,
    plus "files": their names. Otherwise None, and the helper peels it."""
    if not saved()[0]:
        return None
    try:
        entry = next((s for s in catalogue() if s["id"] == song), None)
    except Exception as e:
        logging.warning("Fruit bowl: %s", e)
        return None
    if not entry:
        return None
    progress("Taking it from the fruit bowl")
    names = [n for n in entry["files"] if n != "original"]
    for name in names:
        with ask("GET", f"/files/{song}/{name}", stream=True, timeout=120) as r:
            r.raise_for_status()
            with open(folder / name, "wb") as f:
                for block in r.iter_content(1 << 20):
                    f.write(block)
    _here.add(song)
    return {"title": entry["title"], "artist": entry["artist"], "duration": entry["duration"], "lyrics": entry["lyrics"],
            "stats": {"from": "library"}, "files": names}


def upload(s):
    """Puts one of this kitchen's bananas in the bowl. It is listed there only once its files have arrived."""
    sent = []
    with tempfile.TemporaryDirectory() as tmp:
        for name in NAMES:
            r = requests.get(f"{me.server}/api/files/{s['id']}/{name}", headers=me.auth, stream=True, timeout=120)
            if r.status_code == 404:
                continue
            r.raise_for_status()
            path = Path(tmp) / name
            with open(path, "wb") as f:
                for block in r.iter_content(1 << 20):
                    f.write(block)
            with open(path, "rb") as f:  # from a file, so its size is sent first: the bucket needs to know it
                up = ask("PUT", f"/files/{s['id']}/{name}", data=f, timeout=600)
            if up.status_code == 413 and name == "original":  # too large for the cloud to take in one go: it works without its skin
                continue
            up.raise_for_status()
            sent.append(name)
    if not {"backing.m4a", "lyrics.json"} <= set(sent):
        raise RuntimeError("its files are incomplete on this computer")
    ask("PUT", f"/bananas/{s['id']}", timeout=60,
        json={k: s[k] for k in ("title", "artist", "duration", "lyrics")} | {"files": sent}).raise_for_status()


def sync():
    """One pass: puts in the bananas the bowl doesn't have."""
    r = requests.get(f"{me.server}/api/songs", headers=me.auth, timeout=30)
    r.raise_for_status()
    local = r.json()
    _here.clear()
    _here.update(s["id"] for s in local)
    have = {s["id"] for s in catalogue(0)}
    for s in local:
        if s["id"] in have:
            continue
        try:
            upload(s)
            print(f"Fruit bowl: saved {s['title']}", flush=True)
        except Exception as e:  # one bad banana doesn't stop the rest; it's tried again on the next pass
            logging.warning("Fruit bowl: couldn't save %s: %s", s["title"], e)
    _cloud["at"] = 0
    # And the other way: what the bowl has and this kitchen doesn't comes in, one at a time, when the helper is free.
    keep = getattr(me, "keep", None)  # an OpenSing from before it could
    wanted = [s for s in catalogue(0) if s["id"] not in _here]
    if keep:
        for s in wanted:
            if s["id"] not in _asked:
                _asked.add(s["id"])
                keep(s["id"])
        me.show("card", f"{len(wanted)} bananas still on their way to this kitchen." if wanted else "")


def keep_in_step():
    """From when the helper is ready: while signed in, this kitchen's bananas are kept in the bowl."""
    time.sleep(30)  # the helper is still starting
    while True:
        try:
            url, token = saved()
            if url and expires(token) > time.time():
                sync()
        except Exception as e:
            logging.warning("Fruit bowl: %s", e)
        _wake.wait(120)
        _wake.clear()


PAGE = ('<!doctype html><meta charset="utf-8"><title>OpenSing</title>'
        '<body style="font:1.2rem system-ui;margin:15vh auto;max-width:30em;text-align:center">')


def sign_in(values):
    """The card sends the bowl's address. The host's browser opens the bowl's sign-in page; once the doorman has let
    them in, the bowl hands the browser a form that posts the pass to this computer, on a port open only for that."""
    import webbrowser
    address = values.get("address", "").strip().rstrip("/")
    url = urlsplit(address if "://" in address else f"https://{address}")
    if url.scheme != "https" or "." not in url.netloc:
        raise me.Problem("That isn't a web address. It looks like bowl.example.com")
    url, state, got = f"https://{url.netloc}", secrets.token_hex(16), []

    class Door(BaseHTTPRequestHandler):
        def do_POST(self):
            form = parse_qs(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 9000)).decode("utf-8", "replace"))
            ok = form.get("state") == [state] and bool(form.get("token"))
            if ok:
                got.append(form["token"][0])
            self.send_response(200 if ok else 400)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write((PAGE + ("You’re signed in. Close this tab and go back to OpenSing." if ok
                                      else "That didn’t work. Go back to OpenSing and try again.")).encode())

        def log_message(self, *args):
            pass

    door = HTTPServer(("127.0.0.1", 0), Door)
    door.timeout = 5
    # In a thread: some browsers keep the call that opens them waiting until they close.
    threading.Thread(target=webbrowser.open, args=(f"{url}/signin?port={door.server_port}&state={state}",), daemon=True).start()
    until = time.time() + 300  # five minutes to get past the doorman
    while not got and time.time() < until:
        door.handle_request()
    door.server_close()
    if not got:
        raise me.Problem("Signing in didn't finish. Try again.")
    try:
        r = ask("GET", "/bananas", got[0], url, timeout=30)
        r.raise_for_status()
        count = len(r.json())
    except Exception:
        raise me.Problem("There's no fruit bowl at that address. Check it and try again.")
    me.settings.set("address", url)
    me.secrets.set("pass", got[0])
    return f"The doorman knows you. The bowl has {count} banana{'' if count == 1 else 's'}."


def sign_out(values):
    me.settings.set("address", "")
    me.secrets.delete("pass")
    return "Signed out."


def setup(opensing):
    global me
    me = opensing
    opensing.store(find, fetch)
    opensing.on("ready", lambda: threading.Thread(target=keep_in_step, daemon=True).start())
    opensing.on("song_made", lambda song: _wake.set())
    opensing.card(
        note="A bowl of your own, up on a cloud you rent. Every banana peeled in this kitchen goes in the bowl, and your "
             "other kitchens help themselves instead of peeling it again. A doorman minds the bowl, and he forgets faces "
             "after a month, so show him yours now and then. Don’t ask where the bowl is. It’s your bowl.",
        fields=[{"name": "address", "label": "Where your bowl is", "placeholder": "bowl.example.com"}],
        actions=[{"name": "sign-in", "label": "Sign in", "run": sign_in, "primary": True},
                 {"name": "sign-out", "label": "Sign out", "run": sign_out}],
        status=status,
    )


def check():
    body = base64.urlsafe_b64encode(json.dumps({"exp": 1900000000}).encode()).decode().rstrip("=")
    assert expires(f"x.{body}.y") == 1900000000 and expires("nonsense") == 0 and expires("") == 0
    songs = [{"id": "a", "title": "Dancing Queen", "artist": "ABBA", "duration": 230, "lyrics": "words"},
             {"id": "b", "title": "Waterloo", "artist": "ABBA", "duration": 160, "lyrics": "cdg"}]
    assert [s["id"] for s in matches(songs, "abba")] == ["a", "b"] and matches(songs, "abba", {"a"})[0]["kind"] == "cdg"
    assert [s["id"] for s in matches(songs, "danc que")] == ["a"] and matches(songs, "") == [] and matches(songs, "queen beatles") == []
    try:
        ask("GET", "/bananas", "expired", "https://library.invalid")
        raise AssertionError("an expired pass was used")
    except RuntimeError:
        pass
    print("fruit bowl: ok")


if __name__ == "__main__":
    check()
