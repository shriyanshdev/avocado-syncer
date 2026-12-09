"""Keep a local schedule and retry confirmed call entries until uploaded."""

import json
import os
import sqlite3
import sys
from contextlib import closing
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener
from urllib.parse import quote


class NoRedirect(HTTPRedirectHandler):
    # Keep the account token on the configured Avocado origin.
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def request(config, path, body=None):
    url = config["base"] + "/api/v1/schedule" + path
    headers = {"Authorization": "Bearer " + config["token"], "Accept": "application/json"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    with build_opener(NoRedirect).open(Request(url, data=data, headers=headers), timeout=5) as response:
        if response.status != 204:
            return json.load(response)


def update(connection, config):
    connection.executescript("""
        CREATE TABLE IF NOT EXISTS feed (account TEXT PRIMARY KEY, payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS pending (
            account TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
            PRIMARY KEY (account, id)
        );
    """)
    account = config["account"]
    item = config.get("item")
    status = None
    if item:
        with connection:
            connection.execute("INSERT OR IGNORE INTO pending VALUES (?, ?, ?)",
                               (account, item["id"], json.dumps(item)))
    if config["mode"] == "sync":
        try:
            entries = connection.execute(
                "SELECT id, payload FROM pending WHERE account = ? LIMIT 20", (account,)
            ).fetchall()
            for entry_id, payload in entries:
                request(config, "/call", {"item": json.loads(payload)})
                with connection:
                    # Keep a previously queued entry visible even if the following GET fails.
                    row = connection.execute("SELECT payload FROM feed WHERE account = ?", (account,)).fetchone()
                    cached = json.loads(row[0]) if row else {"timezone": None, "items": []}
                    saved = {**json.loads(payload), "source": "call"}
                    cached["items"] = [old for old in cached["items"]
                                       if not (old["id"] == entry_id and old["source"] == "call")]
                    cached["items"].append(saved)
                    connection.execute("INSERT OR REPLACE INTO feed VALUES (?, ?)", (account, json.dumps(cached)))
                    connection.execute("DELETE FROM pending WHERE account = ? AND id = ?", (account, entry_id))
            remote = request(config, "?paged=1")
            cursor = remote.get("next_cursor")
            while cursor:
                page = request(config, "?paged=1&cursor=" + quote(cursor, safe=""))
                if page.get("account_id") != remote.get("account_id") or page.get("next_cursor") == cursor:
                    raise ValueError("Could not load the complete schedule")
                remote["items"].extend(page["items"])
                cursor = page.get("next_cursor")
            remote.pop("next_cursor", None)
            with connection:
                connection.execute("INSERT OR REPLACE INTO feed VALUES (?, ?)", (account, json.dumps(remote)))
            status = 200
        except HTTPError as error:
            status = error.code
        except (URLError, OSError, ValueError):
            status = 0
    row = connection.execute("SELECT payload FROM feed WHERE account = ?", (account,)).fetchone()
    feed = json.loads(row[0]) if row else {"timezone": None, "items": []}
    queued = [json.loads(row[0]) for row in connection.execute(
        "SELECT payload FROM pending WHERE account = ?", (account,)
    )]
    queued_ids = {item["id"] for item in queued}
    feed["items"] = [item for item in feed["items"]
                     if item["source"] != "call" or item["id"] not in queued_ids]
    feed["items"].extend({**item, "source": "call"} for item in queued)
    return {"feed": feed, "status": status, "pending": len(queued)}


if __name__ == "__main__":
    os.umask(0o077)
    os.makedirs(os.path.dirname(os.path.abspath(sys.argv[1])), exist_ok=True)
    with closing(sqlite3.connect(sys.argv[1])) as database:
        print(json.dumps(update(database, json.loads(sys.stdin.buffer.read()))))
