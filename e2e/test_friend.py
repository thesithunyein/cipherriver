"""Two wallets at one table: each player can decrypt only their own two cards."""

import time

from common import BRIDGE, FRIEND, launch, new_page, st, sync_playwright, wait_for

with sync_playwright() as p:
    browser = launch(p)
    host = new_page(browser)
    host.goto(f"{BRIDGE}/index.html")
    host.wait_for_function("window.CRChain", timeout=15000)
    host.click("#btn-onchain")
    host.wait_for_selector("[data-act=friend]")
    host.click("[data-act=friend]")
    wait_for(host, lambda s: s["mode"] == "chain" and s["banner"] and "waiting for an opponent" in s["banner"], 60, "host waiting")
    invite = host.evaluate("location.href")

    friend = new_page(browser, account=FRIEND)
    friend.goto(invite)
    friend.wait_for_selector("[data-act=join]", timeout=15000)
    friend.click("[data-act=join]")
    wait_for(friend, lambda s: s["mode"] == "chain" and s["banner"] and "ready" in s["banner"], 60, "friend seated")
    wait_for(host, lambda s: s["banner"] and "ready" in s["banner"], 60, "host sees the table ready")
    host.click("#btn-next-hand")

    sh = wait_for(host, lambda s: s["hand"] == 1 and len(s["hero"]) == 2 and "SEALED" not in s["hero"], 90, "host decrypted")
    sf = wait_for(friend, lambda s: s["hand"] == 1 and len(s["hero"]) == 2 and "SEALED" not in s["hero"], 90, "friend decrypted")
    assert set(sh["hero"]).isdisjoint(sf["hero"]), "both players got the same card"
    assert sh["bot"] == ["SEALED", "SEALED"] and sf["bot"] == ["SEALED", "SEALED"], "an opponent's cards leaked"
    print("host sees", sh["hero"], "+ sealed; friend sees", sf["hero"], "+ sealed")

    t0 = time.time()
    while time.time() - t0 < 240:
        a, c = st(host), st(friend)
        if a["winner"] is not None and c["winner"] is not None:
            break
        for pg_, s_ in ((host, a), (friend, c)):
            if s_["turn"] == "hero" and not s_["pending"] and s_["winner"] is None:
                pg_.keyboard.press("c")
                time.sleep(1)
        time.sleep(0.5)
    a, c = st(host), st(friend)
    assert a["heroStack"] == c["botStack"] and a["botStack"] == c["heroStack"], "players disagree on the chips"
    assert set(a["bot"]) == set(c["hero"]), "the showdown revealed different cards to each player"
    print("host:", a["banner"], "| friend:", c["banner"], "|", a["reason"])
    assert not host.errors and not friend.errors, host.errors + friend.errors
    browser.close()
print("PASS test_friend")
