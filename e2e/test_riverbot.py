"""Three hands against RiverBot with Quick Play: raise, bet, check down, fold, Verify, top-up, leave."""

import time

from common import launch, new_page, open_riverbot_table, play_hand, st, sync_playwright, wait_for

with sync_playwright() as p:
    browser = launch(p)
    pg = new_page(browser)

    # Hand 1: raise preflop, then check/call to a KMS-verified showdown.
    open_riverbot_table(pg)
    raised = []

    def hand1(s):
        if not raised and s["street"] == 0:
            raised.append(1)
            return lambda: pg.evaluate("window.CRChain.onAction('raise', 40)")
        return "c"

    s = play_hand(pg, hand1)
    assert s["heroStack"] + s["botStack"] == 1000, "chips are not conserved"
    assert "KMS proof verified" in s["reason"], s["reason"]
    print("hand 1:", s["banner"], "|", s["reason"])

    # Verify panel: re-decrypt all 9 handles and compare with what the contract accepted.
    pg.click("#btn-verify")
    pg.wait_for_selector("#verify-body section", timeout=10000)
    pg.click("[data-vact=recheck]")
    pg.wait_for_function("document.getElementById('verify-recheck').innerText.includes('same 9 cards')", timeout=30000)
    print("verify: relayer returned the same 9 cards")
    pg.click("[data-close=verify-drawer]")

    # Hand 2: bet the flop, then check down.
    pg.click("#btn-next-hand")
    wait_for(pg, lambda s: s["hand"] == 2 and "SEALED" not in s["hero"] and len(s["hero"]) == 2, 90, "hand 2 dealt")
    bet = []

    def hand2(s):
        if s["street"] == 1 and not bet:
            bet.append(1)
            return lambda: pg.evaluate("window.CRChain.onAction('raise', 30)")
        return "c"

    s = play_hand(pg, hand2)
    assert s["heroStack"] + s["botStack"] == 1000
    print("hand 2:", s["banner"], "|", s["reason"])

    # Hand 3: fold the small blind. RiverBot's cards must stay sealed.
    pg.keyboard.press(" ")
    wait_for(pg, lambda s: s["hand"] == 3 and s["turn"] == "hero" and not s["pending"] and "SEALED" not in s["hero"], 90, "hand 3")
    s = play_hand(pg, lambda s: "f")
    assert s["bot"] == ["SEALED", "SEALED"], "a folded hand revealed the opponent's cards"
    print("hand 3:", s["banner"], "|", s["bsub"])

    # Leave: RiverBot and Quick Play return their unused gas.
    pg.click("#btn-onchain")
    pg.wait_for_selector("[data-act=leave]")
    pg.click("[data-act=leave]")
    pg.wait_for_function("window.CR.mode === 'practice'", timeout=20000)
    time.sleep(4)
    print("leave:", pg.inner_text("#chain-status") if pg.is_visible("#chain-status") else "(no leftover)")
    assert not pg.errors, pg.errors
    browser.close()
print("PASS test_riverbot")
