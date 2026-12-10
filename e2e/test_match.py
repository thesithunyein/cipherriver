"""A full 5-hand "Beat RiverBot" match against the blind-betting bot, then a rematch and wallet mode."""

import re
import time

from common import SEEDED_BOT, launch, new_page, open_riverbot_table, play_hand, st, sync_playwright, wait_for

with sync_playwright() as p:
    browser = launch(p)
    pg = new_page(browser, extra_init=SEEDED_BOT)
    open_riverbot_table(pg)

    stories = []
    for _ in range(5):
        s = play_hand(pg, lambda s: "c", timeout=300)
        stories.append(s["bsub"])
        if pg.evaluate("window.CR.state.matchOver"):
            break
        pg.click("#btn-next-hand")
        wait_for(pg, lambda s: s["winner"] is None and s["turn"] in ("hero", "bot"), 120, "next hand")

    wait_for(pg, lambda s: s["matchOver"], 30, "match over")
    modal = pg.inner_text("#match-over-modal")
    assert "HANDS WON" in modal.upper() and "BLUFFS CAUGHT" in modal.upper(), modal
    assert pg.get_attribute("#btn-share-x", "href").startswith("https://x.com/intent/post"), "no share link"
    bot_moves = {re.sub(r"\d+", "N", l) for l in pg.evaluate("window.CR.state.logs.map(l => l.text)") if l.startswith("RiverBot ")}
    assert any("raises" in m or "bets" in m for m in bot_moves), f"RiverBot never bet: {bot_moves}"
    print("stories:", *[x for x in stories if x], sep="\n  ")
    print("RiverBot moves seen:", sorted(bot_moves))
    print("match:", " | ".join(modal.split("\n")[:6]))

    pg.click("#btn-play-again")
    wait_for(pg, lambda s: not s["matchOver"] and s["winner"] is None and s["turn"] in ("hero", "bot"), 120, "rematch dealt")
    assert pg.evaluate("window.CR.state.matchLabel").startswith("Hand 1 of 5")
    print("rematch:", pg.evaluate("window.CR.state.matchLabel"))

    # Quick Play off: every move goes through the wallet.
    q = new_page(browser, extra_init="localStorage.setItem('cr.quick', '0');")
    open_riverbot_table(q)
    s = play_hand(q, lambda s: "c")
    print("wallet mode:", s["banner"], "|", s["reason"])
    assert not pg.errors and not q.errors, pg.errors + q.errors
    browser.close()
print("PASS test_match")
